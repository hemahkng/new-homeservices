import type { CapacitorConfig } from '@capacitor/cli';

/** One app for head office, branch admin, finance and customer executive: the login decides what each one sees. */
const config: CapacitorConfig = {
  appId: 'in.homeservices.office', // change to your own id before the first store upload
  appName: 'Home Services Office',
  webDir: '../../dist/staff/browser',
};
export default config;
