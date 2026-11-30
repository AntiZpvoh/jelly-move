import {
  asPublished,
  createDraft,
  draftFromPublished,
  validateDraft,
} from './profile.js';

const STORAGE_KEY = 'jelly-move.profiles.v1';

export function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
  };
}

function clone(value) {
  return structuredClone(value);
}

export function createProfileStore(storage, { now = () => new Date().toISOString(), key = STORAGE_KEY } = {}) {
  function read() {
    const raw = storage.getItem(key);
    if (!raw) return { profiles: [] };
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.profiles)) return { profiles: [] };
      return parsed;
    } catch {
      return { profiles: [] };
    }
  }

  function write(data) {
    try {
      storage.setItem(key, JSON.stringify(data));
    } catch {
      throw new Error('本地存储已满，草稿没有保存。');
    }
  }

  function find(data, profileId) {
    const record = data.profiles.find((item) => item.profileId === profileId);
    if (!record) throw new Error('找不到这个活动。');
    return record;
  }

  function stamp(record) {
    return record.draft?.updatedAt ?? record.published.at(-1)?.publishedAt ?? '';
  }

  return {
    list() {
      return read().profiles.map(clone).sort((a, b) => stamp(b).localeCompare(stamp(a)));
    },
    create(overrides = {}) {
      const data = read();
      const draft = createDraft({ ...overrides, updatedAt: now() });
      data.profiles.push({ profileId: draft.profileId, draft, published: [] });
      write(data);
      return clone(draft);
    },
    saveDraft(draft) {
      const result = validateDraft(draft, { forPublish: false });
      if (!result.ok) {
        const error = new Error(result.errors[0].message);
        error.errors = result.errors;
        throw error;
      }
      const data = read();
      const record = find(data, draft.profileId);
      const next = createDraft({ ...draft, updatedAt: now() });
      record.draft = next;
      write(data);
      return clone(next);
    },
    publish(draft, { labels, publishedAt = now() } = {}) {
      const result = validateDraft(draft, { labels, forPublish: true });
      if (!result.ok) {
        const error = new Error(result.errors[0].message);
        error.errors = result.errors;
        throw error;
      }
      const data = read();
      const record = find(data, draft.profileId);
      const version = (record.published.at(-1)?.version ?? 0) + 1;
      const snapshot = asPublished(draft, { version, labels, publishedAt });
      record.published.push(snapshot);
      record.draft = null;
      write(data);
      return clone(snapshot);
    },
    beginEdit(profileId) {
      const data = read();
      const record = find(data, profileId);
      if (!record.draft) {
        const source = record.published.at(-1);
        if (!source) throw new Error('没有可以修改的版本。');
        record.draft = draftFromPublished(source, now());
        write(data);
      }
      return clone(record.draft);
    },
    exportDraft(profileId) {
      const record = find(read(), profileId);
      if (!record.draft) throw new Error('没有可导出的草稿。');
      return clone(record.draft);
    },
    exportPublished(profileId) {
      const record = find(read(), profileId);
      const latest = record.published.at(-1);
      if (!latest) throw new Error('没有已发布的版本。');
      return clone(latest);
    },
    importProfiles(text) {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('这个文件不是 JSON。');
      }
      const items = Array.isArray(parsed) ? parsed : parsed?.profiles ?? [parsed];
      if (!Array.isArray(items) || items.length === 0 || items.some((item) => !item || typeof item !== 'object')) {
        throw new Error('这个文件里没有活动配置。');
      }
      const data = read();
      const created = items.map((item) => {
        const draft = createDraft({
          name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : '导入的活动',
          modelBaseUrl: typeof item.modelBaseUrl === 'string' ? item.modelBaseUrl : '',
          modelVersion: typeof item.modelVersion === 'string' && item.modelVersion.trim() ? item.modelVersion.trim() : 'v1',
          activationConfidence: item.activationConfidence,
          neutralConfidence: item.neutralConfidence,
          activationHoldMs: item.activationHoldMs,
          neutralHoldMs: item.neutralHoldMs,
          cooldownMs: item.cooldownMs,
          maxFrameGapMs: item.maxFrameGapMs,
          volumeDb: item.volumeDb,
          durationSeconds: item.durationSeconds,
          velocity: item.velocity,
          transposeSemitones: item.transposeSemitones,
          mapping: item.mapping,
          previewedClasses: [],
          therapistConfirmed: false,
          basedOnVersion: null,
          updatedAt: now(),
        });
        data.profiles.push({ profileId: draft.profileId, draft, published: [] });
        return draft;
      });
      write(data);
      return created.map(clone);
    },
  };
}
