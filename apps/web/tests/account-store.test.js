import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivityStore, memoryStorage, STORAGE_KEY } from '../../../src/activity-store.js';
import { forgetUsed, readUsedActivity, readUsedMap, rememberUsed, rememberUsedActivity, usedLocalIds, USED_KEY } from '../src/cloud/used.js';
import { accountDisplayName } from '../src/cloud/account-name.js';
import {
  clearAccountOnLogout,
  cloudConfig,
  currentActivityName,
  importBody,
  publishBody,
  deviceCopyForDraft,
  deviceDraftIds,
  libraryEntries,
  localActivityFromTemplate,
  publishedPlayCopy,
  readAccountLinks,
  readAccountLocalIds,
  removeAccountLink,
  writeAccountLink,
} from '../src/cloud/drafts.js';

function vector() {
  return Array.from({ length: 52 }, (_, index) => (index % 4 === 3 ? 1 : 0.2));
}

function legacyActivity() {
  return {
    id: 'local-1',
    name: 'Seated arm raise',
    movements: [
      { id: 'rest', name: 'Rest', notes: [] },
      { id: 'arm', name: 'Raise right hand', notes: ['C4'] },
    ],
    samples: [{ movementId: 'arm', vector: vector(), image: 'data:image/png;base64,abc' }],
    strictness: 'normal',
    volumeDb: -18,
    updatedAt: '2026-11-30T00:00:00.000Z',
    diagnosis: 'stays on the device',
    cover: 'data:image/jpeg;base64,aaaa',
  };
}

function jwt(role) {
  const payload = Buffer.from(JSON.stringify({ role })).toString('base64url');
  return `header.${payload}.sig`;
}

test('signing out clears that account’s cloud links and leaves device activities', () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, '{"activities":[{"id":"local-1"}]}');
  writeAccountLink(storage, 'account-a', {
    legacyId: 'local-1',
    activityId: 'cloud-1',
    draftRevision: 2,
  });
  writeAccountLink(storage, 'account-b', {
    legacyId: 'local-9',
    activityId: 'cloud-9',
    draftRevision: 1,
  });

  clearAccountOnLogout(storage, 'account-a');

  assert.deepEqual(readAccountLinks(storage, 'account-a'), {});
  assert.equal(readAccountLinks(storage, 'account-b')['local-9'].activityId, 'cloud-9');
  assert.equal(storage.getItem(STORAGE_KEY).includes('local-1'), true);
  const stored = storage.getItem('jelly-move.account.v1.account-b');
  assert.equal(stored.includes('vector'), false);
  assert.equal(stored.includes('samples'), false);
});

test('signing out keeps an account draft off the signed-out library', () => {
  const storage = memoryStorage();
  writeAccountLink(storage, 'account-a', {
    legacyId: 'local-1',
    activityId: 'cloud-1',
    draftRevision: 2,
  });
  clearAccountOnLogout(storage, 'account-a');
  const entries = libraryEntries({
    signedIn: false,
    activities: [
      { id: 'local-1', name: 'Hello' },
      { id: 'local-2', name: 'Only here' },
    ],
    drafts: [],
    accountLocalIds: readAccountLocalIds(storage),
  });
  assert.deepEqual(entries.map((entry) => entry.key), ['local-2']);
  const signedIn = libraryEntries({
    signedIn: true,
    activities: [
      { id: 'local-1', name: 'Hello' },
      { id: 'local-2', name: 'Only here' },
    ],
    drafts: [{ activityId: 'cloud-1', legacyId: 'local-1', title: 'Hello', published: true }],
    accountLocalIds: readAccountLocalIds(storage),
  });
  assert.deepEqual(signedIn.map((entry) => entry.key), ['cloud-1', 'local-2']);
  const otherAccount = libraryEntries({
    signedIn: true,
    activities: [
      { id: 'local-1', name: 'Hello' },
      { id: 'local-2', name: 'Only here' },
    ],
    drafts: [],
    accountLocalIds: readAccountLocalIds(storage),
  });
  assert.deepEqual(otherAccount.map((entry) => entry.key), ['local-2']);
});

test('removing an account draft link leaves the device activity', () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, '{"version":2,"activities":[{"id":"local-9"}]}');
  writeAccountLink(storage, 'user-1', {
    legacyId: 'local-9',
    activityId: 'cloud-9',
    draftRevision: 2,
  });
  writeAccountLink(storage, 'user-1', {
    legacyId: 'local-8',
    activityId: 'cloud-8',
    draftRevision: 1,
  });
  removeAccountLink(storage, 'user-1', { legacyId: 'local-9', activityId: 'cloud-9' });
  assert.deepEqual(readAccountLinks(storage, 'user-1'), {
    'local-8': { activityId: 'cloud-8', draftRevision: 1 },
  });
  assert.equal(storage.getItem(STORAGE_KEY), '{"version":2,"activities":[{"id":"local-9"}]}');
});

test('an import body keeps the template and drops captured poses', () => {
  const body = importBody(legacyActivity());
  assert.equal(body.ok, true, body.errors?.join(' '));
  const shared = JSON.stringify(body.payload);
  assert.equal(shared.includes('samples'), false);
  assert.equal(shared.includes('vector'), false);
  assert.equal(shared.includes('diagnosis'), false);
  assert.equal(shared.includes('base64,abc'), false);
  assert.equal(body.payload.cover, 'data:image/jpeg;base64,aaaa');
  assert.equal(body.payload.title, 'Seated arm raise');
  assert.equal(body.legacyId, 'local-1');
});

function taughtActivity() {
  const rest = Array.from({ length: 52 }, (_, index) => (index % 4 === 3 ? 1 : 0));
  const raised = rest.map((value, index) => (index % 4 === 1 ? 1 : value));
  const samples = [];
  for (let index = 0; index < 8; index += 1) {
    samples.push({ movementId: 'rest', vector: rest });
    samples.push({ movementId: 'arm', vector: raised });
  }
  return { ...legacyActivity(), samples };
}

test('a saved copy keeps the shared pose and leaves new captures off the draft', () => {
  const taught = taughtActivity();
  const prior = {
    maxDistance: 2,
    centroids: [
      { id: 'rest', mean: Array.from({ length: 52 }, (_, index) => (index % 4 === 3 ? 1 : 0)) },
      { id: 'arm', mean: Array.from({ length: 52 }, (_, index) => (index % 4 === 3 ? 1 : index % 4 === 1 ? 1 : 0)) },
    ],
  };
  const shifted = prior.centroids[1].mean.map((value, index) => (index % 4 === 1 ? 0.91 : value));
  const body = importBody({
    ...taught,
    samples: [{ movementId: 'arm', vector: shifted, image: 'data:image/png;base64,abc' }],
    model: prior,
    priorModel: prior,
  }, {
    description: 'Comfortable reaching.',
    tags: ['seated'],
    instructions: 'Play the trained movements.',
  });
  assert.equal(body.ok, true, body.errors?.join(' '));
  const shared = JSON.stringify(body.payload);
  assert.equal(shared.includes('"samples"'), false);
  assert.equal(shared.includes('"vector"'), false);
  assert.equal(shared.includes('base64,abc'), false);
  assert.equal(body.payload.description, 'Comfortable reaching.');
  assert.deepEqual(body.payload.tags, ['seated']);
  const arm = body.payload.recognition.model.centroids.find((item) => item.id === 'arm');
  assert.ok(Math.abs(arm.mean[1] - ((8 + 0.91) / 9)) < 1e-9);
});

test('a published body shares the trained model and cover, not the capture list', () => {
  const untaught = publishBody(legacyActivity(), { description: 'Comfortable reaching.' });
  assert.equal(untaught.ok, false);
  const body = publishBody(taughtActivity(), {
    description: 'Comfortable reaching.',
    tags: ['upper-limb', 'seated'],
  });
  assert.equal(body.ok, true, body.errors?.join(' '));
  const shared = JSON.stringify(body.payload);
  assert.equal(shared.includes('"samples"'), false);
  assert.equal(shared.includes('"vector"'), false);
  assert.equal(body.payload.cover, 'data:image/jpeg;base64,aaaa');
  assert.equal(body.payload.recognition.kind, 'demonstration-centroid');
  assert.equal(body.payload.recognition.model.centroids.length, 2);
  assert.ok(body.payload.tags.includes('soft-synth'));
  const linked = publishBody(taughtActivity(), { description: 'See https://example.com' });
  assert.equal(linked.ok, false);
});

test('using a shared activity remembers the device copy and not the account', () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, '{"activities":[{"id":"local-1"}]}');
  rememberUsed(storage, 'cloud-1', 'local-1');
  assert.equal(readUsedMap(storage)['cloud-1'], 'local-1');
  forgetUsed(storage, 'cloud-1');
  assert.equal(readUsedMap(storage)['cloud-1'], undefined);
  rememberUsed(storage, 'cloud-1', 'local-1');
  assert.equal(storage.getItem(USED_KEY).includes('samples'), false);
  assert.equal(storage.getItem(STORAGE_KEY), '{"activities":[{"id":"local-1"}]}');
});

test('using a shared activity does not add a library draft', () => {
  const storage = memoryStorage();
  const activity = localActivityFromTemplate({
    title: 'Shared reach',
    movements: [
      { id: 'rest', name: 'Rest', output: null },
      { id: 'arm', name: 'Reach', output: { notes: ['C4'] } },
    ],
  }, 'used-1');
  rememberUsedActivity(storage, 'cloud-9', activity);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.equal(readUsedActivity(storage, 'used-1').name, 'Shared reach');
  const entries = libraryEntries({
    signedIn: false,
    activities: [
      { id: 'used-1', name: 'Shared reach' },
      { id: 'mine', name: 'Mine' },
    ],
    drafts: [],
    usedIds: usedLocalIds(storage),
  });
  assert.deepEqual(entries.map((entry) => entry.key), ['mine']);
});

test('using a shared activity again keeps the copy and takes the new model and sounds', () => {
  const storage = memoryStorage();
  const rest = Array.from({ length: 52 }, (_, index) => (index % 4 === 3 ? 1 : 0));
  const raised = rest.map((value, index) => (index % 4 === 1 ? 1 : value));
  const first = localActivityFromTemplate({
    title: 'Shared reach',
    movements: [
      { id: 'rest', name: 'Rest', output: null },
      { id: 'arm', name: 'Reach', output: { notes: ['C4'], instrument: 'guitar-acoustic', style: 'single-note' } },
    ],
    recognition: { model: { maxDistance: 1, centroids: [{ id: 'rest', mean: rest }, { id: 'arm', mean: raised }] } },
  }, 'used-1');
  rememberUsedActivity(storage, 'cloud-9', first);
  const edited = raised.map((value, index) => (index === 1 ? 0.2 : value));
  const next = publishedPlayCopy({
    title: 'Shared reach',
    movements: [
      { id: 'rest', name: 'Rest', output: null },
      {
        id: 'arm',
        name: 'Reach',
        output: {
          notes: ['C3', 'E3', 'G3', 'C4', 'E4'],
          instrument: 'guitar-acoustic',
          style: 'block-chord',
          chord: 'C',
        },
      },
    ],
    recognition: { model: { maxDistance: 0.4, centroids: [{ id: 'rest', mean: rest }, { id: 'arm', mean: edited }] } },
  }, 'used-1', first);
  rememberUsedActivity(storage, 'cloud-9', next);
  const stored = readUsedActivity(storage, 'used-1');
  assert.equal(stored.id, 'used-1');
  assert.deepEqual(stored.movements[1].notes, ['C3', 'E3', 'G3', 'C4', 'E4']);
  assert.equal(stored.movements[1].sound.chord, 'C');
  assert.equal(stored.model.maxDistance, 0.4);
  assert.equal(stored.model.centroids[1].mean[1], 0.2);
  assert.equal(stored.samples.length, 0);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.deepEqual(libraryEntries({
    signedIn: false,
    activities: [{ id: 'used-1', name: 'Shared reach' }, { id: 'mine', name: 'Mine' }],
    drafts: [],
    usedIds: usedLocalIds(storage),
  }).map((entry) => entry.key), ['mine']);
});

test('a signed-in library lists each draft once', () => {
  const entries = libraryEntries({
    signedIn: true,
    activities: [
      { id: 'local-1', name: 'Reach' },
      { id: 'local-2', name: 'Other' },
    ],
    drafts: [{ activityId: 'cloud-1', legacyId: 'local-1', title: 'Reach', published: true }],
  });
  assert.deepEqual(entries.map((entry) => entry.key), ['cloud-1', 'local-2']);
  assert.equal(entries[0].published, true);
  assert.equal(entries[0].activity.id, 'local-1');
  const signedOut = libraryEntries({
    signedIn: false,
    activities: [{ id: 'local-1' }],
    drafts: [{ activityId: 'cloud-1', legacyId: 'local-1', published: true }],
  });
  assert.deepEqual(signedOut.map((entry) => entry.key), ['local-1']);
});

test('play uses the newest activity name', () => {
  assert.equal(currentActivityName([
    { name: 'Reach up', updatedAt: '2026-12-02T00:00:00.000Z' },
    { name: 'Hello', updatedAt: '2026-12-01T00:00:00.000Z' },
  ]), 'Reach up');
  assert.equal(currentActivityName([
    { name: 'Hello', updatedAt: '2026-12-01T00:00:00.000Z' },
    { name: 'Reach up', updatedAt: '2026-12-02T00:00:00.000Z' },
  ]), 'Reach up');
  assert.equal(currentActivityName([]), 'Untitled activity');
});

test('a draft plays the device activity that recorded its poses', () => {
  const activities = [{ id: 'local-1' }, { id: 'local-2' }];
  assert.equal(deviceCopyForDraft({ legacyId: 'local-1', activityId: 'cloud-1' }, activities).id, 'local-1');
  assert.equal(deviceCopyForDraft({ legacyId: null, activityId: 'local-2' }, activities).id, 'local-2');
  assert.equal(deviceCopyForDraft({ legacyId: 'missing', activityId: 'cloud-9' }, activities), null);
});

test('a cloud draft opens as the device activity and does not replace its poses', () => {
  const storage = memoryStorage();
  const drafts = createActivityStore(storage);
  const template = {
    title: 'Seated arm raise',
    recognition: { strictness: 'normal' },
    audio: { volumeDb: -18 },
    movements: [
      { id: 'rest', name: 'Rest', output: null },
      { id: 'arm', name: 'Raise right hand', output: { notes: ['C4'] } },
    ],
  };
  const made = localActivityFromTemplate(template, 'local-1');
  assert.equal(made.samples.length, 0);
  assert.deepEqual(made.movements[1].notes, ['C4']);
  assert.equal(made.cover, '');
  drafts.remember(made);
  const vector = Array.from({ length: 52 }, (_, index) => (index % 4 === 3 ? 1 : 0));
  drafts.save({ ...drafts.list()[0], samples: [{ movementId: 'arm', vector }] });
  const again = drafts.remember(localActivityFromTemplate(template, 'local-1'));
  assert.equal(again.samples.length, 1);
  assert.equal(drafts.list().length, 1);
});

test('a service-role key is not accepted as the browser cloud key', () => {
  const secret = cloudConfig({
    VITE_SUPABASE_URL: 'https://example.supabase.co',
    VITE_SUPABASE_ANON_KEY: jwt('service_role'),
  });
  assert.equal(secret.ok, false);
  assert.equal(secret.reason, 'secret');

  const anon = cloudConfig({
    VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
    VITE_SUPABASE_ANON_KEY: jwt('anon'),
  });
  assert.equal(anon.ok, true);

  const publishable = cloudConfig({
    VITE_SUPABASE_URL: 'https://example.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_public',
  });
  assert.equal(publishable.ok, true);

  const newSecret = cloudConfig({
    VITE_SUPABASE_URL: 'https://example.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_secret_private',
  });
  assert.equal(newSecret.ok, false);
  assert.equal(newSecret.reason, 'secret');

  const missing = cloudConfig({});
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'unset');
});

test('deleting an account removes device drafts and leaves a play copy', () => {
  const storage = memoryStorage();
  const drafts = createActivityStore(storage);
  const draft = drafts.create();
  const played = drafts.create();
  rememberUsed(storage, 'cloud-other', played.id);
  assert.deepEqual(deviceDraftIds(drafts.list(), usedLocalIds(storage)), [draft.id]);
});

test('the header name prefers the profile, then the provider name', () => {
  assert.equal(accountDisplayName({ full_name: 'Ada Google' }, 'Ada Profile'), 'Ada Profile');
  assert.equal(accountDisplayName({ full_name: 'Ada Google', name: 'Ada Name' }, '  '), 'Ada Google');
  assert.equal(accountDisplayName({ name: 'Ada Name', display_name: 'Metadata' }), 'Ada Name');
  assert.equal(accountDisplayName({}), 'Member');
});
