/**
 * The home services people ask for most, with names in six languages, everyday search words, a price and a time.
 * Prices are a starting point: HQ sets its own in the panel (Services), and switches off what it does not sell.
 * Added once to a server that already has a catalog; nothing that is there is changed (items are found by their code).
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as s from '../apps/api/src/db/schema';
import type { Db } from './base';

/** English | Tamil | Telugu | Kannada | Malayalam | Hindi */
type Names = string;
/** code, ₹, minutes, names ('' = same as the service), warranty days (30 when left out) */
type V = [string, number, number, Names, number?];
/** code, names, search words, price lines */
type S = [string, Names, string, V[]];
const LANGS = ['en', 'ta', 'te', 'kn', 'ml', 'hi'];

const CATALOG: { code: string; names?: Names; groups: { code: string; names?: Names; services: S[] }[] }[] = [
  { code: 'electrician', groups: [
    { code: 'switch-socket', services: [
      ['socket-replacement', 'Socket replacement|பிளக் சாக்கெட் மாற்றம்|సాకెట్ మార్పు|ಸಾಕೆಟ್ ಬದಲಾವಣೆ|സോക്കറ്റ് മാറ്റൽ|सॉकेट बदलना', 'plug point socket plug velai seiyala பிளக் பாயிண்ட்', [['socket-replace', 99, 20, '']]],
    ] },
    { code: 'lights', names: 'Lights|விளக்குகள்|లైట్లు|ಲೈಟ್‌ಗಳು|ലൈറ്റുകൾ|लाइट', services: [
      ['light-fitting', 'Light fitting|லைட் பொருத்துதல்|లైట్ బిగించడం|ಲೈಟ್ ಅಳವಡಿಕೆ|ലൈറ്റ് ഘടിപ്പിക്കൽ|लाइट लगाना', 'bulb tube light led light eriyala லைட் எரியல டியூப் லைட்', [
        ['tube-light-fit', 129, 20, 'Tube light / LED|டியூப் லைட் / LED|ట్యూబ్ లైట్ / LED|ಟ್ಯೂಬ್ ಲೈಟ್ / LED|ട്യൂബ് ലൈറ്റ് / LED|ट्यूब लाइट / LED'],
        ['hanging-light-fit', 499, 60, 'Hanging light / chandelier|தொங்கும் விளக்கு|వేలాడే లైట్|ತೂಗು ದೀಪ|തൂക്കു വിളക്ക്|झूमर / लटकती लाइट'],
      ]],
    ] },
    { code: 'wiring', names: 'Wiring|வயரிங்|వైరింగ్|ವೈರಿಂಗ್|വയറിംഗ്|वायरिंग', services: [
      ['power-problem', 'No power / MCB trips|கரண்ட் இல்லை / MCB trip|కరెంట్ లేదు / MCB ట్రిప్|ಕರೆಂಟ್ ಇಲ್ಲ / MCB ಟ್ರಿಪ್|കറന്റ് ഇല്ല / MCB ട്രിപ്പ്|बिजली नहीं / MCB ट्रिप', 'current illa power cut fuse short circuit mcb கரண்ட் வரல ஃபியூஸ்', [['power-check', 199, 45, '']]],
      ['new-wiring-point', 'New wiring point|புதிய மின் பாயிண்ட்|కొత్త వైరింగ్ పాయింట్|ಹೊಸ ವೈರಿಂಗ್ ಪಾಯಿಂಟ್|പുതിയ വയറിംഗ് പോയിന്റ്|नया वायरिंग पॉइंट', 'new point extra plug point wire puthu point', [['wiring-point', 349, 60, '']]],
      ['doorbell-fitting', 'Doorbell fitting|காலிங் பெல் பொருத்துதல்|కాలింగ్ బెల్ బిగించడం|ಕಾಲಿಂಗ್ ಬೆಲ್ ಅಳವಡಿಕೆ|കോളിംഗ് ബെൽ ഘടിപ്പിക്കൽ|डोरबेल लगाना', 'calling bell door bell காலிங் பெல்', [['doorbell-fit', 149, 30, '']]],
      ['inverter-fitting', 'Inverter and battery|இன்வெர்ட்டர், பேட்டரி|ఇన్వర్టర్, బ్యాటరీ|ಇನ್ವರ್ಟರ್, ಬ್ಯಾಟರಿ|ഇൻവെർട്ടർ, ബാറ്ററി|इन्वर्टर और बैटरी', 'ups inverter battery backup இன்வெர்ட்டர்', [
        ['inverter-install', 499, 60, 'Installation|பொருத்துதல்|బిగించడం|ಅಳವಡಿಕೆ|ഘടിപ്പിക്കൽ|लगाना'],
        ['inverter-check', 299, 45, 'Check and repair|சோதனை, பழுது நீக்கம்|పరిశీలన, రిపేర్|ಪರಿಶೀಲನೆ, ರಿಪೇರಿ|പരിശോധന, റിപ്പയർ|जाँच और मरम्मत'],
      ]],
    ] },
  ] },
  { code: 'plumbing', groups: [
    { code: 'tap', services: [
      ['tap-replacement', 'New tap fitting|புதிய குழாய் பொருத்துதல்|కొత్త కుళాయి బిగించడం|ಹೊಸ ನಲ್ಲಿ ಅಳವಡಿಕೆ|പുതിയ ടാപ്പ് ഘടിപ്പിക്കൽ|नया नल लगाना', 'new tap puthu kuzhai புது குழாய்', [['tap-replace', 179, 30, '']]],
      ['shower-fitting', 'Shower fitting|ஷவர் பொருத்துதல்|షవర్ బిగించడం|ಶವರ್ ಅಳವಡಿಕೆ|ഷവർ ഘടിപ്പിക്കൽ|शावर लगाना', 'shower bathroom shower ஷவர்', [['shower-fit', 249, 40, '']]],
    ] },
    { code: 'pipes-drains', names: 'Pipes and drains|பைப், அடைப்பு|పైపులు, డ్రైనేజీ|ಪೈಪ್, ಡ್ರೈನ್|പൈപ്പ്, ഡ്രെയിൻ|पाइप और नाली', services: [
      ['pipe-leak', 'Pipe leak repair|பைப் ஒழுகல் சரி செய்தல்|పైప్ లీక్ రిపేర్|ಪೈಪ್ ಸೋರಿಕೆ ರಿಪೇರಿ|പൈപ്പ് ചോർച്ച റിപ്പയർ|पाइप लीक की मरम्मत', 'pipe leak water leak பைப் லீக் தண்ணி கசியுது', [['pipe-leak-fix', 249, 45, '']]],
      ['drain-block', 'Drain blockage|கழிவுநீர் அடைப்பு நீக்கம்|డ్రైనేజీ బ్లాక్ తొలగింపు|ಡ್ರೈನ್ ಬ್ಲಾಕ್ ತೆಗೆಯುವುದು|ഡ്രെയിൻ ബ്ലോക്ക് നീക്കൽ|नाली का जाम खोलना', 'sink block adaippu drainage block தண்ணி போகல அடைப்பு', [
        ['sink-block', 249, 45, 'Kitchen sink / basin|சிங்க் / வாஷ் பேசின்|సింక్ / వాష్ బేసిన్|ಸಿಂಕ್ / ವಾಶ್ ಬೇಸಿನ್|സിങ്ക് / വാഷ് ബേസിൻ|सिंक / वॉश बेसिन'],
        ['bathroom-block', 349, 60, 'Bathroom floor drain|குளியலறை அடைப்பு|బాత్రూమ్ డ్రైన్|ಬಾತ್‌ರೂಮ್ ಡ್ರೈನ್|ബാത്ത്റൂം ഡ്രെയിൻ|बाथरूम की नाली'],
      ]],
    ] },
    { code: 'bathroom-fittings', names: 'Toilet and basin|டாய்லெட், பேசின்|టాయిలెట్, బేసిన్|ಟಾಯ್ಲೆಟ್, ಬೇಸಿನ್|ടോയ്‌ലറ്റ്, ബേസിൻ|टॉयलेट और बेसिन', services: [
      ['toilet-repair', 'Toilet and flush repair|டாய்லெட், ஃப்ளஷ் பழுது|టాయిలెట్, ఫ్లష్ రిపేర్|ಟಾಯ್ಲೆಟ್, ಫ್ಲಶ್ ರಿಪೇರಿ|ടോയ്‌ലറ്റ്, ഫ്ലഷ് റിപ്പയർ|टॉयलेट और फ्लश की मरम्मत', 'flush tank toilet flush velai seiyala ஃப்ளஷ்', [
        ['flush-repair', 249, 45, 'Flush tank repair|ஃப்ளஷ் டேங்க் பழுது|ఫ్లష్ ట్యాంక్ రిపేర్|ಫ್ಲಶ್ ಟ್ಯಾಂಕ್ ರಿಪೇರಿ|ഫ്ലഷ് ടാങ്ക് റിപ്പയർ|फ्लश टैंक की मरम्मत'],
        ['toilet-install', 1299, 120, 'New toilet fitting|புதிய டாய்லெட் பொருத்துதல்|కొత్త టాయిలెట్ బిగించడం|ಹೊಸ ಟಾಯ್ಲೆಟ್ ಅಳವಡಿಕೆ|പുതിയ ടോയ്‌ലറ്റ് ഘടിപ്പിക്കൽ|नया टॉयलेट लगाना'],
      ]],
      ['washbasin-fitting', 'Wash basin fitting|வாஷ் பேசின் பொருத்துதல்|వాష్ బేసిన్ బిగించడం|ವಾಶ್ ಬೇಸಿನ್ ಅಳವಡಿಕೆ|വാഷ് ബേസിൻ ഘടിപ്പിക്കൽ|वॉश बेसिन लगाना', 'wash basin sink வாஷ் பேசின்', [['washbasin-fit', 499, 75, '']]],
    ] },
    { code: 'tank-motor', names: 'Water tank and motor|தண்ணீர் டேங்க், மோட்டார்|వాటర్ ట్యాంక్, మోటార్|ನೀರಿನ ಟ್ಯಾಂಕ್, ಮೋಟಾರ್|വാട്ടർ ടാങ്ക്, മോട്ടോർ|पानी की टंकी और मोटर', services: [
      ['motor-repair', 'Water motor|தண்ணீர் மோட்டார்|వాటర్ మోటార్|ನೀರಿನ ಮೋಟಾರ್|വാട്ടർ മോട്ടോർ|पानी की मोटर', 'motor odala thanni varala motor pump மோட்டார் ஓடல தண்ணி வரல', [
        ['motor-check', 299, 60, 'Check and repair|சோதனை, பழுது நீக்கம்|పరిశీలన, రిపేర్|ಪರಿಶೀಲನೆ, ರಿಪೇರಿ|പരിശോധന, റിപ്പയർ|जाँच और मरम्मत'],
        ['motor-install', 699, 90, 'New motor fitting|புதிய மோட்டார் பொருத்துதல்|కొత్త మోటార్ బిగించడం|ಹೊಸ ಮೋಟಾರ್ ಅಳವಡಿಕೆ|പുതിയ മോട്ടോർ ഘടിപ്പിക്കൽ|नई मोटर लगाना'],
      ]],
      ['water-tank-fitting', 'Overhead tank fitting|மாடி டேங்க் பொருத்துதல்|ఓవర్‌హెడ్ ట్యాంక్ బిగించడం|ಓವರ್‌ಹೆಡ್ ಟ್ಯಾಂಕ್ ಅಳವಡಿಕೆ|ഓവർഹെഡ് ടാങ്ക് ഘടിപ്പിക്കൽ|छत की टंकी लगाना', 'sintex tank overhead tank டேங்க்', [['water-tank-fit', 999, 120, '']]],
    ] },
  ] },
  { code: 'painting', groups: [
    { code: 'wall-paint', services: [
      ['one-wall-painting', 'One wall painting|ஒரு சுவர் பெயிண்ட்|ఒక గోడ పెయింట్|ಒಂದು ಗೋಡೆ ಪೇಂಟ್|ഒരു ചുവർ പെയിന്റ്|एक दीवार की पेंटिंग', 'single wall accent wall ஒரு சுவர்', [['one-wall-paint', 1499, 240, '']]],
      ['wall-waterproofing', 'Damp wall treatment|சுவர் ஈரக்கசிவு சரி செய்தல்|గోడ తేమ నివారణ|ಗೋಡೆ ತೇವ ನಿವಾರಣೆ|ചുവരിലെ ഈർപ്പം മാറ്റൽ|दीवार की सीलन का इलाज', 'waterproofing damp seepage suvar oorudhu கசிவு ஈரம்', [['waterproof-wall', 2499, 300, 'One wall|ஒரு சுவர்|ఒక గోడ|ಒಂದು ಗೋಡೆ|ഒരു ചുവർ|एक दीवार']]],
    ] },
    { code: 'wood-polish', names: 'Doors and wood|கதவு, மரம்|తలుపులు, చెక్క|ಬಾಗಿಲು, ಮರ|വാതിൽ, തടി|दरवाज़े और लकड़ी', services: [
      ['door-painting', 'Door painting or polish|கதவு பெயிண்ட் / பாலிஷ்|తలుపు పెయింట్ / పాలిష్|ಬಾಗಿಲು ಪೇಂಟ್ / ಪಾಲಿಶ್|വാതിൽ പെയിന്റ് / പോളിഷ്|दरवाज़े की पेंट / पॉलिश', 'door polish varnish wood polish கதவு பாலிஷ்', [['door-paint', 799, 180, 'One door|ஒரு கதவு|ఒక తలుపు|ಒಂದು ಬಾಗಿಲು|ഒരു വാതിൽ|एक दरवाज़ा']]],
    ] },
  ] },
  { code: 'ac-cooler', names: 'AC and cooler|ஏசி, கூலர்|ఏసీ, కూలర్|ಎಸಿ, ಕೂಲರ್|എസി, കൂളർ|एसी और कूलर', groups: [
    { code: 'ac', names: 'AC|ஏசி|ఏసీ|ಎಸಿ|എസി|एसी', services: [
      ['ac-service', 'AC service|ஏசி சர்வீஸ்|ఏసీ సర్వీస్|ಎಸಿ ಸರ್ವಿಸ್|എസി സർവീസ്|एसी सर्विस', 'ac clean ac wash ac cooling illa ஏசி கூலிங் இல்ல', [
        ['split-ac-service', 599, 60, 'Split AC|ஸ்ப்ளிட் ஏசி|స్ప్లిట్ ఏసీ|ಸ್ಪ್ಲಿಟ್ ಎಸಿ|സ്പ്ലിറ്റ് എസി|स्प्लिट एसी'],
        ['window-ac-service', 499, 60, 'Window AC|விண்டோ ஏசி|విండో ఏసీ|ವಿಂಡೋ ಎಸಿ|വിൻഡോ എസി|विंडो एसी'],
      ]],
      ['ac-repair', 'AC repair|ஏசி பழுது நீக்கம்|ఏసీ రిపేర్|ಎಸಿ ರಿಪೇರಿ|എസി റിപ്പയർ|एसी की मरम्मत', 'ac odala ac not working ac water leak ஏசி ஓடல', [['ac-check', 299, 60, 'Check and small repair|சோதனை, சிறு பழுது|పరిశీలన, చిన్న రిపేర్|ಪರಿಶೀಲನೆ, ಸಣ್ಣ ರಿಪೇರಿ|പരിശോധന, ചെറിയ റിപ്പയർ|जाँच और छोटी मरम्मत']]],
      ['ac-gas-filling', 'AC gas filling|ஏசி கேஸ் நிரப்புதல்|ఏసీ గ్యాస్ నింపడం|ಎಸಿ ಗ್ಯಾಸ್ ತುಂಬುವುದು|എസി ഗ്യാസ് നിറയ്ക്കൽ|एसी में गैस भरना', 'ac gas gas refill ஏசி கேஸ்', [['ac-gas-fill', 2499, 90, '']]],
      ['ac-installation', 'AC fitting and removal|ஏசி பொருத்துதல், கழற்றுதல்|ఏసీ బిగించడం, తీయడం|ಎಸಿ ಅಳವಡಿಕೆ, ತೆಗೆಯುವುದು|എസി ഘടിപ്പിക്കൽ, അഴിക്കൽ|एसी लगाना और उतारना', 'ac install uninstall shifting ஏசி மாட்டணும்', [
        ['ac-install', 1499, 120, 'Fitting|பொருத்துதல்|బిగించడం|ಅಳವಡಿಕೆ|ഘടിപ്പിക്കൽ|लगाना'],
        ['ac-uninstall', 699, 60, 'Removal|கழற்றுதல்|తీయడం|ತೆಗೆಯುವುದು|അഴിക്കൽ|उतारना'],
      ]],
    ] },
    { code: 'cooler', names: 'Air cooler|ஏர் கூலர்|ఎయిర్ కూలర్|ಏರ್ ಕೂಲರ್|എയർ കൂളർ|एयर कूलर', services: [
      ['cooler-repair', 'Air cooler repair|ஏர் கூலர் பழுது|ఎయిర్ కూలర్ రిపేర్|ಏರ್ ಕೂಲರ್ ರಿಪೇರಿ|എയർ കൂളർ റിപ്പയർ|एयर कूलर की मरम्मत', 'air cooler கூலர்', [['cooler-check', 249, 45, '']]],
    ] },
  ] },
  { code: 'appliance-repair', names: 'Appliance repair|வீட்டுச் சாதனப் பழுது|గృహోపకరణాల రిపేర్|ಗೃಹೋಪಕರಣ ರಿಪೇರಿ|വീട്ടുപകരണ റിപ്പയർ|घरेलू उपकरण मरम्मत', groups: [
    { code: 'laundry-cooling', names: 'Washing machine and fridge|வாஷிங் மெஷின், ஃபிரிட்ஜ்|వాషింగ్ మెషిన్, ఫ్రిజ్|ವಾಷಿಂಗ್ ಮೆಷಿನ್, ಫ್ರಿಜ್|വാഷിംഗ് മെഷീൻ, ഫ്രിഡ്ജ്|वॉशिंग मशीन और फ्रिज', services: [
      ['washing-machine-repair', 'Washing machine repair|வாஷிங் மெஷின் பழுது|వాషింగ్ మెషిన్ రిపేర్|ವಾಷಿಂಗ್ ಮೆಷಿನ್ ರಿಪೇರಿ|വാഷിംഗ് മെഷീൻ റിപ്പയർ|वॉशिंग मशीन की मरम्मत', 'washing machine odala suthala வாஷிங் மெஷின் ஓடல', [
        ['washer-top-load', 299, 60, 'Top load|டாப் லோட்|టాప్ లోడ్|ಟಾಪ್ ಲೋಡ್|ടോപ്പ് ലോഡ്|टॉप लोड'],
        ['washer-front-load', 399, 60, 'Front load|ஃப்ரண்ட் லோட்|ఫ్రంట్ లోడ్|ಫ್ರಂಟ್ ಲೋಡ್|ഫ്രണ്ട് ലോഡ്|फ्रंट लोड'],
      ]],
      ['fridge-repair', 'Fridge repair|ஃபிரிட்ஜ் பழுது|ఫ్రిజ్ రిపేర్|ಫ್ರಿಜ್ ರಿಪೇರಿ|ഫ്രിഡ്ജ് റിപ്പയർ|फ्रिज की मरम्मत', 'fridge cooling illa refrigerator ஃபிரிட்ஜ் கூலிங் இல்ல', [
        ['fridge-single-door', 299, 60, 'Single door|ஒரு கதவு|సింగిల్ డోర్|ಸಿಂಗಲ್ ಡೋರ್|സിംഗിൾ ഡോർ|सिंगल डोर'],
        ['fridge-double-door', 399, 60, 'Double door|இரண்டு கதவு|డబుల్ డోర్|ಡಬಲ್ ಡೋರ್|ഡബിൾ ഡോർ|डबल डोर'],
      ]],
    ] },
    { code: 'geyser-water', names: 'Geyser and water purifier|கீசர், RO|గీజర్, RO|ಗೀಸರ್, RO|ഗീസർ, RO|गीज़र और RO', services: [
      ['geyser-service', 'Geyser|கீசர்|గీజర్|ಗೀಸರ್|ഗീസർ|गीज़र', 'water heater geyser sudu thanni varala சுடு தண்ணி வரல', [
        ['geyser-repair', 299, 45, 'Repair|பழுது நீக்கம்|రిపేర్|ರಿಪೇರಿ|റിപ്പയർ|मरम्मत'],
        ['geyser-install', 499, 60, 'Fitting|பொருத்துதல்|బిగించడం|ಅಳವಡಿಕೆ|ഘടിപ്പിക്കൽ|लगाना'],
      ]],
      ['water-purifier-service', 'RO water purifier|RO குடிநீர் சுத்திகரிப்பான்|RO వాటర్ ప్యూరిఫైయర్|RO ನೀರು ಶುದ್ಧೀಕರಣ|RO വാട്ടർ പ്യൂരിഫയർ|RO वॉटर प्यूरीफायर', 'ro filter water purifier kudi thanni ஆர்ஓ ஃபில்டர்', [
        ['ro-service', 399, 45, 'Service|சர்வீஸ்|సర్వీస్|ಸರ್ವಿಸ್|സർവീസ്|सर्विस'],
        ['ro-install', 499, 60, 'Fitting|பொருத்துதல்|బిగించడం|ಅಳವಡಿಕೆ|ഘടിപ്പിക്കൽ|लगाना'],
      ]],
    ] },
    { code: 'kitchen-appliances', names: 'Kitchen appliances|சமையலறைச் சாதனங்கள்|వంటగది ఉపకరణాలు|ಅಡುಗೆಮನೆ ಉಪಕರಣ|അടുക്കള ഉപകരണങ്ങൾ|रसोई के उपकरण', services: [
      ['gas-stove-repair', 'Gas stove service|கேஸ் அடுப்பு சர்வீஸ்|గ్యాస్ స్టవ్ సర్వీస్|ಗ್ಯಾಸ್ ಸ್ಟೌ ಸರ್ವಿಸ್|ഗ്യാസ് സ്റ്റൗ സർവീസ്|गैस चूल्हे की सर्विस', 'gas stove aduppu burner கேஸ் அடுப்பு', [['gas-stove-service', 249, 45, '']]],
      ['chimney-cleaning', 'Kitchen chimney cleaning|சிம்னி சுத்தம்|చిమ్నీ శుభ్రం|ಚಿಮಣಿ ಸ್ವಚ್ಛತೆ|ചിമ്മിനി വൃത്തിയാക്കൽ|चिमनी की सफाई', 'chimney சிம்னி', [['chimney-clean', 799, 75, '', 7]]],
      ['microwave-repair', 'Microwave repair|மைக்ரோவேவ் பழுது|మైక్రోవేవ్ రిపేర్|ಮೈಕ್ರೋವೇವ್ ರಿಪೇರಿ|മൈക്രോവേവ് റിപ്പയർ|माइक्रोवेव की मरम्मत', 'microwave oven ஓவன்', [['microwave-check', 299, 45, '']]],
      ['mixer-grinder-repair', 'Mixer and grinder repair|மிக்ஸி, கிரைண்டர் பழுது|మిక్సీ, గ్రైండర్ రిపేర్|ಮಿಕ್ಸಿ, ಗ್ರೈಂಡರ್ ರಿಪೇರಿ|മിക്സി, ഗ്രൈൻഡർ റിപ്പയർ|मिक्सर और ग्राइंडर की मरम्मत', 'mixie grinder mixer மிக்ஸி ஓடல', [['mixer-grinder-check', 199, 30, '']]],
    ] },
    { code: 'tv', names: 'TV|டிவி|టీవీ|ಟಿವಿ|ടിവി|टीवी', services: [
      ['tv-service', 'TV|டிவி|టీవీ|ಟಿವಿ|ടിവി|टीवी', 'television tv odala tv wall mount டிவி', [
        ['tv-wall-mount', 399, 45, 'Fix on the wall|சுவரில் பொருத்துதல்|గోడకు బిగించడం|ಗೋಡೆಗೆ ಅಳವಡಿಕೆ|ചുവരിൽ ഘടിപ്പിക്കൽ|दीवार पर लगाना'],
        ['tv-repair', 299, 60, 'Check and repair|சோதனை, பழுது நீக்கம்|పరిశీలన, రిపేర్|ಪರಿಶೀಲನೆ, ರಿಪೇರಿ|പരിശോധന, റിപ്പയർ|जाँच और मरम्मत'],
      ]],
    ] },
  ] },
  { code: 'cleaning', names: 'Cleaning|சுத்தம் செய்தல்|శుభ్రపరచడం|ಸ್ವಚ್ಛತೆ|വൃത്തിയാക്കൽ|सफाई', groups: [
    { code: 'home-cleaning', names: 'Home|வீடு|ఇల్లు|ಮನೆ|വീട്|घर', services: [
      ['full-home-cleaning', 'Full home cleaning|முழு வீடு சுத்தம்|పూర్తి ఇంటి శుభ్రత|ಪೂರ್ತಿ ಮನೆ ಸ್ವಚ್ಛತೆ|വീട് മുഴുവൻ വൃത്തിയാക്കൽ|पूरे घर की सफाई', 'deep clean veedu suththam வீடு சுத்தம்', [
        ['home-clean-1bhk', 1999, 240, '1 BHK|1 BHK|1 BHK|1 BHK|1 BHK|1 BHK', 0],
        ['home-clean-2bhk', 2799, 300, '2 BHK|2 BHK|2 BHK|2 BHK|2 BHK|2 BHK', 0],
        ['home-clean-3bhk', 3599, 420, '3 BHK|3 BHK|3 BHK|3 BHK|3 BHK|3 BHK', 0],
      ]],
      ['bathroom-cleaning', 'Bathroom cleaning|குளியலறை சுத்தம்|బాత్రూమ్ శుభ్రం|ಬಾತ್‌ರೂಮ್ ಸ್ವಚ್ಛತೆ|ബാത്ത്റൂം വൃത്തിയാക്കൽ|बाथरूम की सफाई', 'toilet clean bathroom பாத்ரூம்', [['bathroom-clean', 449, 60, 'One bathroom|ஒரு குளியலறை|ఒక బాత్రూమ్|ಒಂದು ಬಾತ್‌ರೂಮ್|ഒരു ബാത്ത്റൂം|एक बाथरूम', 0]]],
      ['kitchen-cleaning', 'Kitchen cleaning|சமையலறை சுத்தம்|వంటగది శుభ్రం|ಅಡುಗೆಮನೆ ಸ್ವಚ್ಛತೆ|അടുക്കള വൃത്തിയാക്കൽ|रसोई की सफाई', 'kitchen clean samayal arai கிச்சன்', [['kitchen-clean', 999, 150, '', 0]]],
    ] },
    { code: 'sofa-bed-cleaning', names: 'Sofa and bed|சோபா, மெத்தை|సోఫా, మంచం|ಸೋಫಾ, ಹಾಸಿಗೆ|സോഫ, കിടക്ക|सोफा और गद्दा', services: [
      ['sofa-cleaning', 'Sofa cleaning|சோபா சுத்தம்|సోఫా శుభ్రం|ಸೋಫಾ ಸ್ವಚ್ಛತೆ|സോഫ വൃത്തിയാക്കൽ|सोफे की सफाई', 'sofa shampoo சோபா', [
        ['sofa-clean-3', 599, 60, '3 seats|3 இருக்கை|3 సీట్లు|3 ಸೀಟು|3 സീറ്റ്|3 सीट', 0],
        ['sofa-clean-5', 899, 90, '5 seats|5 இருக்கை|5 సీట్లు|5 ಸೀಟು|5 സീറ്റ്|5 सीट', 0],
      ]],
      ['mattress-cleaning', 'Mattress cleaning|மெத்தை சுத்தம்|పరుపు శుభ్రం|ಹಾಸಿಗೆ ಸ್ವಚ್ಛತೆ|മെത്ത വൃത്തിയാക്കൽ|गद्दे की सफाई', 'bed mattress மெத்தை', [['mattress-clean', 499, 60, '', 0]]],
    ] },
    { code: 'tank-cleaning', names: 'Water tank|தண்ணீர் டேங்க்|వాటర్ ట్యాంక్|ನೀರಿನ ಟ್ಯಾಂಕ್|വാട്ടർ ടാങ്ക്|पानी की टंकी', services: [
      ['water-tank-cleaning', 'Water tank cleaning|தண்ணீர் டேங்க் சுத்தம்|వాటర్ ట్యాంక్ శుభ్రం|ನೀರಿನ ಟ್ಯಾಂಕ್ ಸ್ವಚ್ಛತೆ|വാട്ടർ ടാങ്ക് വൃത്തിയാക്കൽ|पानी की टंकी की सफाई', 'tank clean sintex sump டேங்க் கிளீன்', [
        ['tank-clean-small', 699, 75, 'Up to 1,000 litres|1,000 லிட்டர் வரை|1,000 లీటర్ల వరకు|1,000 ಲೀಟರ್ ವರೆಗೆ|1,000 ലിറ്റർ വരെ|1,000 लीटर तक', 0],
        ['tank-clean-large', 1199, 120, 'Above 1,000 litres / sump|1,000 லிட்டருக்கு மேல் / சம்ப்|1,000 లీటర్లకు పైగా / సంప్|1,000 ಲೀಟರ್ ಮೇಲೆ / ಸಂಪ್|1,000 ലിറ്ററിന് മുകളിൽ / സംപ്|1,000 लीटर से ज़्यादा / सम्प', 0],
      ]],
    ] },
  ] },
  { code: 'pest-control', names: 'Pest control|பூச்சிக் கட்டுப்பாடு|పురుగుల నియంత్రణ|ಕೀಟ ನಿಯಂತ್ರಣ|കീട നിയന്ത്രണം|कीट नियंत्रण', groups: [
    { code: 'pests', names: 'Insects|பூச்சிகள்|పురుగులు|ಕೀಟಗಳು|കീടങ്ങൾ|कीड़े', services: [
      ['cockroach-control', 'Cockroach and ant control|கரப்பான், எறும்பு ஒழிப்பு|బొద్దింకలు, చీమల నివారణ|ಜಿರಳೆ, ಇರುವೆ ನಿಯಂತ್ರಣ|പാറ്റ, ഉറുമ്പ് നിയന്ത്രണം|कॉकरोच और चींटी नियंत्रण', 'karappan erumbu poochi cockroach கரப்பான் பூச்சி', [['cockroach-treat', 899, 60, '']]],
      ['termite-control', 'Termite control|கரையான் ஒழிப்பு|చెదపురుగుల నివారణ|ಗೆದ್ದಲು ನಿಯಂತ್ರಣ|ചിതൽ നിയന്ത്രണം|दीमक नियंत्रण', 'karaiyan termite கரையான்', [['termite-treat', 2999, 180, '', 180]]],
      ['bedbug-control', 'Bed bug control|மூட்டைப்பூச்சி ஒழிப்பு|నల్లుల నివారణ|ತಿಗಣೆ ನಿಯಂತ್ರಣ|മൂട്ട നിയന്ത്രണം|खटमल नियंत्रण', 'moottai poochi bed bug மூட்டை பூச்சி', [['bedbug-treat', 1299, 90, '']]],
    ] },
  ] },
  { code: 'carpentry', names: 'Carpentry|தச்சு வேலை|వడ్రంగి పని|ಮರಗೆಲಸ|മരപ്പണി|बढ़ई का काम', groups: [
    { code: 'furniture', names: 'Furniture|மரச்சாமான்|ఫర్నిచర్|ಪೀಠೋಪಕರಣ|ഫർണിച്ചർ|फर्नीचर', services: [
      ['furniture-assembly', 'Furniture assembly|மரச்சாமான் இணைத்தல்|ఫర్నిచర్ బిగించడం|ಪೀಠೋಪಕರಣ ಜೋಡಣೆ|ഫർണിച്ചർ ഘടിപ്പിക്കൽ|फर्नीचर जोड़ना', 'cot assembly table bed fitting கட்டில் மாட்டணும்', [
        ['assemble-small', 349, 60, 'Chair / table|நாற்காலி / மேசை|కుర్చీ / టేబుల్|ಕುರ್ಚಿ / ಮೇಜು|കസേര / മേശ|कुर्सी / मेज़'],
        ['assemble-large', 699, 120, 'Bed / wardrobe|கட்டில் / அலமாரி|మంచం / అల్మారా|ಮಂಚ / ಅಲ್ಮೇರಾ|കട്ടിൽ / അലമാര|पलंग / अलमारी'],
      ]],
      ['furniture-repair', 'Furniture and cupboard repair|மரச்சாமான், அலமாரி பழுது|ఫర్నిచర్, అల్మారా రిపేర్|ಪೀಠೋಪಕರಣ, ಅಲ್ಮೇರಾ ರಿಪೇರಿ|ഫർണിച്ചർ, അലമാര റിപ്പയർ|फर्नीचर और अलमारी की मरम्मत', 'cupboard hinge drawer sofa repair அலமாரி', [['furniture-fix', 299, 60, '']]],
    ] },
    { code: 'doors-windows', names: 'Doors and windows|கதவு, ஜன்னல்|తలుపులు, కిటికీలు|ಬಾಗಿಲು, ಕಿಟಕಿ|വാതിൽ, ജനൽ|दरवाज़े और खिड़कियाँ', services: [
      ['door-repair', 'Door repair|கதவு பழுது|తలుపు రిపేర్|ಬಾಗಿಲು ರಿಪೇರಿ|വാതിൽ റിപ്പയർ|दरवाज़े की मरम्मत', 'kadhavu door hinge கதவு மூடல', [['door-fix', 299, 60, '']]],
      ['door-lock', 'Door lock|கதவுப் பூட்டு|తలుపు తాళం|ಬಾಗಿಲು ಬೀಗ|വാതിൽ പൂട്ട്|दरवाज़े का ताला', 'lock key pootu saavi பூட்டு சாவி', [
        ['lock-repair', 249, 45, 'Repair|பழுது நீக்கம்|రిపేర్|ರಿಪೇರಿ|റിപ്പയർ|मरम्मत'],
        ['lock-install', 349, 45, 'New lock fitting|புதிய பூட்டு பொருத்துதல்|కొత్త తాళం బిగించడం|ಹೊಸ ಬೀಗ ಅಳವಡಿಕೆ|പുതിയ പൂട്ട് ഘടിപ്പിക്കൽ|नया ताला लगाना'],
      ]],
      ['curtain-rod-fitting', 'Curtain rod fitting|திரைச்சீலை கம்பி பொருத்துதல்|కర్టెన్ రాడ్ బిగించడం|ಕರ್ಟನ್ ರಾಡ್ ಅಳವಡಿಕೆ|കർട്ടൻ റോഡ് ഘടിപ്പിക്കൽ|परदे की रॉड लगाना', 'curtain screen திரை', [['curtain-rod-fit', 149, 30, 'One window|ஒரு ஜன்னல்|ఒక కిటికీ|ಒಂದು ಕಿಟಕಿ|ഒരു ജനൽ|एक खिड़की']]],
      ['mosquito-net-fitting', 'Window mosquito net|ஜன்னல் கொசு வலை|కిటికీ దోమతెర|ಕಿಟಕಿ ಸೊಳ್ಳೆ ಪರದೆ|ജനൽ കൊതുകുവല|खिड़की की मच्छर जाली', 'mosquito net kosu valai கொசு வலை', [['mosquito-net-fit', 499, 45, 'One window|ஒரு ஜன்னல்|ఒక కిటికీ|ಒಂದು ಕಿಟಕಿ|ഒരു ജനൽ|एक खिड़की']]],
    ] },
  ] },
  { code: 'masonry', names: 'Tiles and mason work|டைல்ஸ், கொத்தனார் வேலை|టైల్స్, మేస్త్రీ పని|ಟೈಲ್ಸ್, ಗಾರೆ ಕೆಲಸ|ടൈൽ, മേസ്തിരി പണി|टाइल और राजमिस्त्री', groups: [
    { code: 'tiles-walls', names: 'Floor and walls|தரை, சுவர்|నేల, గోడలు|ನೆಲ, ಗೋಡೆ|തറ, ചുവർ|फर्श और दीवारें', services: [
      ['tile-repair', 'Tile repair|டைல்ஸ் பழுது|టైల్స్ రిపేర్|ಟೈಲ್ಸ್ ರಿಪೇರಿ|ടൈൽ റിപ്പയർ|टाइल की मरम्मत', 'tiles broken udanja tile டைல்ஸ் உடஞ்சிருக்கு', [['tile-fix', 599, 120, 'Up to 4 tiles|4 டைல்ஸ் வரை|4 టైల్స్ వరకు|4 ಟೈಲ್ಸ್ ವರೆಗೆ|4 ടൈൽ വരെ|4 टाइल तक']]],
      ['wall-plaster-repair', 'Wall crack and plaster|சுவர் விரிசல், பூச்சு|గోడ పగుళ్లు, ప్లాస్టర్|ಗೋಡೆ ಬಿರುಕು, ಪ್ಲಾಸ್ಟರ್|ചുവരിലെ വിള്ളൽ, പ്ലാസ്റ്റർ|दीवार की दरार और प्लास्टर', 'crack cement poochu சுவர் விரிசல்', [['plaster-fix', 799, 150, '']]],
    ] },
  ] },
  { code: 'cctv-internet', names: 'CCTV and Wi-Fi|CCTV, Wi-Fi|CCTV, Wi-Fi|CCTV, Wi-Fi|CCTV, Wi-Fi|CCTV और Wi-Fi', groups: [
    { code: 'cameras-network', names: 'Camera and internet|கேமரா, இன்டர்நெட்|కెమెరా, ఇంటర్నెట్|ಕ್ಯಾಮೆರಾ, ಇಂಟರ್ನೆಟ್|ക്യാമറ, ഇന്റർനെറ്റ്|कैमरा और इंटरनेट', services: [
      ['cctv-service', 'CCTV camera|CCTV கேமரா|CCTV కెమెరా|CCTV ಕ್ಯಾಮೆರಾ|CCTV ക്യാമറ|CCTV कैमरा', 'cctv camera security கேமரா', [
        ['cctv-install', 499, 60, 'Fitting (one camera)|பொருத்துதல் (ஒரு கேமரா)|బిగించడం (ఒక కెమెరా)|ಅಳವಡಿಕೆ (ಒಂದು ಕ್ಯಾಮೆರಾ)|ഘടിപ്പിക്കൽ (ഒരു ക്യാമറ)|लगाना (एक कैमरा)'],
        ['cctv-repair', 349, 60, 'Check and repair|சோதனை, பழுது நீக்கம்|పరిశీలన, రిపేర్|ಪರಿಶೀಲನೆ, ರಿಪೇರಿ|പരിശോധന, റിപ്പയർ|जाँच और मरम्मत'],
      ]],
      ['wifi-setup', 'Wi-Fi router setup|Wi-Fi ரூட்டர் அமைத்தல்|Wi-Fi రౌటర్ సెటప్|Wi-Fi ರೌಟರ್ ಸೆಟಪ್|Wi-Fi റൂട്ടർ സെറ്റപ്പ്|Wi-Fi राउटर सेटअप', 'wifi internet net varala router இன்டர்நெட் வரல', [['wifi-router-setup', 299, 45, '']]],
    ] },
  ] },
  { code: 'gardening', names: 'Gardening|தோட்ட வேலை|తోట పని|ತೋಟದ ಕೆಲಸ|പൂന്തോട്ട പണി|बागवानी', groups: [
    { code: 'garden', names: 'Garden|தோட்டம்|తోట|ತೋಟ|പൂന്തോട്ടം|बगीचा', services: [
      ['garden-care', 'Garden care|தோட்டப் பராமரிப்பு|తోట సంరక్షణ|ತೋಟದ ಆರೈಕೆ|പൂന്തോട്ട പരിപാലനം|बगीचे की देखभाल', 'thottam chedi plant grass cutting தோட்டம் செடி புல்', [
        ['garden-visit', 499, 120, 'One visit (2 hours)|ஒரு முறை (2 மணி நேரம்)|ఒకసారి (2 గంటలు)|ಒಂದು ಬಾರಿ (2 ಗಂಟೆ)|ഒരു തവണ (2 മണിക്കൂർ)|एक बार (2 घंटे)', 0],
        ['grass-cutting', 699, 150, 'Grass cutting|புல் வெட்டுதல்|గడ్డి కోయడం|ಹುಲ್ಲು ಕತ್ತರಿಸುವುದು|പുല്ല് വെട്ടൽ|घास काटना', 0],
      ]],
      ['tree-cutting', 'Tree branch cutting|மரக்கிளை வெட்டுதல்|చెట్టు కొమ్మలు కోయడం|ಮರದ ಕೊಂಬೆ ಕತ್ತರಿಸುವುದು|മരക്കൊമ്പ് വെട്ടൽ|पेड़ की डाल काटना', 'maram tree kilai மரம்', [['tree-trim', 999, 120, 'One tree|ஒரு மரம்|ఒక చెట్టు|ಒಂದು ಮರ|ഒരു മരം|एक पेड़', 0]]],
    ] },
  ] },
  { code: 'shifting-help', names: 'House shifting help|வீடு மாற்ற உதவி|ఇల్లు మారేందుకు సహాయం|ಮನೆ ಬದಲಾವಣೆ ಸಹಾಯ|വീട് മാറാൻ സഹായം|घर बदलने में मदद', groups: [
    { code: 'helpers', names: 'Helpers|உதவியாளர்கள்|సహాయకులు|ಸಹಾಯಕರು|സഹായികൾ|हेल्पर', services: [
      ['packing-helper', 'Packing and lifting helper|பொருள் கட்ட, தூக்க உதவியாளர்|ప్యాకింగ్, మోసే సహాయకుడు|ಪ್ಯಾಕಿಂಗ್, ಎತ್ತುವ ಸಹಾಯಕ|പാക്കിംഗ്, ചുമട് സഹായി|पैकिंग और सामान उठाने वाला', 'packers movers helper load veedu maatha வீடு மாத்தணும் லோட்', [
        ['helper-half-day', 599, 240, 'One helper, 4 hours|ஒருவர், 4 மணி நேரம்|ఒకరు, 4 గంటలు|ಒಬ್ಬರು, 4 ಗಂಟೆ|ഒരാൾ, 4 മണിക്കൂർ|एक व्यक्ति, 4 घंटे', 0],
        ['helper-full-day', 999, 480, 'One helper, 8 hours|ஒருவர், 8 மணி நேரம்|ఒకరు, 8 గంటలు|ಒಬ್ಬರು, 8 ಗಂಟೆ|ഒരാൾ, 8 മണിക്കൂർ|एक व्यक्ति, 8 घंटे', 0],
      ]],
    ] },
  ] },
];

export async function addServices(db: Db): Promise<number> {
  let added = 0;
  const texts: (typeof s.translations.$inferInsert)[] = [];
  const say = (entity: string, entityId: string, names: Names) => {
    const all = names.split('|');
    if (all.length !== LANGS.length || all.some((t) => !t.trim() || t.length > 80)) throw new Error(`Names missing: ${names}`);
    all.forEach((text, n) => texts.push({ entity, entityId, field: 'name', lang: LANGS[n], text }));
  };
  const next = async (t: typeof s.categories | typeof s.subcategories | typeof s.services) => (await db.select({ n: sql<number>`coalesce(max(${t.sort}), 0)::int` }).from(t))[0].n;
  let [cs, gs, ss] = [await next(s.categories), await next(s.subcategories), await next(s.services)];
  for (const c of CATALOG) {
    let [cat] = await db.select().from(s.categories).where(eq(s.categories.code, c.code));
    if (!cat) {
      if (!c.names) continue; // HQ has no such trade and we have no name for it
      [cat] = await db.insert(s.categories).values({ code: c.code, sort: ++cs }).returning();
      say('category', cat.id, c.names);
    }
    for (const g of c.groups) {
      let [sub] = await db.select().from(s.subcategories).where(eq(s.subcategories.code, g.code));
      if (!sub) {
        if (!g.names) continue;
        [sub] = await db.insert(s.subcategories).values({ categoryId: cat.id, code: g.code, sort: ++gs }).returning();
        say('subcategory', sub.id, g.names);
      }
      for (const [code, names, words, lines] of g.services) {
        if ((await db.select().from(s.services).where(eq(s.services.code, code))).length) continue;
        const [svc] = await db.insert(s.services).values({ subcategoryId: sub.id, code, sort: ++ss }).returning();
        added++;
        say('service', svc.id, names);
        texts.push({ entity: 'service', entityId: svc.id, field: 'keywords', lang: 'xx', text: words });
        for (const [n, [vcode, rupees, durationMin, vnames, warrantyDays]] of lines.entries()) {
          const [v] = await db.insert(s.variants).values({ serviceId: svc.id, code: vcode, basePricePaise: rupees * 100, minPricePaise: Math.round(rupees * 80), maxPricePaise: Math.round(rupees * 130), durationMin, warrantyDays: warrantyDays ?? 30, sort: n }).returning();
          // An order shows only the name of the price line, so it must say what the thing is: Geyser – Repair
          const service = names.split('|');
          say('variant', v.id, vnames ? vnames.split('|').map((t, k) => `${service[k]} – ${t}`).join('|') : names);
        }
      }
    }
  }
  if (texts.length) await db.insert(s.translations).values(texts);
  return added;
}

/** The demo vendors (never on a real server) can do every service of this list, so that each one can be tried out. */
export async function demoSkills(db: Db, mobiles: string[]): Promise<void> {
  const members = await db.select({ id: s.vendorMemberships.id, orgId: s.vendorMemberships.orgId }).from(s.vendorMemberships)
    .innerJoin(s.vendors, eq(s.vendors.id, s.vendorMemberships.vendorId)).innerJoin(s.users, eq(s.users.id, s.vendors.userId))
    .where(and(inArray(s.users.mobile, mobiles), eq(s.users.kind, 'VENDOR'), eq(s.vendorMemberships.type, 'HOME')));
  const codes = CATALOG.flatMap((c) => c.groups.flatMap((g) => g.services.map((x) => x[0])));
  const all = await db.select({ id: s.services.id }).from(s.services).where(inArray(s.services.code, codes));
  for (const m of members) {
    const has = new Set((await db.select({ id: s.vendorSkills.serviceId }).from(s.vendorSkills).where(eq(s.vendorSkills.membershipId, m.id))).map((x) => x.id));
    const missing = all.filter((x) => !has.has(x.id));
    if (missing.length) await db.insert(s.vendorSkills).values(missing.map((x) => ({ orgId: m.orgId, membershipId: m.id, serviceId: x.id, approved: true })));
  }
}

const MARK = 'data/home-services-1';

/** For a server that already has a catalog: once, then never again. An empty one gets its catalog from seed.ts or setup.ts. */
export async function addServicesOnce(url: string, o: { demo?: string[] } = {}, log = true): Promise<void> {
  const pool = new Pool({ connectionString: url });
  try {
    if ((await pool.query('SELECT 1 FROM schema_migrations WHERE name = $1', [MARK])).rowCount) return;
    const db = drizzle(pool, { schema: s });
    if (!(await db.select().from(s.categories).limit(1)).length) return;
    await db.transaction(async (tx) => {
      const n = await addServices(tx as never);
      if (o.demo && process.env.NODE_ENV !== 'production') await demoSkills(tx as never, o.demo);
      await tx.execute(sql`INSERT INTO schema_migrations(name) VALUES (${MARK})`);
      if (log) console.log(`${n} home services added to the catalog`);
    });
  } finally {
    await pool.end();
  }
}
