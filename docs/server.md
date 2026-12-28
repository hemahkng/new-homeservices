# Server அமைப்பது

ஒரே இயந்திரத்தில் எல்லாம்: PostgreSQL, Redis, API, மூன்று website, HTTPS, தினசரி backup. ஆரம்பத்துக்கு 2 CPU, 4 GB RAM, 60 GB disk, Ubuntu 24.04 போதும். இந்தியாவில் உள்ள data centre-ஐத் தேர்ந்தெடுங்கள் (Mumbai / Bangalore).

## உங்கள் PC-இல் முதலில் முயற்சிக்க (Docker Desktop)

Domain, SMS எதுவும் தேவையில்லை. கீழே உள்ள படி 2–4-ஐ PC-இல் செய்யுங்கள்; `DOMAIN=localhost`, `LOGIN_CODE_ON_SERVER=1`, `PAYMENTS_MODE=test`. Chrome-இல் `https://office.localhost` திறக்கவும் (certificate எச்சரிக்கை வரும்; உங்கள் PC என்பதால் தொடரலாம்).

## 1. Domain

DNS-இல் ஐந்து A record, எல்லாம் server IP-க்கு: `@`, `www`, `partner`, `office`, `api`.

| முகவரி | யாருக்கு |
| --- | --- |
| `https://உங்கள்domain.in` | customer |
| `https://partner.…` | vendor |
| `https://office.…` | HQ, கிளை அலுவலகம் |
| `https://api.…` | phone app, Razorpay / Exotel webhook |

Server firewall: 22, 80, 443 மட்டும் திறந்திருக்கட்டும். Database, Redis port வெளியே தெரியாது.

## 2. Docker, source code

```
curl -fsSL https://get.docker.com | sh
unzip homeservices-v1.1.1.zip && cd homeservices
mkdir -p infra/secrets infra/backups infra/rclone
```

## 3. `infra/server.env`

```
cp infra/server.env.example infra/server.env
chmod 600 infra/server.env
openssl rand -hex 24      # ஒவ்வொரு password-க்கும் ஒரு முறை
openssl rand -base64 32   # APP_ENCRYPTION_KEY
```

**`APP_ENCRYPTION_KEY`, `BACKUP_PASSPHRASE` இரண்டையும் server-க்கு வெளியே பத்திரமான இடத்தில் எழுதி வையுங்கள்.** இவை தொலைந்தால் backup இருந்தும் ஆவணங்களைத் திறக்க முடியாது. இந்த file-ஐ யாருக்கும், எந்த chat-இலும் அனுப்ப வேண்டாம்.

## 4. தொடங்க

```
docker compose -f infra/compose.yml --env-file infra/server.env up -d --build
docker compose -f infra/compose.yml --env-file infra/server.env ps
```

முதல் முறை தானாகவே: tables, ஆரம்ப சேவைப் பட்டியல் (விலைகள் மாதிரி மட்டும், HQ மாற்ற வேண்டும்), 20% commission, `FIRST_ADMIN_MOBILE` எண்ணுக்கு HQ admin. Demo data எதுவும் சேராது.

`https://office.…`-இல் அந்த எண்ணால் login. SMS இன்னும் இல்லையென்றால் (`LOGIN_CODE_ON_SERVER=1`): login பக்கத்தில் எண்ணைக் கொடுத்த பிறகு server-இல்

```
docker compose -f infra/compose.yml --env-file infra/server.env exec api node dist/scripts/login-code.js 9xxxxxxxxx
```

MSG91 இணைத்ததும் அந்த வரியை நீக்கிவிட்டு மீண்டும் `up -d`.

## 5. HQ முதலில் செய்ய வேண்டியவை

1. **சேவைகள்**: விலை, commission சரிபார்க்கவும்.
2. **கிளைகள்** → புதிய கிளை, பகுதி, bill விவரம், Razorpay account.
3. **பணியாளர்கள்**: கிளை admin, executive.
4. **அமைப்புகள்**: கட்டணங்கள், OTP / photo விதிகள்.
5. கிளையை **Live** ஆக்கவும். பிறகு vendor பதிவு, ஆவணச் சரிபார்ப்பு.
6. **இணைப்புகள்**: ஒவ்வொரு சேவைக்கும் சோதனைப் பொத்தான் ([launch.md](launch.md)).

## 6. Backup

தினமும் இரவு 2:30-க்கு `infra/backups/`-இல் (பூட்டப்பட்டவை, 14 நாள்). Server-ஏ போனால் அதுவும் போகும், எனவே இரண்டாவது இடம் அவசியம்: `docker compose … run --rm backup rclone config` → `BACKUP_REMOTE=பெயர்:folder/homeservices`.

```
docker compose … run --rm backup backup.sh                     # இப்போதே ஒன்று
docker compose … run --rm backup sh -c 'createdb try && restore.sh 20261222-0230 try && dropdb try'   # திறக்கிறதா என்று சோதனை; மாதம் ஒரு முறை
```

உண்மையில் திரும்பப் போட:

```
docker compose … stop api
docker compose … run --rm backup restore.sh 20261222-0230
docker compose … run --rm -e RESTORE_FILES_TO=/data/back -v homeservices_files:/data/back backup restore.sh 20261222-0230   # photos, ஆவணங்களும் வேண்டுமெனில் மேலே உள்ளதற்குப் பதில்
docker compose … up -d
```

புதிய server என்றால் அதே `server.env` (அதே `APP_ENCRYPTION_KEY`) வேண்டும்.

## 7. கண்காணிப்பு

- UptimeRobot போன்ற இலவச சேவையில் `https://api.…/api/v1/health`-ஐ 5 நிமிடத்துக்கு ஒரு முறை பார்க்கச் சொல்லுங்கள். Database அல்லது Redis நின்றாலும் தவறு காட்டும்.
- `docker compose … logs --since 24h backup` → "ok" வர வேண்டும்.
- Panel → **இணைப்புகள்**: SMS, push, call, payment கடைசியாக எங்கே தவறியது.
- `df -h`: disk 80%-க்கு மேல் போனால் பெரிதாக்கவும்.

## 8. புதிய version

```
docker compose … run --rm backup backup.sh     # முதலில் backup
# புதிய source-ஐ அதே folder-இல் போடவும் (infra/server.env, secrets, backups, rclone அப்படியே இருக்கட்டும்)
docker compose … up -d --build
```

Database மாற்றங்கள் தானாக நடக்கும். சில நொடிகள் சேவை நிற்கும்; இரவில் செய்யவும்.
