import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const [revision, folder, ...flags] = process.argv.slice(2);
const check = flags.includes('--check');
const fromBackup = flags.includes('--from-backup');
if (!/^[a-f0-9]{40}$/.test(revision || '') || !folder || flags.some(flag => !['--check', '--from-backup'].includes(flag))) {
  throw Error('Pass a staging Git revision and a preview folder (or auto). Use --from-backup for the saved site folder.');
}

const page = 'clinic/index.html';
const asset = 'assets/clinic.js';
const stagingHost = 'eden-webhook-staging.onrender.com';
const sha = data => createHash('sha256').update(data).digest('hex');
const knownBundles = new Map([
  ['messenger-setup-polish-36724a2d1ea4', 'a73a427f62cd4849856c407612c1a9bfd673894727f2c0be09b81dd803e23d9c'],
  ['messenger-setup-polish-efea5512f6e7', '5da7ea6fe6718ebc1b9014dfa49fdb65f9717aaf0de5ac98005ced0ad008870d'],
  ['messenger-setup-polish-1cbaf5a55196', 'ec50b0e252ebdc48ac390f8c49ed67241d069d6fd6ab5d8cc8693c813e21f33f'],
  ['messenger-setup-polish-28149136f257', 'a12af3f6cc5f5d9c2accf2ab83b70a850b8cf115c092e68a6ec07da266e4097a'],
  ['messenger-setup-polish-5478fc4fbf43', '432118ace95411a15978ed83e3c1a85ad627fe14ee01afd4b2f1eeb88e6aa52c'],
  ['messenger-setup-polish-87a236edf7d6', '3eb5f44508dcd48c8f7612287f471e793d709fe032846777eac49718b40f3a1d'],
  ['messenger-guided-steps-3146f3a3cb3d', 'd66261be7605a73de12b0a2c3458c7acbaaa43a5f994165527b3530218e5dc65'],
  ['messenger-self-service-0fc904924d79', '003907c1b802bebfb022b278f79c9dd391eb272bf30a71eb88b16a851b0fbc79'],
  ['booking-settings-6c887e820cb9', '2cf9fcfc82517ba35d60bedab659b830ec2435566dedc08dbe9b3b3b91e21c33'],
  ['booking-settings-176181fb447f', '4d2bfa4b450f38ba1022424cf636cd5f3cf1a092ee36b9e25a93454a6e25eda6'],
  ['booking-settings-09cac030a046', '6ec97a9a4ab6ed9a4316a70081eae78fe361ba2ae95c4e7ab9d2d26e14f9562f']
]);
const livePreview = 'https://codex-ask-eden-preview.clinicnet-web.pages.dev';
const persistentRoot = join(homedir(), 'eden-staging-bundles');
const versionPattern = /\/assets\/clinic\.js\?v=([^"\s]+)/g;
const download = url => execFileSync('curl', ['-fsSL', '--max-time', '45', url]);

function identifyBundle(source) {
  try {
    const html = readFileSync(join(source, page), 'utf8');
    const worker = readFileSync(join(source, '_worker.js'), 'utf8');
    const versions = [...html.matchAll(versionPattern)];
    const digest = versions.length === 1 && knownBundles.get(versions[0][1]);
    if (digest && sha(readFileSync(join(source, asset))) === digest &&
        worker.includes('env.ASSETS.fetch') && html.includes(stagingHost)) {
      return source;
    }
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error;
  }
  return null;
}

function findBundle() {
  if (folder !== 'auto') return identifyBundle(resolve(folder));
  for (const root of new Set([resolve(tmpdir()), '/tmp', persistentRoot])) {
    if (!existsSync(root)) continue;
    const candidates = readdirSync(root, { withFileTypes: true });
    for (const entry of candidates) {
      if (entry.isDirectory() && /^eden-(messenger|booking)-preview\./.test(entry.name)) {
        const candidate = identifyBundle(join(root, entry.name));
        if (candidate) return candidate;
      }
    }
  }
  return null;
}

const source = fromBackup ? resolve(folder) : findBundle();
if (!source) throw Error('No verified Messenger or booking staging bundle was found.');
if (fromBackup) {
  const worker = readFileSync(join(source, '_worker.js'));
  if (sha(worker) !== 'e4d7b857d2ca33927aca5eda663bed59bbbb293c3621c5c177bfb9d457a5dab2' ||
      !existsSync(join(source, '_headers'))) {
    throw Error('This folder does not match the archived ClinicNet site backup.');
  }
}
console.log((fromBackup ? 'Rebuilding staging from the site backup at ' : 'Using existing staging bundle at ') + source);
const liveHtml = download(livePreview + '/clinic/').toString('utf8');
const liveVersions = [...liveHtml.matchAll(versionPattern)];
const liveDigest = liveVersions.length === 1 && knownBundles.get(liveVersions[0][1]);
if (!liveDigest || sha(download(livePreview + liveVersions[0][0])) !== liveDigest) {
  throw Error('The live staging preview has changed. Check the current deployment before replacing it.');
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
const [liveStart, liveEnd] = guideBounds(liveHtml);
const guide = sourcePage.slice(sourceStart, sourceEnd);
if (!guide.includes('id="clinic-messenger-launch-step"')) {
  throw Error('The supplied revision is missing the guided Messenger setup.');
}
const result = (liveHtml.slice(0, liveStart) + guide + liveHtml.slice(liveEnd))
  .replace(liveVersions[0][0], '/assets/clinic.js?v=messenger-setup-polish-' + revision.slice(0, 12))
  .replace(/\/assets\/clinic\.css(?:\?[^"\s]+)?/, '/assets/clinic.css?v=messenger-setup-polish-' + revision.slice(0, 12));

const outputRoot = check ? tmpdir() : persistentRoot;
mkdirSync(outputRoot, { recursive: true });
const stage = mkdtempSync(join(outputRoot, 'eden-messenger-preview.'));
cpSync(source, stage, {
  recursive: true,
  filter(path) {
    const name = basename(path);
    return path === source || (!name.startsWith('.') && !['backups', 'node_modules', 'eden-staging-bundles'].includes(name) &&
      !/\.(?:zip|bak|log|pem|key)$|\.before-/i.test(name) && !lstatSync(path).isSymbolicLink());
  }
});
const previewFiles = new Map([
  ['/assets/clinic.css', 'assets/clinic.css'],
  ['/pearlsmile-cebu/', 'pearlsmile-cebu/index.html'],
  ['/assets/pearlsmile-pilot.js', 'assets/pearlsmile-pilot.js']
]);

async function restorePublicFiles() {
  const run = promisify(execFile);
  async function fetchFile(urlPath) {
    const { stdout } = await run('curl', ['-fsSL', '--max-time', '30', livePreview + urlPath], {
      encoding: 'buffer', maxBuffer: 16 * 1024 * 1024
    });
    if (!stdout.length) throw Error('Empty staging response for ' + urlPath);
    return stdout;
  }
  async function restoreBatch(files) {
    const entries = [...files];
    const restored = [];
    for (let index = 0; index < entries.length; index += 12) {
      const batch = await Promise.all(entries.slice(index, index + 12).map(async ([url, path]) => {
        const data = await fetchFile(url);
        if (path.endsWith('.html') && !/^\s*<!doctype html/i.test(data.toString())) {
          throw Error('Expected staging HTML at ' + url);
        }
        const target = join(stage, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, data);
        return data;
      }));
      restored.push(...batch);
    }
    return restored;
  }

  const pages = new Map();
  for (const path of readdirSync(stage, { recursive: true })) {
    if (/(?:^|\/)index\.html$/.test(path) && !['clinic/index.html', 'demo/index.html'].includes(path)) {
      pages.set('/' + path.slice(0, -'index.html'.length), path);
    }
  }
  const sitemap = await fetchFile('/sitemap.xml');
  writeFileSync(join(stage, 'sitemap.xml'), sitemap);
  for (const [, path] of sitemap.toString().matchAll(/<loc>https:\/\/clinicnet\.live(\/(?:[a-z0-9-]+\/)*)<\/loc>/g)) {
    if (!['/clinic/', '/demo/'].includes(path)) pages.set(path, path.slice(1) + 'index.html');
  }
  const documents = await restoreBatch(pages);
  const files = new Map([...previewFiles].filter(([, path]) => !path.endsWith('.html')));
  for (const html of [result, ...documents.map(document => document.toString())]) {
    for (const [, path, query = ''] of html.matchAll(/(?:src|href)=["'](\/assets\/[a-zA-Z0-9_/.-]+)(\?[^"'\s]*)?["']/g)) {
      if ([('/' + asset), '/assets/clinic.css'].includes(path) || path.split('/').some(part => part === '..')) continue;
      files.set(path + query, path.slice(1));
    }
  }
  // The public templates use versioned query strings for cache busting; each local asset has one path.
  const uniqueAssets = new Map();
  for (const [url, target] of files) uniqueAssets.set(target, url);
  await restoreBatch([...uniqueAssets].map(([target, url]) => [url, target]));
  console.log('Restored ' + pages.size + ' staging pages and ' + uniqueAssets.size + ' referenced assets.');
}

if (fromBackup) {
  await restorePublicFiles();
} else {
  for (const [url, path] of previewFiles) writeFileSync(join(stage, path), download(livePreview + url));
}
// The receptionist Worker is part of the archived Pages bundle.
const receptionistPath = join(stage, 'assistant-core.js');
let receptionist = readFileSync(receptionistPath, 'utf8');
const exactTimeMarker = 'Eden exact appointment preference';
if (!receptionist.includes(exactTimeMarker)) {
  const preferredTimeInput = '<label>Preferred day and time<input name="preferredTime" required maxlength="100"></label>';
  const requestPreference = "x.preferredTime=x.preferredTime??'';";
  if (receptionist.split(preferredTimeInput).length !== 2 || receptionist.split(requestPreference).length !== 2) {
    throw Error('Expected the Workspace receptionist request form before applying the booking update.');
  }
  receptionist = receptionist
    .replace(preferredTimeInput,
      '<label>Preferred date and time (clinic local time)<input name="preferredTime" type="datetime-local" required></label>')
    .replace(requestPreference, requestPreference + String.raw`
/* Eden exact appointment preference */
if(x.requestType==='booking'){
  const value=x.preferredTime;
  const instant=typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
    ? new Date(value+'Z') : null;
  if(!instant||!Number.isFinite(instant.getTime())||instant.toISOString().slice(0,16)!==value)
    return json({error:'Choose one date and time in the clinic’s local time.'},400);
}`);
  const recap = "return label.format(date) + ' at ' + (hour % 12 || 12) + ':' + String(minute).padStart(2,'0') + (hour < 12 ? ' AM' : ' PM');";
  receptionist = receptionist.replace(/const receptionistClient\s*=\s*("(?:\\.|[^"\\])*");/, (_, encoded) => {
    const client = JSON.parse(encoded);
    if (client.split(recap).length !== 2) throw Error('Expected the receptionist appointment recap.');
    const updated = client.replace(recap,
      "return date.toISOString().slice(0,10) + 'T' + String(hour).padStart(2,'0') + ':' + String(minute).padStart(2,'0');");
    execFileSync(process.execPath, ['--check'], {input:updated, stdio:['pipe','inherit','inherit']});
    return 'const receptionistClient = ' + JSON.stringify(updated) + ';';
  });
  execFileSync(process.execPath, ['--input-type=module', '--check'], {
    input: receptionist, stdio: ['pipe', 'inherit', 'inherit']
  });
  writeFileSync(receptionistPath, receptionist);
}
execFileSync(process.execPath, ['--check', join(stage, 'assets/pearlsmile-pilot.js')]);
const script = downloadFromRevision(asset);
if (!script.includes("'/clinic/messenger/choose-page'") || !script.includes("'/clinic/messenger/activate'")) {
  throw Error('The supplied revision does not contain self-service Messenger setup.');
}
writeFileSync(join(stage, 'assets/clinic.css'), downloadFromRevision('assets/clinic.css'));
writeFileSync(join(stage, asset), script);
writeFileSync(join(stage, page), result);
execFileSync(process.execPath, ['--check', join(stage, asset)]);
console.log('Validated guided Messenger staging bundle at ' + stage);
if (!check) {
  execFileSync('npx', ['wrangler', 'pages', 'deploy', '.', '--project-name', 'clinicnet-web',
    '--branch', 'codex/ask-eden-preview', '--commit-hash', revision], { cwd:stage, stdio:'inherit' });
}
