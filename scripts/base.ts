/**
 * What every installation starts with: switches, a default commission and a translated starting catalog.
 * Used by the demo data (seed.ts) and by the first start of a real server (setup.ts). HQ changes all of it in the panel.
 */
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as s from '../apps/api/src/db/schema';

type Names = Record<string, string>;
export type Db = NodePgDatabase<typeof s>;

export async function baseFeatures(db: Db): Promise<void> {
  await db.insert(s.featureSettings).values([
    { featureKey: 'CASH_PAYMENT', orgId: null, enabled: true, config: { customerConfirms: true, confirmHours: 24 } },
    { featureKey: 'CART_SPLIT', orgId: null, enabled: true, config: { sameVendorFirst: true } },
    { featureKey: 'MULTI_DAY', orgId: null, enabled: true, config: { milestones: [30, 40, 30], hoursPerDay: 8, weeklyOff: 0, maxDays: 20 } },
    { featureKey: 'NO_SHOW', orgId: null, enabled: true, config: { waitMinutes: 15, feePaise: 10000, vendorCompensationPaise: 5000 }, orgEditable: { feePaise: { min: 5000, max: 15000 } } },
    { featureKey: 'CANCEL_FEE', orgId: null, enabled: true, config: { graceMinutes: 10, lateHours: 2, latePaise: 5000, onTheWayPaise: 10000, vendorCompensationPaise: 5000, blockUntilPaid: false } },
    { featureKey: 'ORDER_OVERRIDE', orgId: null, enabled: true, config: { maxPctPerOrder: 20, maxPaisePerOrder: 200000, maxPaisePerMonth: 2000000 } },
    { featureKey: 'ASSIGNMENT', orgId: null, enabled: true, config: { mode: 'AUTO', acceptSeconds: 60, maxOffers: 3 } },
    { featureKey: 'CALLS', orgId: null, enabled: true, config: { maxCallsPerOrder: 5, nightBlock: ['21:00', '07:00'], record: false } },
    { featureKey: 'TRAVEL_MODE', orgId: null, enabled: true, config: { maxDays: 7, needsApproval: true } },
    { featureKey: 'CHAT', orgId: null, enabled: true, config: {} },
    { featureKey: 'COUPONS', orgId: null, enabled: true, config: { maxPct: 30, maxPaise: 50000 } },
    { featureKey: 'TDS', orgId: null, enabled: true, config: { ratePct: 0.1, freePaise: 50000000 } },
    { featureKey: 'GEO_PHOTOS', orgId: null, enabled: true, config: { allowGallery: false, required: true } },
  ]);
}

export const translator = (db: Db) => async (entity: string, id: string, names: Names): Promise<void> => {
  await db.insert(s.translations).values(Object.entries(names).map(([lang, text]) => ({ entity, entityId: id, field: 'name', lang, text })));
};

export async function baseCatalog(db: Db) {
  const tr = translator(db);
  const [elec] = await db.insert(s.categories).values({ code: 'electrician', sort: 1 }).returning();
  await tr('category', elec.id, { en: 'Electrician', ta: 'மின்சார வேலை', te: 'ఎలక్ట్రీషియన్', kn: 'ಎಲೆಕ್ಟ್ರಿಷಿಯನ್', ml: 'ഇലക്ട്രീഷ്യൻ', hi: 'इलेक्ट्रीशियन' });
  const [plumb] = await db.insert(s.categories).values({ code: 'plumbing', sort: 2 }).returning();
  await tr('category', plumb.id, { en: 'Plumbing', ta: 'குழாய் வேலை', te: 'ప్లంబింగ్', kn: 'ಪ್ಲಂಬಿಂಗ್', ml: 'പ്ലംബിംഗ്', hi: 'प्लंबिंग' });

  const [fan] = await db.insert(s.subcategories).values({ categoryId: elec.id, code: 'fan', sort: 1 }).returning();
  await tr('subcategory', fan.id, { en: 'Fan', ta: 'மின்விசிறி', te: 'ఫ్యాన్', kn: 'ಫ್ಯಾನ್', ml: 'ഫാൻ', hi: 'पंखा' });
  const [sw] = await db.insert(s.subcategories).values({ categoryId: elec.id, code: 'switch-socket', sort: 2 }).returning();
  await tr('subcategory', sw.id, { en: 'Switch and socket', ta: 'சுவிட்ச் & சாக்கெட்', te: 'స్విచ్ & సాకెట్', kn: 'ಸ್ವಿಚ್ ಮತ್ತು ಸಾಕೆಟ್', ml: 'സ്വിച്ചും സോക്കറ്റും', hi: 'स्विच और सॉकेट' });
  const [tap] = await db.insert(s.subcategories).values({ categoryId: plumb.id, code: 'tap', sort: 1 }).returning();
  await tr('subcategory', tap.id, { en: 'Tap and mixer', ta: 'குழாய்', te: 'కుళాయి', kn: 'ನಲ್ಲಿ', ml: 'ടാപ്പ്', hi: 'नल' });

  const svc = async (subId: string, code: string, names: Names, vs: [string, number, number, Names][]) => {
    const [sv] = await db.insert(s.services).values({ subcategoryId: subId, code }).returning();
    await tr('service', sv.id, names);
    const ids: Record<string, string> = {};
    let i = 0;
    for (const [vcode, price, mins, vnames] of vs) {
      const [v] = await db
        .insert(s.variants)
        .values({ serviceId: sv.id, code: vcode, basePricePaise: price, minPricePaise: Math.round(price * 0.8), maxPricePaise: Math.round(price * 1.3), durationMin: mins, sort: i++ })
        .returning();
      await tr('variant', v.id, vnames);
      ids[vcode] = v.id;
    }
    return { id: sv.id, variants: ids };
  };
  const fanInstall = await svc(fan.id, 'fan-installation', { en: 'Fan installation', ta: 'மின்விசிறி பொருத்துதல்', te: 'ఫ్యాన్ బిగించడం', kn: 'ಫ್ಯಾನ್ ಅಳವಡಿಕೆ', ml: 'ഫാൻ ഘടിപ്പിക്കൽ', hi: 'पंखा लगाना' }, [
    ['ceiling-fan-install', 24900, 45, { en: 'Ceiling fan', ta: 'சீலிங் ஃபேன்', te: 'సీలింగ్ ఫ్యాన్', kn: 'ಸೀಲಿಂಗ್ ಫ್ಯಾನ್', ml: 'സീലിംഗ് ഫാൻ', hi: 'सीलिंग फैन' }],
    ['wall-fan-install', 19900, 30, { en: 'Wall fan', ta: 'சுவர் ஃபேன்', te: 'వాల్ ఫ్యాన్', kn: 'ವಾಲ್ ಫ್ಯಾನ್', ml: 'വാൾ ഫാൻ', hi: 'दीवार वाला पंखा' }],
    ['exhaust-fan-install', 17900, 30, { en: 'Exhaust fan', ta: 'எக்ஸாஸ்ட் ஃபேன்', te: 'ఎగ్జాస్ట్ ఫ్యాన్', kn: 'ಎಕ್ಸಾಸ್ಟ್ ಫ್ಯಾನ್', ml: 'എക്സ്ഹോസ്റ്റ് ഫാൻ', hi: 'एग्जॉस्ट फैन' }],
    ['decorative-fan-install', 44900, 75, { en: 'Decorative / chandelier fan', ta: 'அலங்கார ஃபேன்', te: 'డెకరేటివ్ ఫ్యాన్', kn: 'ಅಲಂಕಾರಿಕ ಫ್ಯಾನ್', ml: 'അലങ്കാര ഫാൻ', hi: 'सजावटी पंखा' }],
  ]);
  const fanRepair = await svc(fan.id, 'fan-repair', { en: 'Fan repair', ta: 'மின்விசிறி பழுது நீக்கம்', te: 'ఫ్యాన్ రిపేర్', kn: 'ಫ್ಯಾನ್ ರಿಪೇರಿ', ml: 'ഫാൻ റിപ്പയർ', hi: 'पंखे की मरम्मत' }, [
    ['ceiling-fan-repair', 19900, 45, { en: 'Ceiling fan repair', ta: 'சீலிங் ஃபேன் பழுது', te: 'సీలింగ్ ఫ్యాన్ రిపేర్', kn: 'ಸೀಲಿಂಗ್ ಫ್ಯಾನ್ ರಿಪೇರಿ', ml: 'സീലിംഗ് ഫാൻ റിപ്പയർ', hi: 'सीलिंग फैन की मरम्मत' }],
    ['regulator-replace', 14900, 20, { en: 'Fan regulator replacement', ta: 'ரெகுலேட்டர் மாற்றம்', te: 'రెగ్యులేటర్ మార్పు', kn: 'ರೆಗ್ಯುಲೇಟರ್ ಬದಲಾವಣೆ', ml: 'റെഗുലേറ്റർ മാറ്റൽ', hi: 'रेगुलेटर बदलना' }],
  ]);
  const switchSvc = await svc(sw.id, 'switch-replacement', { en: 'Switch replacement', ta: 'சுவிட்ச் மாற்றம்', te: 'స్విచ్ మార్పు', kn: 'ಸ್ವಿಚ್ ಬದಲಾವಣೆ', ml: 'സ്വിച്ച് മാറ്റൽ', hi: 'स्विच बदलना' }, [
    ['switch-replace', 7900, 15, { en: 'Switch (per point)', ta: 'சுவிட்ச் (ஒரு புள்ளி)', te: 'స్విచ్ (ఒక్కొక్కటి)', kn: 'ಸ್ವಿಚ್ (ಒಂದಕ್ಕೆ)', ml: 'സ്വിച്ച് (ഒന്നിന്)', hi: 'स्विच (प्रति पॉइंट)' }],
  ]);
  const tapSvc = await svc(tap.id, 'tap-repair', { en: 'Tap repair', ta: 'குழாய் பழுது', te: 'కుళాయి రిపేర్', kn: 'ನಲ್ಲಿ ರಿಪೇರಿ', ml: 'ടാപ്പ് റിപ്പയർ', hi: 'नल की मरम्मत' }, [
    ['tap-repair', 14900, 30, { en: 'Tap repair', ta: 'குழாய் பழுது', te: 'కుళాయి రిపేర్', kn: 'ನಲ್ಲಿ ರಿಪೇರಿ', ml: 'ടാപ്പ് റിപ്പയർ', hi: 'नल की मरम्मत' }],
  ]);
  const [paint] = await db.insert(s.categories).values({ code: 'painting', sort: 3 }).returning();
  await tr('category', paint.id, { en: 'Painting', ta: 'பெயிண்ட் வேலை', te: 'పెయింటింగ్', kn: 'ಪೇಂಟಿಂಗ್', ml: 'പെയിന്റിംഗ്', hi: 'पेंटिंग' });
  const [walls] = await db.insert(s.subcategories).values({ categoryId: paint.id, code: 'wall-paint', sort: 1 }).returning();
  await tr('subcategory', walls.id, { en: 'Walls', ta: 'சுவர்', te: 'గోడలు', kn: 'ಗೋಡೆ', ml: 'ചുവർ', hi: 'दीवारें' });
  const paintSvc = await svc(walls.id, 'room-painting', { en: 'Room painting', ta: 'அறைக்கு பெயிண்ட்', te: 'గదికి పెయింట్', kn: 'ಕೋಣೆಗೆ ಪೇಂಟ್', ml: 'മുറിക്ക് പെയിന്റ്', hi: 'कमरे की पेंटिंग' }, [
    ['one-room-paint', 450000, 480, { en: 'One room (two coats)', ta: 'ஒரு அறை (இரண்டு கோட்)', te: 'ఒక గది (రెండు కోట్లు)', kn: 'ಒಂದು ಕೋಣೆ (ಎರಡು ಕೋಟ್)', ml: 'ഒരു മുറി (രണ്ട് കോട്ട്)', hi: 'एक कमरा (दो कोट)' }],
  ]);
  // Everyday words people type or say, in their own script and in English letters
  await db.insert(s.translations).values(
    (
      [
        [fanInstall.id, 'fan fitting new fan puthu fan mattanum fan maatanum ஃபேன் மாட்டணும் புது ஃபேன் ஃபேன் மாட்ட கొత్త ఫ్యాన్ ఫ్యాన్ బిగించాలి नया पंखा'],
        [fanRepair.id, 'fan odala fan suthala fan not working fan sound ஃபேன் ஓடல ஃபேன் ஓடலை ஃபேன் சுத்தல ஃபேன் சத்தம் ஃபேன் வேலை செய்யல ఫ్యాన్ తిరగట్లేదు पंखा नहीं चल रहा'],
        [switchSvc.id, 'switch board plug point switch velai seiyala சுவிட்ச் வேலை செய்யல ஸ்விட்ச் பிளக் స్విచ్ పని చేయట్లేదు स्विच खराब'],
        [tapSvc.id, 'pipe leak water leak thanni ozhuguthu தண்ணி ஒழுகுது குழாய் ஒழுகுது பைப் லீக் పైప్ లీక్ నీళ్లు కారుతున్నాయి नल टपक रहा पानी टपक'],
      ] as const
    ).map(([entityId, text]) => ({ entity: 'service', entityId, field: 'keywords', lang: 'xx', text })),
  );
  return { elec: elec.id, plumb: plumb.id, fan: fan.id, fanInstall, fanRepair, switchSvc, tapSvc, paintSvc };
}
