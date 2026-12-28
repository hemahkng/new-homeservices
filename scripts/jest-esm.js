/** Jest cannot load ES modules with require() as Node 22 does; this turns the PDF library's few ES modules into CommonJS for tests. */
const ts = require('typescript');
module.exports = {
  process: (code, path) => ({ code: ts.transpileModule(code.replaceAll('import.meta.url', "require('url').pathToFileURL(__filename).href"), { fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, allowJs: true, esModuleInterop: true } }).outputText }),
};
