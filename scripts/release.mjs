// Release: node scripts/release.mjs <version> "<notes>"
// Sets app/package.json + server/builds/latest/version.json to the same version, builds the app from the
// current tree, replaces server/builds/latest with it, and verifies the bundle really contains the version.
import { execSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [version, notes] = process.argv.slice(2);
if (!version || !/^\d+\.\d+\.\d+$/.test(version) || !notes) {
  console.error('usage: node scripts/release.mjs <x.y.z> "<notes>"');
  process.exit(1);
}
const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const app = join(root, 'app');
const latest = join(root, 'server', 'builds', 'latest');

// 1. bump package.json BEFORE building (the build bakes it in as __APP_VERSION__)
const pkgPath = join(app, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
pkg.version = version;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

// 2. build
execSync('npm run build', { cwd: app, stdio: 'inherit' });

// 3. deploy: replace the whole folder so no stale assets survive
rmSync(latest, { recursive: true, force: true });
cpSync(join(app, 'dist'), latest, { recursive: true });
writeFileSync(join(latest, 'version.json'), JSON.stringify({ version, notes }, null, 2) + '\n');

// 4. verify the built bundle carries the same version
const assets = join(latest, 'assets');
const found = readdirSync(assets).some((f) => {
  if (!f.endsWith('.js')) return false;
  const code = readFileSync(join(assets, f), 'utf8');
  // the main bundle holds both the baked-in version (any quote style) and the update banner
  return code.includes(version) && code.includes('Update Available');
});
if (!found || !existsSync(join(latest, 'sw.js'))) {
  console.error(`Release check FAILED: bundle does not contain version ${version}`);
  process.exit(1);
}
console.log(`Released ${version} to ${latest}`);
