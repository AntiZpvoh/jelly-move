import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { LEGACY_KEY, STORAGE_KEY, createActivityStore, memoryStorage } from '../src/activity-store.js';
import {
  MAX_BACKUP_CHARS,
  backupFileName,
  backupPreview,
  backupResultMessage,
  createDeviceBackup,
  describeDeviceBackup,
  restoreDeviceBackup,
} from '../src/device-backup.js';

const NOW = '2026-11-30T12:00:00.000Z';

function vector(length, seed) {
  return Array.from({ length }, (_, index) => seed + index / 100);
}

function activity(overrides) {
  return {
    id: 'kept',
    name: 'Already new',
    movements: [{ id: 'rest', name: 'Rest', notes: [] }],
    samples: [{ movementId: 'rest', vector: vector(52, 0) }],
    strictness: 'normal',
    volumeDb: -18,
    updatedAt: '2026-11-30T01:00:00.000Z',
    ...overrides,
  };
}

function legacyActivity() {
  return {
    id: 'old',
    name: 'Raise your hand',
    movements: [
      { id: 'rest', name: 'Rest', notes: [] },
      { id: 'arm', name: 'Raise right hand', notes: ['C4'] },
    ],
    samples: [{ movementId: 'arm', vector: [1, 2, 3] }],
    strictness: 'loose',
    volumeDb: -18,
    updatedAt: '2026-11-30T00:00:00.000Z',
  };
}

function seed(storage, lists) {
  if (lists.v2 !== undefined) storage.setItem(STORAGE_KEY, JSON.stringify({ activities: lists.v2 }));
  if (lists.v1 !== undefined) storage.setItem(LEGACY_KEY, JSON.stringify({ activities: lists.v1 }));
}

function backupFrom(storage) {
  return JSON.stringify(createDeviceBackup(storage, { now: () => NOW }));
}

test('saving a copy reads both activity lists and does not write storage', () => {
  const storage = memoryStorage();
  const v1 = JSON.stringify({ activities: [legacyActivity()] });
  storage.setItem(LEGACY_KEY, v1);
  let writes = 0;
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    writes += 1;
    setItem(key, value);
  };
  const backup = createDeviceBackup(storage, { now: () => NOW });
  assert.equal(writes, 0);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.equal(storage.getItem(LEGACY_KEY), v1);
  assert.equal(backup.storage[STORAGE_KEY], null);
  assert.equal(backup.storage[LEGACY_KEY], v1);
  assert.equal(backup.containsRecordedPoses, true);
  assert.equal(backupFileName(backup.exportedAt), 'jelly-move-copy-2026-11-30.json');
});

test('the baseline fixture round-trips both lists, including short and full samples', () => {
  const golden = JSON.parse(fs.readFileSync(new URL('./fixtures/device-backup.golden.json', import.meta.url), 'utf8'));
  const source = memoryStorage();
  source.setItem(STORAGE_KEY, golden.storage[STORAGE_KEY]);
  source.setItem(LEGACY_KEY, golden.storage[LEGACY_KEY]);
  const backup = createDeviceBackup(source, { now: () => golden.exportedAt });
  assert.deepEqual(backup, golden);
  assert.equal(source.getItem(STORAGE_KEY), golden.storage[STORAGE_KEY]);

  const restored = memoryStorage();
  const result = restoreDeviceBackup(restored, JSON.stringify(backup));
  assert.equal(restored.getItem(STORAGE_KEY), golden.storage[STORAGE_KEY]);
  assert.equal(restored.getItem(LEGACY_KEY), golden.storage[LEGACY_KEY]);
  assert.deepEqual(result, { added: 2, replaced: 0, skipped: 0, hadLocal: false });
  assert.equal(backupResultMessage(result), 'Brought back 2 activities.');

  const listed = createActivityStore(restored).list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].name, 'Already new');
  assert.equal(listed[0].samples[0].vector.length, 52);
  assert.equal(restored.getItem(LEGACY_KEY), golden.storage[LEGACY_KEY]);
  assert.match(restored.getItem(LEGACY_KEY), /\[1,2,3\]/);
});

test('bringing a copy back keeps activities that are only on this device', () => {
  const incoming = memoryStorage();
  seed(incoming, {
    v2: [activity({ id: 'from-file', name: 'From the file', updatedAt: '2026-11-30T02:00:00.000Z' })],
  });
  const local = memoryStorage();
  const localOnly = activity({ id: 'local-only', name: 'Stay here', updatedAt: '2026-11-30T03:00:00.000Z' });
  const older = activity({ id: 'from-file', name: 'Older local', updatedAt: '2026-11-30T00:00:00.000Z' });
  seed(local, { v2: [localOnly, older] });
  const before = local.getItem(STORAGE_KEY);
  const result = restoreDeviceBackup(local, backupFrom(incoming));
  const activities = JSON.parse(local.getItem(STORAGE_KEY)).activities;
  assert.equal(activities[0].name, 'Stay here');
  assert.equal(activities[1].name, 'From the file');
  assert.notEqual(local.getItem(STORAGE_KEY), before);
  assert.equal(result.added, 0);
  assert.equal(result.replaced, 1);
  assert.equal(result.hadLocal, true);
  assert.match(backupResultMessage(result), /Brought back 1 activity/);
  assert.match(backupResultMessage(result), /already on this device were kept/);
});

test('an older copy does not replace a newer activity, and a second restore changes nothing', () => {
  const incoming = memoryStorage();
  seed(incoming, {
    v2: [activity({ name: 'Older file', updatedAt: '2026-11-30T00:00:00.000Z' })],
  });
  const local = memoryStorage();
  seed(local, {
    v2: [activity({ name: 'Newer here', updatedAt: '2026-11-30T04:00:00.000Z' })],
  });
  const before = local.getItem(STORAGE_KEY);
  const first = restoreDeviceBackup(local, backupFrom(incoming));
  assert.equal(local.getItem(STORAGE_KEY), before);
  assert.deepEqual(first, { added: 0, replaced: 0, skipped: 0, hadLocal: true });
  const second = restoreDeviceBackup(local, backupFrom(incoming));
  assert.deepEqual(second, first);
  assert.equal(JSON.parse(local.getItem(STORAGE_KEY)).activities[0].name, 'Newer here');
});

test('a pose sample is stored as data, even when the name looks like code', () => {
  const source = memoryStorage();
  const name = '</script><img src=x onerror=alert(1)>';
  seed(source, { v2: [activity({ name, samples: [{ movementId: 'rest', vector: [1, 2, 3] }] })] });
  const local = memoryStorage();
  restoreDeviceBackup(local, backupFrom(source));
  const restored = JSON.parse(local.getItem(STORAGE_KEY)).activities[0];
  assert.equal(restored.name, name);
  assert.deepEqual(restored.samples[0].vector, [1, 2, 3]);
});

test('a copy preview names activities and leaves out an unreadable entry', () => {
  const source = memoryStorage();
  seed(source, {
    v2: [
      activity({ id: 'a', name: 'Gentle reach' }),
      { id: '', name: 'Missing id' },
    ],
    v1: [legacyActivity()],
  });
  const description = describeDeviceBackup(backupFrom(source));
  assert.deepEqual(description.names, ['Gentle reach', 'Raise your hand']);
  assert.equal(description.skipped, 1);
  assert.match(backupPreview(description), /Gentle reach/);
  assert.match(backupPreview(description), /Raise your hand/);
  assert.match(backupPreview(description), /left out/);
  const local = memoryStorage();
  const result = restoreDeviceBackup(local, backupFrom(source));
  assert.equal(result.skipped, 1);
  assert.equal(JSON.parse(local.getItem(STORAGE_KEY)).activities.length, 1);
  assert.match(local.getItem(LEGACY_KEY), /Raise your hand/);
});

test('a file that is not a copy, or a hostile one, does not change this device', () => {
  const local = memoryStorage();
  seed(local, { v2: [activity()] });
  const beforeV2 = local.getItem(STORAGE_KEY);
  const beforeV1 = local.getItem(LEGACY_KEY);
  const hostile = JSON.stringify({
    format: 'jelly-move.device-backup',
    formatVersion: 1,
    exportedAt: NOW,
    containsRecordedPoses: true,
    storage: {
      [STORAGE_KEY]: '{"activities":[{"id":"bad","__proto__":{"admin":true}}]}',
      [LEGACY_KEY]: null,
    },
  });
  const cases = [
    '{',
    '[]',
    JSON.stringify({ format: 'jelly-move.device-backup' }),
    JSON.stringify({
      format: 'jelly-move.device-backup',
      formatVersion: 1,
      exportedAt: NOW,
      containsRecordedPoses: false,
      storage: { [STORAGE_KEY]: null, [LEGACY_KEY]: null },
    }),
    hostile,
    ' '.repeat(MAX_BACKUP_CHARS + 1),
  ];
  for (const text of cases) {
    assert.throws(() => describeDeviceBackup(text), /not a Jelly Move copy|too large/);
    assert.throws(() => restoreDeviceBackup(local, text), /not a Jelly Move copy|too large/);
    assert.equal(local.getItem(STORAGE_KEY), beforeV2);
    assert.equal(local.getItem(LEGACY_KEY), beforeV1);
  }
  assert.equal(Object.prototype.admin, undefined);
  const bom = `\uFEFF${backupFrom(memoryStorage())}`;
  assert.deepEqual(describeDeviceBackup(bom).names, []);
});

test('unreadable activities already on this device are left untouched', () => {
  const local = memoryStorage();
  local.setItem(STORAGE_KEY, '{');
  const incoming = memoryStorage();
  seed(incoming, { v2: [activity({ id: 'new', name: 'New' })] });
  assert.throws(
    () => restoreDeviceBackup(local, backupFrom(incoming)),
    /could not be read/,
  );
  assert.equal(local.getItem(STORAGE_KEY), '{');
  assert.equal(local.getItem(LEGACY_KEY), null);
});

test('a storage failure while bringing a copy back rolls back both lists', () => {
  const local = memoryStorage();
  seed(local, { v2: [activity({ id: 'stay', name: 'Stay' })] });
  const beforeV2 = local.getItem(STORAGE_KEY);
  const incoming = memoryStorage();
  seed(incoming, {
    v2: [activity({ id: 'new', name: 'New', updatedAt: '2026-11-30T05:00:00.000Z' })],
    v1: [legacyActivity()],
  });
  const setItem = local.setItem.bind(local);
  local.setItem = (key, value) => {
    if (key === LEGACY_KEY) throw new Error('quota');
    setItem(key, value);
  };
  assert.throws(() => restoreDeviceBackup(local, backupFrom(incoming)), /cannot store any more/);
  assert.equal(local.getItem(STORAGE_KEY), beforeV2);
  assert.equal(local.getItem(LEGACY_KEY), null);
  assert.equal(JSON.parse(local.getItem(STORAGE_KEY)).activities[0].name, 'Stay');
});
