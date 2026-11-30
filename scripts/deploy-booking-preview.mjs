import { execFileSync } from 'node:child_process';
import { cpSync, lstatSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, basename } from 'node:path';

const [revision, folder, mode] = process.argv.slice(2);
if (!/^[a-f0-9]{40}$/.test(revision ?? '') || !folder || (mode !== undefined && mode !== '--check')) {
  throw Error('Pass the tested Git revision, the existing preview bundle folder, and optionally --check.');
}
const source = resolve(folder);
const pages = [
  { file: 'clinic/index.html', references: ['clinic.js', 'clinic.css'], marker: 'id="clinic-channels"' },
  { file: 'pearlsmile-cebu/index.html', references: ['pearlsmile-pilot.js'], marker: 'id="pearlsmile-reception-chat-2026"' }
];
const read = file => readFileSync(join(source, file), 'utf8');
const worker = read('_worker.js');
const stagingHost = 'eden-webhook-staging.onrender.com';
if (!worker.includes('env.ASSETS.fetch')
    || ![worker, read('clinic/index.html')].some(content => content.includes(stagingHost))) {
  throw Error('Use the existing staging preview bundle with its Cloudflare Worker and Render staging route.');
}
const assets = [...new Set(pages.flatMap(page => page.references))];
for (const asset of assets) {
  if (!lstatSync(join(source, 'assets', asset)).isFile()) throw Error('Missing preview asset ' + asset);
}
const pageUpdates = pages.map(({ file, references, marker }) => {
  let html = read(file);
  if (!html.includes(marker)) throw Error('The preview bundle is missing the expected markup in ' + file);
  for (const asset of references) {
    const reference = new RegExp('(/assets/' + asset.replaceAll('.', '\\.') + ')(?:\\?[^"\\s]*)?(?=")', 'g');
    if ((html.match(reference) ?? []).length !== 1) throw Error('Expected one reference to ' + asset + ' in ' + file);
    html = html.replace(reference, '$1?v=booking-settings-' + revision.slice(0, 12));
  }
  return { file, html };
});
const stage = mkdtempSync(join(tmpdir(), 'eden-booking-preview.'));
cpSync(source, stage, {
  recursive: true,
  filter(path) {
    const name = basename(path);
    return !name.startsWith('.') && name !== 'node_modules'
      && !lstatSync(path).isSymbolicLink();
  }
});
for (const asset of assets) {
  const target = join(stage, 'assets', asset);
  const remote = 'https://raw.githubusercontent.com/Stefan-Sevran/clinicnet-web/' + revision + '/assets/' + asset;
  execFileSync('curl', ['-fsSL', '--max-time', '45', remote, '-o', target]);
  if (asset.endsWith('.js')) execFileSync(process.execPath, ['--check', target]);
}
for (const { file, html } of pageUpdates) writeFileSync(join(stage, file), html);
console.log('Validated preview bundle at ' + stage);

if (mode !== '--check') {
  execFileSync('npx', ['wrangler', 'pages', 'deploy', '.', '--project-name', 'clinicnet-web',
    '--branch', 'codex/ask-eden-preview', '--commit-hash', revision], { cwd: stage, stdio: 'inherit' });
}
