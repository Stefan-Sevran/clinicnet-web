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
const oldVersion = '/assets/clinic.js?v=booking-settings-6c887e820cb9';
const page = 'clinic/index.html';
const asset = 'assets/clinic.js';
const html = readFileSync(join(source, page), 'utf8');
const worker = readFileSync(join(source, '_worker.js'), 'utf8');
const stagingHost = 'eden-webhook-staging.onrender.com';
const sha = data => createHash('sha256').update(data).digest('hex');
const original = '2cf9fcfc82517ba35d60bedab659b830ec2435566dedc08dbe9b3b3b91e21c33';
const download = url => execFileSync('curl', ['-fsSL', '--max-time', '45', url]);
const livePreview = 'https://codex-ask-eden-preview.clinicnet-web.pages.dev';
if (!worker.includes('env.ASSETS.fetch') || ![worker, html].some(file => file.includes(stagingHost)) ||
    !html.includes(oldVersion) || sha(readFileSync(join(source, asset))) !== original ||
    sha(download(livePreview + oldVersion)) !== original) {
  throw Error('Use the current booking settings preview bundle with its staging Worker and clinic asset.');
}

const edits = [
  [oldVersion, '/assets/clinic.js?v=messenger-self-service-' + revision.slice(0, 12)],
  ['<p id="clinic-messenger-connect-help"></p>',
    '<p id="clinic-messenger-connect-help"></p>\n            <form id="clinic-messenger-page-choice" class="clinic-form" hidden></form>'],
  ['<button id="clinic-messenger-cancel-facts" type="button" class="clinic-secondary" hidden>Cancel</button>\n              </div>\n            </form>',
    '$&\n            <button id="clinic-messenger-activate" type="button" hidden>Turn on patient replies</button>']
];
let result = html;
for (const [before, after] of edits) {
  if (result.split(before).length !== 2) throw Error('The preview is missing a unique Messenger setup control.');
  result = result.replace(before, after);
}

const stage = mkdtempSync(join(tmpdir(), 'eden-messenger-preview.'));
cpSync(source, stage, {
  recursive: true,
  filter(path) {
    const name = basename(path);
    return path === source || (!name.startsWith('.') && !['backups', 'node_modules'].includes(name) &&
      !/\.(?:zip|bak|log|pem|key)$/i.test(name) && !lstatSync(path).isSymbolicLink());
  }
});
const script = download('https://raw.githubusercontent.com/Stefan-Sevran/clinicnet-web/' + revision + '/' + asset);
if (!script.includes("'/clinic/messenger/choose-page'") || !script.includes("'/clinic/messenger/activate'")) {
  throw Error('The supplied revision does not contain self-service Messenger setup.');
}
writeFileSync(join(stage, asset), script);
writeFileSync(join(stage, page), result);
execFileSync(process.execPath, ['--check', join(stage, asset)]);
console.log('Validated Messenger staging bundle at ' + stage);
if (mode !== '--check') {
  execFileSync('npx', ['wrangler', 'pages', 'deploy', '.', '--project-name', 'clinicnet-web',
    '--branch', 'codex/ask-eden-preview', '--commit-hash', revision], { cwd:stage, stdio:'inherit' });
}
