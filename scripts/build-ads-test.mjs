// Builds a test copy of the site with ads turned on, into dist-ads/.
// The ids are fake; tests replace Google's ad script with a stub, so nothing real loads.
import { spawnSync } from 'node:child_process';

const result = spawnSync('npm', ['run', 'build'], {
  stdio: 'inherit',
  shell: true,
  env: {
    ...process.env,
    ASTRO_OUT_DIR: 'dist-ads',
    PUBLIC_ADSENSE_CLIENT: 'ca-pub-0000000000000000',
    PUBLIC_ADSENSE_SLOT_REPORT: '1111111111',
    PUBLIC_ADSENSE_SLOT_CONTENT: '2222222222',
  },
});
process.exit(result.status ?? 1);
