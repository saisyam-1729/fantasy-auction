/** Save screenshots of the main screens (phone and desktop) into test-results/shots. */
const { spawnSync } = require('child_process')
const r = spawnSync('npx', ['playwright', 'test', 'e2e/screens.spec.ts', 'e2e/auction.spec.ts'], { stdio: 'inherit', shell: true, env: { ...process.env, SHOTS: '1' } })
process.exit(r.status ?? 1)
