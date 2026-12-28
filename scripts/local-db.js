/**
 * PostgreSQL and Redis without Docker, for trying things out on a Windows PC. Everything lives in the folder .local;
 * nothing is installed into Windows. A real server uses Docker (docs/server.md).
 *   node scripts/local-db.js start | stop | orgs | flush
 */
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const Redis = require('ioredis');

const root = path.resolve(__dirname, '..');
const home = path.join(root, '.local');
const win = process.platform === 'win32';
const exe = win ? '.exe' : '';
const PG = `@embedded-postgres/${win ? 'windows' : 'linux'}-x64@16.16.0-beta.19`;
const REDIS_ZIP = 'https://github.com/tporadowski/redis/releases/download/v5.0.14.1/Redis-x64-5.0.14.1.zip';
const REDIS_SHA = '018ea18a35876383cbb5f4cd0258adfc87747cf9d619bce1cf73a2e36f720ccf';
const pgHome = path.join(home, 'programs', 'node_modules', ...PG.split('@16')[0].split('/'), 'native', 'bin');
const redisHome = path.join(home, 'redis');
const data = path.join(home, 'postgres');

try {
  process.loadEnvFile(path.join(root, '.env'));
} catch {
  /* the defaults below */
}
const pgPort = Number(process.env.DB_PORT ?? 5432);
const redisPort = Number(process.env.REDIS_PORT ?? 6379);
const owner = process.env.DATABASE_OWNER_URL ?? `postgres://postgres:postgres@localhost:${pgPort}/homeservices`;

function run(file, args, options = {}) {
  const r = spawnSync(file, args, { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true, ...options });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${path.basename(file)} ${args[0]} ended with ${r.status}`);
}
async function sql(url, text) {
  const c = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await c.connect();
  try {
    return (await c.query(text)).rows;
  } finally {
    await c.end();
  }
}
async function redis(work) {
  const r = new Redis({ host: '127.0.0.1', port: redisPort, lazyConnect: true, retryStrategy: () => null, maxRetriesPerRequest: 0 });
  r.on('error', () => undefined);
  try {
    await r.connect();
    return await work(r);
  } finally {
    r.disconnect();
  }
}
const redisUp = () => redis((r) => r.ping()).then(() => true, () => false);
const pgUp = () => sql(owner.replace(/\/[^/]*$/, '/postgres'), 'select 1').then(() => true, () => false);

async function programs() {
  if (!fs.existsSync(path.join(pgHome, `pg_ctl${exe}`))) {
    console.log('PostgreSQL is being downloaded...');
    const dir = path.join(home, 'programs');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{ "private": true }');
    // One line for the shell: on Windows npm is a .cmd file. It holds no path, so blanks in the folder's name do no harm
    run(`npm install ${PG} --no-fund --no-audit --force`, [], { cwd: dir, shell: true });
  }
  if (win && !fs.existsSync(path.join(redisHome, 'redis-server.exe'))) {
    console.log('Redis is being downloaded...');
    const r = await fetch(REDIS_ZIP);
    if (!r.ok) throw new Error(`Redis could not be downloaded: ${r.status}`);
    const zip = Buffer.from(await r.arrayBuffer());
    if (createHash('sha256').update(zip).digest('hex') !== REDIS_SHA) throw new Error('The Redis download is not the expected file');
    fs.mkdirSync(redisHome, { recursive: true });
    fs.writeFileSync(path.join(redisHome, 'redis.zip'), zip);
    // Windows' own tar opens zip files; one from Git, earlier in the path, does not
    run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', 'redis.zip', 'redis-server.exe', 'EventLog.dll'], { cwd: redisHome });
    fs.rmSync(path.join(redisHome, 'redis.zip'));
  }
}

async function start() {
  await programs();
  if (!fs.existsSync(path.join(data, 'PG_VERSION'))) {
    fs.rmSync(data, { recursive: true, force: true }); // left over from a first start that was broken off
    const secret = path.join(home, 'pw.txt');
    fs.writeFileSync(secret, 'postgres');
    try {
      run(path.join(pgHome, `initdb${exe}`), ['-D', data, '-U', 'postgres', `--pwfile=${secret}`, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C']);
    } finally {
      fs.rmSync(secret);
    }
  }
  // Written every time: the port in .env counts. Only this PC can connect
  const conf = path.join(data, 'local.conf');
  fs.writeFileSync(conf, `port = ${pgPort}\nlisten_addresses = '127.0.0.1'\n${win ? '' : "unix_socket_directories = ''\n"}`);
  const main = path.join(data, 'postgresql.conf');
  if (!fs.readFileSync(main, 'utf8').includes("include = 'local.conf'")) fs.appendFileSync(main, "\ninclude = 'local.conf'\n");
  if (!(await pgUp())) run(path.join(pgHome, `pg_ctl${exe}`), ['-D', data, '-l', path.join(home, 'postgres.log'), '-w', '-t', '120', 'start'], { stdio: 'ignore' });
  const admin = owner.replace(/\/[^/]*$/, '/postgres');
  if (!(await sql(admin, `select 1 from pg_database where datname = 'homeservices'`)).length) await sql(admin, 'create database homeservices');
  console.log(`PostgreSQL is running on port ${pgPort}`);

  if (!(await redisUp())) {
    fs.mkdirSync(redisHome, { recursive: true });
    fs.writeFileSync(path.join(redisHome, 'local.conf'), `port ${redisPort}\nbind 127.0.0.1\nsave 60 1\nlogfile redis.log\n`);
    const p = spawn(win ? path.join(redisHome, 'redis-server.exe') : (process.env.REDIS_SERVER ?? 'redis-server'), ['local.conf'], { cwd: redisHome, detached: true, stdio: 'ignore', windowsHide: true });
    p.on('error', (e) => console.error(e.message));
    p.unref();
    for (let n = 0; n < 40 && !(await redisUp()); n++) await new Promise((ok) => setTimeout(ok, 500));
    if (!(await redisUp())) throw new Error('Redis did not start (.local/redis/redis.log)');
  }
  console.log(`Redis is running on port ${redisPort}`);
}

async function stop() {
  await redis((r) => r.shutdown()).catch(() => undefined); // it hangs up instead of answering
  if (fs.existsSync(path.join(data, 'postmaster.pid'))) run(path.join(pgHome, `pg_ctl${exe}`), ['-D', data, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
}

const work = {
  start,
  stop,
  orgs: async () => console.log((await sql(owner, 'select count(*)::int as n from orgs'))[0].n),
  flush: () => redis((r) => r.flushall()),
}[process.argv[2]];
if (!work) {
  console.error('start | stop | orgs | flush');
  process.exit(1);
}
work().then(
  () => process.exit(0),
  (e) => {
    console.error(e.message);
    process.exit(1);
  },
);
