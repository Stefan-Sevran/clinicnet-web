import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, lstatSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const [revision, folder, mode] = process.argv.slice(2);
if (!/^[a-f0-9]{40}$/.test(revision || '') || !folder || (mode && mode !== '--check')) {
  throw Error('Pass the staging Git revision, your current preview bundle folder, and optionally --check.');
}
const source = resolve(folder);
const oldVersion = '/assets/clinic.js?v=messenger-self-service-0fc904924d79';
const page = 'clinic/index.html';
const asset = 'assets/clinic.js';
const html = readFileSync(join(source, page), 'utf8');
const worker = readFileSync(join(source, '_worker.js'), 'utf8');
const stagingHost = 'eden-webhook-staging.onrender.com';
const sha = data => createHash('sha256').update(data).digest('hex');
const original = '003907c1b802bebfb022b278f79c9dd391eb272bf30a71eb88b16a851b0fbc79';
const download = url => execFileSync('curl', ['-fsSL', '--max-time', '45', url]);
const livePreview = 'https://codex-ask-eden-preview.clinicnet-web.pages.dev';
if (!worker.includes('env.ASSETS.fetch') || ![worker, html].some(file => file.includes(stagingHost)) ||
    !html.includes(oldVersion) || sha(readFileSync(join(source, asset))) !== original ||
    sha(download(livePreview + oldVersion)) !== original) {
  throw Error('Use the current Messenger self-service preview bundle with its staging Worker and clinic asset.');
}

const downloadFromRevision = path =>
  download('https://raw.githubusercontent.com/Stefan-Sevran/clinicnet-web/' + revision + '/' + path);
const sourcePage = downloadFromRevision(page).toString('utf8');
const guideStart = '      <section id="clinic-messenger-guide"';
const guideEnd = '        <p id="clinic-messenger-guide-status"';
function guideBounds(markup) {
  const start = markup.indexOf(guideStart);
  const end = markup.indexOf(guideEnd, start);
  if (start < 0 || end < 0) throw Error('The Messenger guide is missing.');
  return [start, end];
}
const [sourceStart, sourceEnd] = guideBounds(sourcePage);
const [liveStart, liveEnd] = guideBounds(html);
const guide = sourcePage.slice(sourceStart, sourceEnd);
if (!guide.includes('id="clinic-messenger-launch-step"')) {
  throw Error('The supplied revision is missing the guided Messenger setup.');
}
const result = (html.slice(0, liveStart) + guide + html.slice(liveEnd))
  .replace(oldVersion, '/assets/clinic.js?v=messenger-guided-steps-' + revision.slice(0, 12));

const stage = mkdtempSync(join(tmpdir(), 'eden-messenger-preview.'));
cpSync(source, stage, {
  recursive: true,
  filter(path) {
    const name = basename(path);
    return path === source || (!name.startsWith('.') && !['backups', 'node_modules'].includes(name) &&
      !/\.(?:zip|bak|log|pem|key)$/i.test(name) && !lstatSync(path).isSymbolicLink());
  }
});
const script = downloadFromRevision(asset);
if (!script.includes("'/clinic/messenger/choose-page'") || !script.includes("'/clinic/messenger/activate'")) {
  throw Error('The supplied revision does not contain self-service Messenger setup.');
}
writeFileSync(join(stage, asset), script);
writeFileSync(join(stage, page), result);
execFileSync(process.execPath, ['--check', join(stage, asset)]);
console.log('Validated guided Messenger staging bundle at ' + stage);
if (mode !== '--check') {
  execFileSync('npx', ['wrangler', 'pages', 'deploy', '.', '--project-name', 'clinicnet-web',
    '--branch', 'codex/ask-eden-preview', '--commit-hash', revision], { cwd:stage, stdio:'inherit' });
}
