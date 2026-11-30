import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clientEntry,
  createDraft,
  formalSessionSource,
  validateDraft,
} from '../src/profile.js';
import { createProfileStore, memoryStorage } from '../src/profile-store.js';

const labels = ['Neutral', 'RightArmUp', 'LeftArmUp'];

function ready(overrides = {}) {
  return createDraft({
    mapping: { RightArmUp: ['C4'], LeftArmUp: ['E4'] },
    previewedClasses: ['RightArmUp', 'LeftArmUp'],
    therapistConfirmed: true,
    ...overrides,
  });
}

test('a saved draft reopens with the same settings and cannot start a formal session', () => {
  const storage = memoryStorage();
  const store = createProfileStore(storage, { now: () => '2026-11-30T00:00:00.000Z' });
  const created = store.create({ name: '坐着举手' });
  const edited = {
    ...created,
    name: '坐着举手',
    modelBaseUrl: '/models/mvp1/right-left/',
    activationConfidence: 0.9,
    transposeSemitones: 2,
    mapping: { RightArmUp: ['D4'] },
    previewedClasses: ['RightArmUp'],
    therapistConfirmed: true,
  };
  store.saveDraft(edited);

  const reopened = createProfileStore(storage, { now: () => '2026-11-30T01:00:00.000Z' });
  const draft = reopened.list()[0].draft;
  assert.equal(draft.name, '坐着举手');
  assert.equal(draft.modelBaseUrl, '/models/mvp1/right-left/');
  assert.equal(draft.activationConfidence, 0.9);
  assert.equal(draft.transposeSemitones, 2);
  assert.deepEqual(draft.mapping, { RightArmUp: ['D4'] });
  assert.deepEqual(draft.previewedClasses, ['RightArmUp']);
  assert.equal(draft.therapistConfirmed, true);
  assert.equal(draft.status, 'draft');
  assert.equal(formalSessionSource(draft), null);
  assert.equal(clientEntry(reopened.list()).startInference, false);
  assert.match(clientEntry(reopened.list()).message, /不会打开摄像头/);
});

test('publish is blocked when neutral or a mapped class is missing', () => {
  const draft = ready();
  const missingNeutral = validateDraft(draft, { labels: ['RightArmUp', 'LeftArmUp'], forPublish: true });
  assert.equal(missingNeutral.ok, false);
  assert.ok(missingNeutral.errors.some((error) => error.message.includes('没有 Neutral')));

  const unknown = validateDraft(ready({
    mapping: { RightLegLift: ['G4'] },
    previewedClasses: ['RightLegLift'],
  }), { labels, forPublish: true });
  assert.equal(unknown.ok, false);
  assert.ok(unknown.errors.some((error) => error.message.includes('不在这个模型里')));

  const silent = validateDraft(ready({ mapping: { Neutral: ['C4'] } }), { labels, forPublish: true });
  assert.equal(silent.ok, false);
  assert.ok(silent.errors.some((error) => error.message.includes('保持无声')));

  const duplicateLabels = validateDraft(draft, {
    labels: ['Neutral', 'Neutral', 'RightArmUp', 'LeftArmUp'],
    forPublish: true,
  });
  assert.equal(duplicateLabels.ok, false);
  assert.ok(duplicateLabels.errors.some((error) => error.message.includes('重复')));
});

test('publish requires a preview of every enabled movement and a therapist confirmation', () => {
  const store = createProfileStore(memoryStorage(), { now: () => '2026-11-30T00:00:00.000Z' });
  const draft = store.create(ready({ previewedClasses: ['RightArmUp'], therapistConfirmed: false }));
  assert.throws(() => store.publish(draft, { labels }), /试听/);
  assert.equal(store.list()[0].published.length, 0);
  assert.ok(store.list()[0].draft);

  const heard = { ...draft, previewedClasses: ['RightArmUp', 'LeftArmUp'] };
  assert.throws(() => store.publish(heard, { labels }), /试奏通过/);
  assert.equal(store.list()[0].published.length, 0);
});

test('publishing freezes a version, and a later draft does not change it', () => {
  const store = createProfileStore(memoryStorage(), { now: () => '2026-11-30T00:00:00.000Z' });
  const draft = store.create(ready());
  const published = store.publish(draft, { labels, publishedAt: '2026-11-30T00:00:00.000Z' });
  assert.equal(published.status, 'published');
  assert.equal(published.version, 1);
  assert.deepEqual(published.modelLabels, labels);
  assert.equal(store.list()[0].draft, null);
  assert.equal(formalSessionSource(published).mapping.RightArmUp[0], 'C4');

  const editing = store.beginEdit(published.profileId);
  assert.equal(editing.status, 'draft');
  assert.equal(editing.basedOnVersion, 1);
  assert.equal(editing.therapistConfirmed, false);
  assert.deepEqual(editing.previewedClasses, []);
  editing.mapping.RightArmUp = ['F4'];
  store.saveDraft(editing);

  const record = store.list()[0];
  assert.deepEqual(record.published[0].mapping.RightArmUp, ['C4']);
  assert.deepEqual(record.draft.mapping.RightArmUp, ['F4']);
  assert.equal(formalSessionSource(record.draft), null);

  const again = store.beginEdit(published.profileId);
  assert.deepEqual(again.mapping.RightArmUp, ['F4']);
  const second = store.publish({
    ...again,
    previewedClasses: ['RightArmUp', 'LeftArmUp'],
    therapistConfirmed: true,
  }, { labels, publishedAt: '2026-11-30T02:00:00.000Z' });
  assert.equal(second.version, 2);
  assert.deepEqual(store.list()[0].published[0].mapping.RightArmUp, ['C4']);
  assert.deepEqual(store.list()[0].published[1].mapping.RightArmUp, ['F4']);
});

test('an imported published profile becomes a new draft and must be checked again', () => {
  const store = createProfileStore(memoryStorage(), { now: () => '2026-11-30T00:00:00.000Z' });
  const original = store.publish(store.create(ready({ name: '原活动' })), { labels });
  const imported = store.importProfiles(JSON.stringify({
    profileId: 'demo-01',
    name: 'Upper Limb Music Activity',
    version: 1,
    status: 'published',
    modelVersion: 'v1',
    neutralClass: 'Neutral',
    modelBaseUrl: '/models/demo-01/v1/',
    activationConfidence: 0.85,
    neutralConfidence: 0.8,
    activationHoldMs: 150,
    neutralHoldMs: 200,
    cooldownMs: 300,
    maxFrameGapMs: 250,
    volumeDb: -18,
    durationSeconds: 0.35,
    velocity: 0.55,
    mapping: {
      RightArmUp: ['C4'],
      LeftArmUp: ['E4'],
      BothArmsUp: ['C4', 'E4', 'G4'],
    },
    therapistConfirmed: true,
    previewedClasses: ['RightArmUp'],
  }))[0];

  assert.equal(imported.status, 'draft');
  assert.equal(imported.therapistConfirmed, false);
  assert.deepEqual(imported.previewedClasses, []);
  assert.deepEqual(imported.mapping.BothArmsUp, ['C4', 'E4', 'G4']);
  assert.notEqual(imported.profileId, 'demo-01');
  assert.notEqual(imported.profileId, original.profileId);
  assert.equal(formalSessionSource(imported), null);
  assert.equal(store.list().find((record) => record.profileId === original.profileId).published[0].name, '原活动');
  assert.equal(clientEntry(store.list()).activities.length, 1);
  assert.equal(clientEntry(store.list()).startInference, false);
});

test('confidence and hold boundaries follow the design limits', () => {
  const low = validateDraft(ready({ activationConfidence: 0.49 }), { labels, forPublish: true });
  assert.ok(low.errors.some((error) => error.field === 'activationConfidence'));
  const high = validateDraft(ready({ neutralHoldMs: 2001 }), { labels, forPublish: true });
  assert.ok(high.errors.some((error) => error.field === 'neutralHoldMs'));
  const ok = validateDraft(ready({ activationConfidence: 0.5, neutralConfidence: 0.99, cooldownMs: 0 }), {
    labels,
    forPublish: true,
  });
  assert.equal(ok.ok, true);
});
