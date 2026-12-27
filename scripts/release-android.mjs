// Run after staging a verified APK in a GitHub draft. With no --draft,
// recheck an already published version without accessing credentials.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { apk, candidatePath, fileHash, releaseDigest, rotateFiles } from './release-files.mjs';

const { values: { draft, mirror } } = parseArgs({
  options: { draft: { type: 'string' }, mirror: { type: 'string' } },
});
const root = realpathSync(join(import.meta.dirname, '..'));
const roots = [root];
if (mirror) roots.push(realpathSync(mirror));
assert.equal(new Set(roots).size, roots.length, 'Duplicate checkout');
const repo = 'Jon8652/Signal.ai';
const api = 'https://api.github.com/repos/' + repo;
const link = 'https://github.com/' + repo + '/releases/latest/download/' + apk;
const tag = 'v' + JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')).expo.version;
assert.match(tag, /^v\d+\.\d+\.\d+$/);
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
for (const path of roots) {
  assert.equal(realpathSync(git(path, 'rev-parse', '--show-toplevel')), path);
  assert.equal(git(path, 'remote', 'get-url', 'origin'), 'https://github.com/' + repo + '.git');
  assert.equal(git(path, 'ls-files', '--', 'artifacts', '.android-build'), '', 'Tracked output files');
}

async function github(path, options) {
  const response = await fetch(api + path, { redirect: 'error', signal: AbortSignal.timeout(60000), ...options });
  assert(response.ok, 'GitHub ' + path + ' returned ' + response.status);
  return response.json();
}

const stage = candidatePath(root);
const candidate = stage && fileHash(stage);
const hash = candidate ?? fileHash(join(root, 'artifacts', apk));
assert(hash, 'No signed APK found');
const head = git(root, 'rev-parse', 'HEAD');
if (draft !== undefined) {
  assert.match(draft, /^[1-9]\d*$/, 'Supply the numeric GitHub draft release ID');
  assert(candidate, 'Build with -OutputDirectory .android-build/candidate first');
  const auth = spawnSync('git', ['credential', 'fill'], {
    cwd: root, encoding: 'utf8', input: 'protocol=https\nhost=github.com\npath=' + repo + '.git\n\n',
  });
  const token = auth.stdout?.match(/^password=(.+)$/m)?.[1];
  assert(auth.status === 0 && token, 'GitHub sign-in required');
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const path = '/releases/' + draft;
  const release = await github(path, { headers });
  assert.equal(release.tag_name, tag);
  assert.equal(release.target_commitish, head);
  assert(!release.prerelease && release.body?.toLowerCase().includes(hash));
  assert.equal(releaseDigest(release), hash, 'Draft APK differs from signed build');
  if (release.draft) {
    const old = await github('/releases/latest');
    assert.notEqual(old.tag_name, tag, 'Version already published');
    assert.equal(fileHash(join(root, 'artifacts', apk)), releaseDigest(old), 'Keep previous stable APK for rollback');
    await github(path, { method: 'PATCH', headers, body: JSON.stringify({ draft: false, make_latest: 'true' }) });
    console.log('Published', tag);
  }
}

// Always verify through public endpoints, including on retry. A stale CDN or
// a failed request leaves the candidate and the old APKs in place.
const latest = await github('/releases/latest');
assert.equal(latest.tag_name, tag);
assert.equal(releaseDigest(latest), hash);
if (draft !== undefined) assert.equal((await github('/commits/' + tag)).sha, head);
const readme = await github('/readme?ref=main');
assert(Buffer.from(readme.content, 'base64').toString().includes(link), 'Missing public download link');
const download = await fetch(link, { signal: AbortSignal.timeout(180000) });
assert(download.ok, 'Download failed');
const sha = createHash('sha256');
for await (const chunk of download.body) sha.update(chunk);
assert.equal(sha.digest('hex'), hash, 'Public APK differs from local build');
console.log('Verified', link, hash);
const releases = await github('/releases?per_page=100');
console.log('Local cleanup', rotateFiles(roots, tag, releases, hash));
