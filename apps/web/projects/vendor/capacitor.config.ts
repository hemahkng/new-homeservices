import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'in.homeservices.vendor', // change to your own id before the first store upload
  appName: 'Home Services Partner',
  webDir: '../../dist/vendor/browser',
  // Without this Android stops telling the page about new positions after 5 minutes in the background
  android: { useLegacyBridge: true },
};
export default config;
