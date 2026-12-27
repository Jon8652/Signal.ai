import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { apk, rotateFiles } from '../scripts/release-files.mjs';

const digest = data => createHash('sha256').update(data).digest('hex');
const release = (tag, date, data) => ({
  tag_name: tag, published_at: date,
  assets: [{ name: apk, state: 'uploaded', digest: 'sha256:' + digest(data) }],
});
const latest = release('v1.1.0', '2026-12-26', 'new');
const prior = release('v1.0.30', '2026-12-25', 'prior');
const older = release('v1.0.28', '2026-12-20', 'old');
const releases = [prior, older, { ...release('v1.1.1', '2026-12-27', 'test'), draft: true },
  latest, { ...release('v1.0.31', '2026-12-26', 'beta'), prerelease: true }];

function put(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}
function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'signal-release-'));
  t.after(() => rmSync(base, { force: true, recursive: true }));
  const roots = ['main', 'mirror'].map(name => join(base, name));
  const files = roots.map(root => ({
    current: put(join(root, 'artifacts', apk), 'prior'),
    old: put(join(root, 'artifacts', 'Signal.ai-1.0.28.apk'), 'old'),
    backup: join(root, 'artifacts', 'Signal.ai-1.0.30.apk'),
  }));
  const candidate = put(join(roots[0], '.android-build/candidate', apk), 'new');
  const tests = join(roots[0], '.android-build/release-tests/v1.1.0');
  const rotate = (hash = digest('new')) => rotateFiles(roots, latest.tag_name, releases, hash);
  return { base, files, tests, candidate, rotate };
}

test('publishing a minor release rotates both copies, ignores drafts and safely retries', t => {
  const { files, candidate, rotate, tests } = fixture(t);
  const log = put(join(tests, 'device', 'test.log'), 'hello');
  const result = rotate();
  assert.deepEqual(result, { latest: 'v1.1.0', rollback: 'v1.0.30', files: 4, bytes: 14 });
  for (const file of files) {
    assert.equal(readFileSync(file.current, 'utf8'), 'new');
    assert.equal(readFileSync(file.backup, 'utf8'), 'prior');
    assert(!existsSync(file.old));
  }
  assert(!existsSync(log) && !existsSync(candidate) && !existsSync(tests));
  assert.equal(rotate().files, 0);
});

test('no rotation on public download mismatch, wrong candidate or conflicting mirror backup', t => {
  const { files, tests, candidate, rotate } = fixture(t);
  const log = put(join(tests, 'test.log'), 'log');
  assert.throws(() => rotate(digest('stale')), /Public APK mismatch/);
  put(candidate, 'changed');
  assert.throws(() => rotate(), /Candidate differs/);
  put(candidate, 'new');
  put(files[1].backup, 'unknown');
  assert.throws(() => rotate(), /Unrecognized rollback/);
  assert(!existsSync(files[0].backup));
  for (const file of files) {
    assert.equal(readFileSync(file.current, 'utf8'), 'prior');
    assert(existsSync(file.old));
  }
  assert(existsSync(log) && existsSync(candidate));
});

test('cleanup skips unverified copies, sources, secrets and other runs', t => {
  const { files, tests, rotate } = fixture(t);
  const kept = ['sign.p12', 'user.signalbackup', 'test.mjs', 'test.py', 'other.ts', 'settings.json', '../v1.2.0/test.log']
    .map(name => put(join(tests, name), 'keep'));
  put(files[0].old, 'keep');
  const generated = ['smoke.bundle.js', 'metrics.test.json', 'smoke.test.html', 'probe.apk']
    .map(name => put(join(tests, name), 'temporary'));
  rotate();
  for (const path of generated) assert(!existsSync(path));
  for (const path of [...kept, files[0].old]) assert.equal(readFileSync(path, 'utf8'), 'keep');
});

test('cleanup does not traverse linked test folders', t => {
  const { base, tests, rotate } = fixture(t);
  const outside = put(join(base, 'outside', 'keep.log'), 'keep');
  mkdirSync(tests, { recursive: true });
  try { symlinkSync(dirname(outside), join(tests, 'linked'), 'junction'); }
  catch (error) {
    if (error.code === 'EPERM') return t.skip('Host does not allow test links');
    throw error;
  }
  rotate();
  assert.equal(readFileSync(outside, 'utf8'), 'keep');
});

test('retry can recover the rollback copy from the mirror, but never guesses a missing version', t => {
  const { files, rotate } = fixture(t);
  for (const file of files) put(file.current, 'new');
  assert.throws(() => rotate(), /Missing local rollback/);
  put(files[1].backup, 'prior');
  rotate();
  assert.equal(readFileSync(files[0].backup, 'utf8'), 'prior');
});
