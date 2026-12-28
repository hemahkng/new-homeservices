/**
 * Prepares the phone app: builds the pages, writes the API address into them and hands them to Android or iPhone.
 *   npm run native -- customer android https://api.example.in
 *   npm run native -- customer android http://localhost:3000     (a phone on the USB cable, API on this computer: npm run phone)
 * Needs Node 24 (the Capacitor tool asks for it). Then: cd projects/customer && npx cap open android
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [app, platform, api] = process.argv.slice(2);
if (!['customer', 'vendor', 'staff'].includes(app) || !['android', 'ios'].includes(platform) || !(/^https:\/\/[^/\s"&|<>^%]+$/.test(api ?? '') || api === 'http://localhost:3000')) {
  console.error('Use: npm run native -- <customer|vendor|staff> <android|ios> https://api.example.in');
  process.exit(1);
}
const run = (cwd, ...args) => execFileSync('npx', args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
run('.', 'ng', 'build', app);
const page = `dist/${app}/browser/index.html`;
const html = readFileSync(page, 'utf8').replace(/<meta name="api-base"[^>]*>/, `<meta name="api-base" content="${api}">`);
if (!html.includes(`content="${api}"`)) throw new Error('api-base not found in index.html');
writeFileSync(page, html);
const dir = `projects/${app}`;
if (existsSync(`${dir}/${platform}`)) run(dir, 'cap', 'sync', platform);
else run(dir, 'cap', 'add', platform, ...(platform === 'ios' ? ['--packagemanager', 'SPM'] : []));

if (platform === 'android') {
  // What the plugins need; asked from the person only at the moment of use
  const main = `${dir}/android/app/src/main/AndroidManifest.xml`;
  let xml = readFileSync(main, 'utf8');
  for (const p of app === 'staff' ? [] : ['POST_NOTIFICATIONS', 'ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'RECORD_AUDIO'])
    if (!xml.includes(`permission.${p}"`)) xml = xml.replace('</manifest>', `    <uses-permission android:name="android.permission.${p}" />\n</manifest>`);
  writeFileSync(main, xml);
  // Only the test build may talk to this computer without https; the store build never
  const debug = `${dir}/android/app/src/debug`;
  mkdirSync(debug, { recursive: true });
  writeFileSync(`${debug}/AndroidManifest.xml`, '<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <application android:usesCleartextTraffic="true" />\n</manifest>\n');
}

if (platform === 'ios') {
  // The sentences iPhone shows when it asks. Without them the app is closed the moment it uses the camera
  const why = app === 'staff' ? {} : {
    NSCameraUsageDescription: app === 'vendor' ? 'To photograph your papers and your work.' : 'To show us what is broken.',
    NSPhotoLibraryUsageDescription: 'To choose a photo you already have.',
    NSMicrophoneUsageDescription: 'To speak instead of typing.',
    NSSpeechRecognitionUsageDescription: 'To turn what you say into text.',
    NSLocationWhenInUseUsageDescription: app === 'vendor' ? 'To show the customer that you are coming and to confirm your arrival.' : 'To find the workers near you.',
    ...(app === 'vendor' && { NSLocationAlwaysAndWhenInUseUsageDescription: 'While you travel to a customer they see where you are, also when the screen is off.' }),
  };
  const plist = `${dir}/ios/App/App/Info.plist`;
  let xml = readFileSync(plist, 'utf8');
  const add = (key, value) => {
    if (!xml.includes(`<key>${key}</key>`)) xml = xml.replace(/<\/dict>\s*<\/plist>\s*$/, `\t<key>${key}</key>\n\t${value}\n</dict>\n</plist>\n`);
  };
  for (const [k, v] of Object.entries(why)) add(k, `<string>${v}</string>`);
  if (app === 'vendor') add('UIBackgroundModes', '<array>\n\t\t<string>location</string>\n\t</array>');
  // A Mac's own localhost is reachable without https while trying things out
  add('NSAppTransportSecurity', '<dict>\n\t\t<key>NSAllowsLocalNetworking</key>\n\t\t<true/>\n\t</dict>');
  writeFileSync(plist, xml);

  if (app !== 'staff') {
    const file = `${dir}/ios/App/App/AppDelegate.swift`;
    let swift = readFileSync(file, 'utf8');
    if (!swift.includes('capacitorDidRegisterForRemoteNotifications')) {
      const at = swift.lastIndexOf('}');
      swift = `${swift.slice(0, at)}
    // Push messages: hands Apple's answer to the Firebase plugin
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
}
`;
      writeFileSync(file, swift);
    }
  }
}
