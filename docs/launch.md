# நேரலைக்குக் கொண்டுவருவது (launch)

ஒவ்வொரு சேவையும் தனித்தனி. ஒன்றை மட்டும் இணைத்தாலும் மற்றவை பாதிக்கப்படாது. இணைக்காத சேவைக்கான பொத்தான் app-இல் தெரியாது அல்லது செய்தி போகாது.

**Keys, passwords எதையும் chat, email, WhatsApp-இல் அனுப்ப வேண்டாம்.** Server-இல் உள்ள `.env` file-இல் மட்டும் போடவும். JSON files-ஐ `secrets/` folder-இல் வைக்கவும் (git-இல் சேராது).

## 0. முதலில் server

[server.md](server.md) — ஒரே கட்டளையில் database, API, மூன்று website, HTTPS, தினசரி backup. கீழே உள்ள keys அனைத்தும் `infra/server.env`-இல் சேரும்; மாற்றிய பிறகு `docker compose … up -d`.

எல்லாம் முடிந்ததும்: staff panel → **இணைப்புகள்** (HQ மட்டும்) → ஒவ்வொன்றுக்கும் சோதனைப் பொத்தான். தவறு இருந்தால் காரணம் அங்கேயே தெரியும்.

## 1. MSG91: login OTP மற்றும் SMS (இது இல்லாமல் யாரும் login செய்ய முடியாது)

1. MSG91 account, மற்றும் DLT portal-இல் நிறுவனப் பதிவு (PAN/GST ஆவணங்கள் கேட்பார்கள்).
2. DLT-இல் header (6 எழுத்து, உதா. HOMSVC) பதிவு.
3. `npm run sms:templates` → `docs/sms-templates.md`. `BRAND_NAME` அமைத்த பிறகு இயக்கவும். ஒவ்வொரு வாசகத்தையும் அப்படியே DLT-இல் பதிவு செய்யவும். முதலில் English மட்டும் போதும்; மற்ற மொழிகளைப் பின்னர் சேர்க்கலாம்.
4. MSG91-இல் அதே templates. OTP-க்கு "OTP template", மற்றவற்றுக்கு "Flow".
5. கிடைக்கும் template id-களை `secrets/sms-templates.json`-இல் நிரப்பவும் (மாதிரி: `docs/sms-templates.example.json`).

```
MSG91_AUTH_KEY=…
SMS_TEMPLATES_FILE=./secrets/sms-templates.json
```

## 2. Firebase: app மூடியிருந்தாலும் செய்தி

1. Firebase project ஒன்று. அதில் customer Android, vendor Android (iPhone வேண்டுமெனில் அவையும்) app-களைச் சேர்க்கவும். App id-கள் `projects/*/capacitor.config.ts`-இல். **முதல் store upload-க்கு முன் உங்கள் சொந்த id-ஆக மாற்றவும்; பிறகு மாற்ற முடியாது.**
2. Project settings → Service accounts → புதிய private key (JSON) → server-இல் `secrets/firebase.json`.
3. `google-services.json` → `projects/<app>/android/app/`. iPhone: `GoogleService-Info.plist` → `projects/<app>/ios/App/App/`, மற்றும் Apple APNs key-ஐ Firebase-இல் ஏற்றவும்.

```
FCM_SERVICE_ACCOUNT_FILE=./secrets/firebase.json
```

## 3. Razorpay: ஒவ்வொரு கிளைக்கும் தனி account

பணம் நேராக அந்தக் கிளையின் bank-க்குப் போகும். HQ பங்கு பின்னர் settlement-இல்.

1. கிளை Razorpay account திறந்து KYC முடிக்க வேண்டும்.
2. `.env`: `PAYMENTS_MODE=live`. முதலில் Razorpay-இன் **test key** (`rzp_test_…`) போட்டுச் சோதிக்கவும்; உண்மைப் பணம் போகாது.
3. Panel → கிளைகள் → payment account: Key ID, Key Secret, மற்றும் நீங்களே உருவாக்கிய webhook secret.
4. Razorpay dashboard → Webhooks: முகவரி, panel → இணைப்புகள் பக்கத்தில் கிளைவாரியாக உள்ளது. அதே webhook secret. Events: `payment.authorized`, `payment.captured`, `refund.processed`, `refund.failed`.
5. Dashboard-இல் automatic capture on.
6. சோதனை: test key-இல் ஒரு booking கட்டுங்கள், பின் ரத்து செய்து Money பக்கத்தில் "Online refund".
7. பிறகு live keys.

## 4. Exotel: எண் தெரியாத அழைப்பு

1. Exotel account + KYC + ஒரு virtual number (ExoPhone).
2. Settings → API: SID, key, token.

```
EXOTEL_SID=…
EXOTEL_API_KEY=…
EXOTEL_API_TOKEN=…
EXOTEL_CALLER_ID=0XXXXXXXXXX
EXOTEL_WEBHOOK_SECRET=…        (openssl rand -hex 24)
```

3. (விருப்பம்) Vendor app மூடியிருந்தால் புது வேலையைக் குரலில் சொல்ல: Exotel-இல் பதிவுசெய்த குரலுடன் flow ஒன்று, அதன் id-ஐ `secrets/voice-flows.json`-இல்: `{"job.offer": {"ta": "12345", "en": "12346"}}`, `VOICE_FLOWS_FILE=./secrets/voice-flows.json`.
4. Panel → அமைப்புகள் → App அழைப்பு: ஒரு நாளில் எத்தனை முறை, இரவுத் தடை, பதிவு (recording). Recording on செய்தால் அழைப்பின் தொடக்கத்தில் அறிவிப்பு வைக்கவும், விதிமுறைகளிலும் சொல்லவும்; வழக்கறிஞரிடம் கேளுங்கள்.
5. Exotel account வெளிநாட்டு cluster-இல் இருந்தால் `EXOTEL_URL` மாற்ற வேண்டும்.

## 5. Android / iPhone app

Node 24, Android Studio தேவை. iPhone-க்கு Mac, Xcode தேவை. மூன்று app: customer, vendor, staff (HQ, admin, executive).

```bash
cd apps/web && npm ci
npm run native -- customer android https://api.உங்கள்domain.in
npm run native -- vendor android https://api.உங்கள்domain.in
npm run native -- staff android https://api.உங்கள்domain.in
```

Permissions-ஐ script தானே சேர்க்கும்.

### Windows computer-இல் உங்கள் போனில் சோதிக்க

1. நிறுவியிருக்க வேண்டியவை: Node 24, Android Studio, Docker Desktop.
2. போனில்: Settings → About phone → Build number-ஐ 7 முறை தொடவும் → Developer options → **USB debugging** on. Cable-இல் இணைத்து, போனில் Allow.
3. Project folder-இல் PowerShell:

```powershell
copy .env.example .env
docker compose up -d
npm install
npm run db:migrate
npm run db:seed
npm run api:dev
```

4. இன்னொரு PowerShell window:

```powershell
cd apps\web
npm run phone
```

App தானே build ஆகி போனில் திறக்கும். Vendor app: `npm run phone vendor`; HQ / admin / executive app: `npm run phone staff`. முதல் build-க்கு நேரம் ஆகும், ஏனெனில் Android libraries download ஆகும். Cable-ஐக் கழற்றினால் server தொடர்பு போகும்; மீண்டும் `npm run phone`.

Error வந்தால் கடைசி 30 வரிகளை அனுப்பவும்; keys இருந்தால் நீக்கிவிட்டு.

Vendor app பின்னணியிலும் இடத்தை அனுப்பும் (வரும் வழியில் மட்டும், notification தெரியும்). Play Console-இல் "Foreground service: location" பற்றிக் கேட்டால்: "vendor வேலைக்கு வரும்போது customer அவர் இடத்தைப் பார்க்க".

iPhone: `Info.plist` வாக்கியங்கள், push code அனைத்தையும் script தானே சேர்க்கும். Xcode-இல் நீங்கள் செய்ய வேண்டியவை: Signing & Capabilities → உங்கள் team, customer மற்றும் vendor app-க்கு **Push Notifications** capability, Firebase-இலிருந்து `GoogleService-Info.plist`.

Razorpay-க்கு சொந்த சிறிய plugin உள்ளது: `apps/web/native/razorpay`. (Razorpay-இன் `capacitor-razorpay` 1.3 Capacitor 9-உடன் build ஆகாது.)

### உண்மைப் போனில் சோதிக்க வேண்டியவை

இவை இன்னும் எந்தப் போனிலும் ஓடவில்லை:

- [ ] OTP SMS வருகிறதா (Jio, Airtel, Vi, BSNL)
- [ ] App மூடியிருக்கும்போது vendor-க்கு புது வேலை ஒலிக்கிறதா (Xiaomi, Vivo, Oppo, Realme-இல் battery saver தடுக்கலாம்)
- [ ] செய்தியைத் தொட்டால் சரியான பக்கம் திறக்கிறதா
- [ ] Razorpay-இல் GPay / PhonePe திறந்து திரும்ப வருகிறதா
- [ ] அழைப்பில் இரு பக்கமும் Exotel எண் மட்டும் தெரிகிறதா
- [ ] Camera, GPS, குரல்
- [ ] Vendor வரும் வழியில் Google Maps திறந்து, திரையை அணைத்து 10 நிமிடம்: customer-க்கு இடம் நகர்கிறதா; சேர்ந்ததும் notification மறைகிறதா

## Play Store / App Store

- Account நீக்கும் வசதி இரண்டு app-களிலும் உள்ளது (என் கணக்கு / நான் பக்கத்தின் கீழே). Play Store ஒரு web முகவரியும் கேட்கும்: customer website-இன் `/tabs/account` பக்கத்தைக் கொடுக்கலாம்.
- Vendor ஆவணங்கள் நீக்கிய பிறகு 180 நாள் இருக்கும் (`PAPERS_KEEP_DAYS`). எத்தனை நாள் சரி என்று வழக்கறிஞரிடம் கேட்டு, privacy policy-இலும் எழுதவும்.

## Account இல்லாமல் இப்போதே பார்க்க

`npm run providers:pretend` நான்கு சேவைகளைப் போல நடிக்கும் server ஒன்றைத் தொடங்கும்; அது சொல்லும் வழியில் API-ஐத் தொடங்கவும். `npm run e2e:connect` முழுவதையும் browser-இல் ஓட்டும்.
