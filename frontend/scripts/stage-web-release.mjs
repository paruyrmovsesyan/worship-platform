import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const [buildArgument, outputArgument, archiveArgument] = process.argv.slice(2);
if (!buildArgument || !outputArgument) {
  throw new Error('Usage: node stage-web-release.mjs <vite-output> <release-output> [archive.zip]');
}
const build = resolve(buildArgument);
const output = resolve(outputArgument);
await mkdir(output, { recursive: true });
if ((await readdir(output)).length) throw new Error('Release output must be empty');

const html = await readFile(resolve(build, 'index.html'), 'utf8');
const assets = [...html.matchAll(/(?:src|href)="\/(assets\/[^"?]+\.(?:m?js|css))(?:\?[^"]*)?"/g)]
  .map((match) => match[1]);
if (!assets.some((asset) => /^assets\/index-.*\.js$/.test(asset))) {
  throw new Error('The built index.html has no Vite entry');
}
await Promise.all(assets.map(async (asset) => {
  if (!(await stat(resolve(build, asset))).isFile()) throw new Error(`Missing startup asset: ${asset}`);
}));

const rootFiles = [
  'bible_api.php', 'error_reporter.js', 'live_stage_api.php', 'manifest.json',
  'offline.html', 'pwa-init.js', 'release_manager.php', 'setlists_api.php',
  'site_guard.js', 'sw.js', 'user_favorites_api.php', 'version-check.js', 'version.json',
  'icon-192-v8.png', 'icon-512-v8.png', 'apple-touch-icon-v8.png', 'favicon.png',
];
await Promise.all([
  cp(resolve(build, 'assets'), resolve(output, 'assets'), { recursive: true }),
  ...rootFiles.map((file) => cp(resolve(repo, file), resolve(output, file))),
]);
const rollback = 'frontend/scripts/rollback-web-release.php';
await mkdir(resolve(output, 'frontend/scripts'), { recursive: true });
await cp(resolve(repo, rollback), resolve(output, rollback));
await cp(resolve(build, 'index.html'), resolve(output, 'index.html'));

if (archiveArgument) {
  const archive = resolve(archiveArgument);
  const entries = (await readdir(output)).filter((entry) => !['assets', 'index.html', 'version.json'].includes(entry));
  execFileSync('zip', ['-qr', archive, 'assets', ...entries, 'index.html', 'version.json'], { cwd: output });
}
