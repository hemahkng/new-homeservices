# இங்கே தொடங்குங்கள்

இந்த ஒரே zip-இல் எல்லாம் உள்ளது.

## என்ன எங்கே

| யாருக்கு | Website | Android project | iPhone project |
| --- | --- | --- | --- |
| Customer | `apps/web/projects/customer` | `apps/web/projects/customer/android` | `apps/web/projects/customer/ios` |
| Vendor | `apps/web/projects/vendor` | `apps/web/projects/vendor/android` | `apps/web/projects/vendor/ios` |
| HQ, கிளை admin, finance, customer executive | `apps/web/projects/staff` | `apps/web/projects/staff/android` | `apps/web/projects/staff/ios` |

- **Backend** (API, database): `apps/api`
- மூன்று app-க்கும் பொதுவான பகுதி: `apps/web/projects/common`, `libs/shared`
- Server அமைப்பு (Docker, HTTPS, backup): `infra`

HQ, admin, executive அனைவருக்கும் **ஒரே "Home Services Office" app**. யார் login செய்கிறார்களோ அவர்களுக்கு உரிய பக்கங்கள் மட்டும் தெரியும். ஒருவரின் பதவி மாறினால் புது app தேவையில்லை.

## எந்த வரிசையில்

0. **முதலில் இதை மட்டும்:** Node 24 install செய்த பிறகு `START.cmd`-ஐ double-click செய்யவும். Packages, database, demo data, backend, மூன்று website அனைத்தையும் அதுவே தொடங்கும். Docker ஓடிக்கொண்டிருந்தால் அதைப் பயன்படுத்தும்; இல்லையென்றால் PostgreSQL, Redis இரண்டையும் `.local` folder-இல் தானே இறக்கிக்கொள்ளும். நிறுத்த `STOP.cmd`. பிழை இருந்தால் `logs` folder. முதலில் இருந்து தொடங்க: `START.cmd -Fresh` (local data அழியும்).
1. **நேரலை server-ஐ PC-இல் ஒத்திகை (விருப்பம்):** [docs/server.md](docs/server.md), "உங்கள் PC-இல் முதலில் முயற்சிக்க"
2. **Android போன்:** [docs/launch.md](docs/launch.md), பகுதி 5. சுருக்கமாக, `apps\web` folder-இல்:

```powershell
npm ci
npm run phone            # customer
npm run phone vendor
npm run phone staff
```

3. **iPhone:** Mac + Xcode தேவை. `apps/web`-இல் `npm ci`, பிறகு `npm run native -- customer ios https://api.உங்கள்domain.in` (vendor, staff அதேபோல்), பிறகு `cd projects/customer && npx cap open ios`. Xcode-இல் உங்கள் Apple team-ஐத் தேர்ந்தெடுங்கள்.
4. **SMS, payment, call, push:** [docs/launch.md](docs/launch.md)

Demo login எண்கள்: [README.md](README.md), "Demo accounts".

## தெரிந்திருக்க வேண்டியவை

- Android / iPhone folder-கள் source project-கள்; install செய்யும் **APK / IPA file அல்ல**. அவை உங்கள் computer-இல் build ஆகும். இந்த project-கள் இன்னும் build செய்து பார்க்கப்படவில்லை.
- Android Studio அல்லது Xcode-இல் திறக்கும் முன் `apps/web`-இல் `npm ci` அவசியம்.
- Store-இல் போடும் முன் `in.homeservices.…` என்ற app id-ஐ உங்களுடையதாக மாற்றவும்; வெளியிட்ட பிறகு மாற்ற முடியாது.
