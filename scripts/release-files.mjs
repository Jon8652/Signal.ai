import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, constants, lstatSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

export const apk = 'Signal.ai.apk';
const tagFormat = /^v\d+\.\d+\.\d+$/;

export function releaseDigest(release) {
  const asset = release.assets.find(a => a.name === apk && a.state === 'uploaded');
  assert.match(asset?.digest ?? '', /^sha256:[a-f0-9]{64}$/, 'Missing GitHub APK digest');
  return asset.digest.slice(7);
}

export function fileHash(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  assert(stat.isFile(), 'Expected a regular file at ' + path);
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function directory(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  assert(stat.isDirectory(), 'Refusing linked or invalid directory ' + path);
  return true;
}

export function candidatePath(root) {
  const build = join(root, '.android-build');
  const stage = join(build, 'candidate');
  if (directory(build) && directory(stage)) return join(stage, apk);
}

function install(source, destination, hash) {
  if (fileHash(destination) === hash) return;
  const temp = destination + '.' + randomUUID() + '.tmp';
  copyFileSync(source, temp, constants.COPYFILE_EXCL);
  try {
    assert.equal(fileHash(temp), hash, 'Copy verification failed');
    renameSync(temp, destination);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

// Test output is confined to one finished release. Never recursively remove a
// directory. Leave links, unknown files, other runs and test sources alone.
function collectOutputs(dir, remove) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) collectOutputs(path, remove);
    if (entry.isFile() && /\.(log|err|cpuprofile|hbc|map|mp4|png|xml|apk|idsig|class|dex|pyc|bundle|bundle\.js|test\.json|test\.html)$/i.test(entry.name)) {
      remove(path);
    }
  }
  if (!readdirSync(dir).length) rmdirSync(dir);
}

export function rotateFiles(root, tag, releases, verifiedHash) {
  // Use publication order so minor/major bumps and skipped versions work.
  const stable = releases.filter(r => !r.draft && !r.prerelease && tagFormat.test(r.tag_name))
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
  const [latest, previous] = stable;
  assert.equal(latest?.tag_name, tag, 'The latest stable release changed');
  assert.equal(releaseDigest(latest), verifiedHash, 'Public APK mismatch');
  assert(previous && previous.tag_name !== tag, 'Missing rollback release');
  const priorHash = releaseDigest(previous);
  const archiveName = r => 'Signal.ai-' + r.tag_name.slice(1) + '.apk';
  assert(directory(root));
  const stage = candidatePath(root);
  const staged = stage && fileHash(stage);
  if (staged) assert.equal(staged, verifiedHash, 'Candidate differs from latest release');

  const dir = join(root, 'artifacts');
  assert(directory(dir), 'Missing local APK directory');
  const current = join(dir, apk);
  const rollback = join(dir, archiveName(previous));
  const old = fileHash(current);
  const saved = fileHash(rollback);
  assert(!old || old === priorHash || old === verifiedHash, 'Unrecognized local APK at ' + current);
  assert(!saved || saved === priorHash, 'Unrecognized rollback at ' + rollback);
  assert(staged || old === verifiedHash, 'Missing verified local build');
  // Save and verify the rollback before replacing the current installer.
  if (!saved) {
    assert.equal(old, priorHash, 'Missing local rollback APK');
    install(current, rollback, priorHash);
  }
  assert.equal(fileHash(rollback), priorHash);
  if (staged) install(stage, current, verifiedHash);
  assert.equal(fileHash(current), verifiedHash);

  let files = 0, bytes = 0;
  function remove(path) {
    const stat = lstatSync(path);
    if (!stat.isFile()) return;
    unlinkSync(path);
    files++;
    bytes += stat.size;
  }
  for (const r of stable) {
    if (r === previous) continue;
    const path = join(dir, archiveName(r));
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
    if (fileHash(path) === releaseDigest(r)) remove(path);
    else console.warn('Kept unverified local archive', path);
  }
  const build = join(root, '.android-build');
  if (directory(build)) {
    const tests = join(build, 'release-tests');
    const run = join(tests, tag);
    if (directory(tests) && directory(run)) collectOutputs(run, remove);
    const privacy = join(build, 'privacy.js');
    if (lstatSync(privacy, { throwIfNoEntry: false })?.isFile()) remove(privacy);
  }
  if (staged) remove(stage);
  return { latest: tag, rollback: previous.tag_name, files, bytes };
}
