/** Prints every SMS text for the DLT portal and MSG91, and an empty SMS_TEMPLATES_FILE to fill in. */
import { writeFileSync } from 'fs';
import { env } from '../apps/api/src/config';
import { MESSAGES } from '../apps/api/src/core/messages';

const skip = ['job.offer', 'test'];
const names: Record<string, string> = { en: 'English', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', ml: 'Malayalam', hi: 'Hindi' };
const ids: Record<string, Record<string, string>> = {};
const out = [
  '# SMS texts for DLT',
  '',
  'Register each text word for word. `{#var#}` is what the DLT portal asks for; in MSG91 use the name in the second line. Start with English only: people whose language has no template get the English one.',
  '',
];
for (const [key, langs] of Object.entries(MESSAGES)) {
  if (skip.includes(key)) continue;
  ids[key] = { en: '' };
  out.push(`## ${key}`, '');
  for (const [lang, text] of Object.entries(langs)) {
    const full = `${text} - ${env.brandName}`;
    out.push(`**${names[lang]}** (${lang})`, '', `- DLT: ${full.replace(/\{\w+\}/g, '{#var#}')}`, `- MSG91: ${full.replace(/\{(\w+)\}/g, (_, v) => (v === 'otp' ? '##OTP##' : `##${v}##`))}`, '');
  }
}
writeFileSync('docs/sms-templates.md', out.join('\n'));
writeFileSync('docs/sms-templates.example.json', JSON.stringify(ids, null, 2) + '\n');
console.log('docs/sms-templates.md and docs/sms-templates.example.json written');
