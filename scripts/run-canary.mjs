// Portable Windows/POSIX runner. Target URL and live-canary opt-in must still
// be supplied by the operator; never infer a production target here.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const result = spawnSync(process.execPath, [require.resolve('@playwright/test/cli'), 'test', '--project=canary'], {
  stdio: 'inherit', env: { ...process.env, E2E_SKIP_WEBSERVER: '1' },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
