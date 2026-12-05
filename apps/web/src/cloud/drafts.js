import { parseTemplate, splitLegacyActivity } from '@jelly-move/activity-core';
import { soundFromOutput } from '../../../../src/audio.js';
import { usableCover } from '../../../../src/activity.js';
import { buildModel, portableModel, refineModel, usableModel } from '../../../../src/body-model.js';

export const ACCOUNT_PREFIX = 'jelly-move.account.v1.';
export const ACCOUNT_LOCAL_KEY = 'jelly-move.account-local.v1';

export function accountStorageKey(userId) {
  return `${ACCOUNT_PREFIX}${userId}`;
}

export function jwtRole(key) {
  const part = String(key ?? '').split('.')[1];
  if (!part) return '';
  try {
    const body = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = body + '='.repeat((4 - (body.length % 4)) % 4);
    const json = JSON.parse(globalThis.atob(padded));
    return typeof json.role === 'string' ? json.role : '';
  } catch {
    return '';
  }
}

export function allowedCloudUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

function browserKeyKind(key) {
  const value = String(key ?? '').trim();
  if (value.startsWith('sb_secret_')) return 'secret';
  if (value.startsWith('sb_publishable_')) return 'public';
  const role = jwtRole(value);
  if (role === 'service_role') return 'secret';
  if (role === 'anon') return 'public';
  return '';
}

export function cloudConfig(env) {
  const url = String(env?.VITE_SUPABASE_URL ?? '').trim();
  const key = String(env?.VITE_SUPABASE_ANON_KEY ?? '').trim();
  if (!url || !key || !allowedCloudUrl(url)) return { ok: false, reason: 'unset' };
  const kind = browserKeyKind(key);
  if (kind === 'secret') return { ok: false, reason: 'secret' };
  if (kind !== 'public') return { ok: false, reason: 'unreadable' };
  return { ok: true, url, key };
}

function sharedFields(activity) {
  const prior = usableModel(activity?.priorModel);
  let model = null;
  if (prior) {
    const refined = refineModel(prior, activity?.samples ?? [], activity?.movements ?? []);
    model = portableModel(refined.ok ? refined.model : activity?.model) ?? portableModel(prior);
  } else {
    const learned = buildModel(activity?.samples ?? [], activity?.movements ?? []);
    model = learned.ok ? portableModel(learned.model) : null;
  }
  const cover = usableCover(activity?.cover);
  return {
    ...(cover ? { cover } : {}),
    recognitionModel: model,
  };
}

export function importBody(activity, basePayload = null) {
  const { template } = splitLegacyActivity(activity);
  const shared = sharedFields(activity);
  const base = basePayload && typeof basePayload === 'object' ? basePayload : {};
  const cover = shared.cover || (typeof base.cover === 'string' ? base.cover : '');
  const parsed = parseTemplate({
    ...template,
    ...(typeof base.description === 'string' ? { description: base.description } : {}),
    ...(typeof base.instructions === 'string' ? { instructions: base.instructions } : {}),
    ...(Array.isArray(base.tags) ? { tags: base.tags } : {}),
    ...(Array.isArray(base.suggestedGoals) ? { suggestedGoals: base.suggestedGoals } : {}),
    ...(cover ? { cover } : {}),
    recognition: {
      ...template.recognition,
      ...(shared.recognitionModel ? { model: shared.recognitionModel } : {}),
    },
  }, 'draft');
  if (!parsed.ok) return { ok: false, errors: parsed.errors };
  return { ok: true, legacyId: activity.id, payload: parsed.value };
}

export function publishBody(activity, { description = '', tags = [] } = {}) {
  const body = importBody(activity);
  if (!body.ok) return body;
  const chosen = Array.isArray(tags) ? tags.filter((tag) => tag !== 'soft-synth') : [];
  const parsed = parseTemplate({
    ...body.payload,
    description: typeof description === 'string' ? description : '',
    tags: [...chosen, 'soft-synth'],
  }, 'publish');
  if (!parsed.ok) return { ok: false, errors: parsed.errors };
  return { ok: true, legacyId: body.legacyId, payload: parsed.value };
}

export function readAccountLinks(storage, userId) {
  if (!userId) return {};
  try {
    const parsed = JSON.parse(storage.getItem(accountStorageKey(userId)) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

export function writeAccountLink(storage, userId, link) {
  const links = readAccountLinks(storage, userId);
  links[link.legacyId] = {
    activityId: link.activityId,
    draftRevision: link.draftRevision,
  };
  storage.setItem(accountStorageKey(userId), JSON.stringify(links));
  rememberAccountLocalIds(storage, [link.legacyId]);
}

export function removeAccountLink(storage, userId, { legacyId, activityId } = {}) {
  if (!userId) return;
  const links = readAccountLinks(storage, userId);
  let changed = false;
  for (const key of Object.keys(links)) {
    if (key === legacyId || (activityId && links[key]?.activityId === activityId)) {
      delete links[key];
      changed = true;
    }
  }
  if (changed) storage.setItem(accountStorageKey(userId), JSON.stringify(links));
}

export function readAccountLocalIds(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(ACCOUNT_LOCAL_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id) => typeof id === 'string' && id);
  } catch {
    return [];
  }
}

export function rememberAccountLocalIds(storage, ids) {
  const next = new Set(readAccountLocalIds(storage));
  for (const id of ids ?? []) {
    if (typeof id === 'string' && id) next.add(id);
  }
  storage.setItem(ACCOUNT_LOCAL_KEY, JSON.stringify([...next]));
}

export function forgetAccountLocalId(storage, id) {
  if (!id) return;
  const next = readAccountLocalIds(storage).filter((item) => item !== id);
  if (next.length === readAccountLocalIds(storage).length) return;
  storage.setItem(ACCOUNT_LOCAL_KEY, JSON.stringify(next));
}

export function clearAccountOnLogout(storage, userId) {
  if (!userId) return;
  rememberAccountLocalIds(storage, Object.keys(readAccountLinks(storage, userId)));
  storage.removeItem(accountStorageKey(userId));
}

export function interpretDraftError(error) {
  const message = error instanceof Error ? error.message : String(error?.message ?? error ?? '');
  const conflict = /saved somewhere else|different content|does not match the earlier one/.test(message);
  return {
    conflict,
    message: (message || 'This could not be saved.').replaceAll('Unpublish', 'Withdraw'),
  };
}

export function mapDraft(row) {
  const title = typeof row?.payload?.title === 'string' ? row.payload.title.trim() : '';
  return {
    activityId: row.activity_id,
    draftRevision: row.draft_revision,
    title: title || 'Untitled activity',
    updatedAt: row.updated_at,
    legacyId: row.legacy_id ?? null,
    payload: row.payload ?? null,
    published: row.distribution_state === 'public',
    copied: row.copied === true,
  };
}

export function libraryEntries({ activities, drafts, signedIn, usedIds = [], accountLocalIds = [] }) {
  const list = Array.isArray(activities) ? activities : [];
  const used = new Set(usedIds);
  const owned = new Set(accountLocalIds);
  if (!signedIn) {
    return list.filter((activity) => !used.has(activity.id) && !owned.has(activity.id)).map((activity) => ({
      key: activity.id,
      source: 'device',
      activity,
      draft: null,
      published: false,
    }));
  }
  const linked = new Set();
  const cards = (Array.isArray(drafts) ? drafts : []).map((draft) => {
    const local = deviceCopyForDraft(draft, list);
    if (local) linked.add(local.id);
    return {
      key: draft.activityId,
      source: 'account',
      activity: local,
      draft,
      published: Boolean(draft.published),
    };
  });
  for (const activity of list) {
    if (linked.has(activity.id) || used.has(activity.id) || owned.has(activity.id)) continue;
    cards.push({
      key: activity.id,
      source: 'device',
      activity,
      draft: null,
      published: false,
    });
  }
  return cards;
}

export function currentActivityName(records) {
  const choices = [];
  for (const record of records ?? []) {
    const name = typeof record?.name === 'string' ? record.name.trim() : '';
    if (!name) continue;
    const time = Date.parse(record.updatedAt ?? '');
    choices.push({ name, time: Number.isFinite(time) ? time : 0 });
  }
  if (choices.length === 0) return 'Untitled activity';
  choices.sort((left, right) => right.time - left.time);
  return choices[0].name;
}

export function deviceDraftIds(activities, usedIds = []) {
  const used = new Set(usedIds);
  return (Array.isArray(activities) ? activities : [])
    .map((activity) => activity?.id)
    .filter((id) => typeof id === 'string' && id && !used.has(id));
}

export function deviceCopyForDraft(draft, activities) {
  const localId = draft?.legacyId || draft?.activityId;
  if (!localId || !Array.isArray(activities)) return null;
  return activities.find((item) => item.id === localId) ?? null;
}

export function localActivityFromTemplate(template, id) {
  if (!template || !Array.isArray(template.movements) || !id) return null;
  return {
    id,
    name: typeof template.title === 'string' ? template.title : '',
    movements: template.movements.map((movement) => {
      const sound = soundFromOutput(movement.output);
      return {
        id: movement.id,
        name: movement.id === 'rest' ? 'Rest' : (movement.name ?? ''),
        notes: Array.isArray(movement.output?.notes) ? movement.output.notes.slice(0, 6) : [],
        ...(sound ? { sound } : {}),
      };
    }),
    samples: [],
    cover: usableCover(template.cover),
    model: template.recognition?.model ?? null,
    strictness: template.recognition?.strictness ?? 'normal',
    volumeDb: template.audio?.volumeDb ?? -18,
    updatedAt: new Date().toISOString(),
  };
}

export function publishedPlayCopy(template, id, previous = null) {
  const next = localActivityFromTemplate(template, id);
  if (!next) return null;
  if (Array.isArray(previous?.samples) && previous.samples.length > 0) {
    next.samples = previous.samples;
  }
  return next;
}
