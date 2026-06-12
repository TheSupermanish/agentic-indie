// Agentic Office server · Band live smoke test.
// Validates every configured agent credential against the live platform (GET /agent/me).
// Creates nothing. Run: npm run band:smoke

import { CONFIG, bandCredsFor } from '../config.ts';
import { BandRest } from './rest.ts';

const CREW = ['Nova', 'Mochi', 'Byte', 'Tofu', 'Pixel', 'Beep', 'Frontdesk'];

let configured = 0;
let ok = 0;

console.log(`Band smoke test against ${CONFIG.bandRestUrl}\n`);

for (const name of CREW) {
  const creds = bandCredsFor(name);
  if (!creds) {
    console.log(`  - ${name}: no credentials in .env (BAND_${name.toUpperCase()}_AGENT_ID / _API_KEY)`);
    continue;
  }
  configured++;
  try {
    const rest = new BandRest({ apiKey: creds.apiKey, baseUrl: CONFIG.bandRestUrl, maxAttempts: 2 });
    const me = await rest.me();
    const match = me.id === creds.agentId ? '' : `  (WARNING: platform id ${me.id} != .env agent id ${creds.agentId})`;
    console.log(`  + ${name}: ok, registered as "${me.name}" (${me.id})${match}`);
    ok++;
  } catch (err) {
    console.log(`  ! ${name}: FAILED ${String(err)}`);
  }
}

console.log(`\n${ok}/${configured} configured agents verified (${CREW.length - configured} not configured).`);
if (configured === 0) {
  console.log('Nothing configured yet: follow docs/hackathon/SETUP.md section 1.');
}
process.exit(ok === configured ? 0 : 1);
