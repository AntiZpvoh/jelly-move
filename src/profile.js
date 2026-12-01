import { musicConfig, triggerConfig } from './config.js';
import { DEFAULT_MAPPING, noteToMidi } from './mapping.js';
import { classTitle } from './ui.js';

const SILENT = new Set(['Neutral', 'Other']);

const NUMBER_FIELDS = [
  ['activationConfidence', 0.5, 0.99, '动作置信度', false],
  ['neutralConfidence', 0.5, 0.99, '休息置信度', false],
  ['activationHoldMs', 50, 2000, '动作稳定时间（毫秒）', true],
  ['neutralHoldMs', 50, 2000, '休息稳定时间（毫秒）', true],
  ['cooldownMs', 0, 5000, '冷却时间（毫秒）', true],
  ['maxFrameGapMs', 100, 2000, '画面中断时间（毫秒）', true],
  ['volumeDb', -40, 0, '音量（dB）', false],
  ['durationSeconds', 0.1, 2, '时值（秒）', false],
  ['velocity', 0.05, 1, '力度', false],
  ['transposeSemitones', -12, 12, '移调（半音）', true],
];

export function sanitizeMapping(mapping) {
  const result = {};
  if (!mapping || typeof mapping !== 'object') return result;
  for (const [key, value] of Object.entries(mapping)) {
    const name = key.trim();
    if (!name) continue;
    const notes = Array.isArray(value)
      ? value.filter((note) => typeof note === 'string' && note.trim()).map((note) => note.trim())
      : [];
    result[name] = notes;
  }
  return result;
}

export function parseNotes(text) {
  return String(text ?? '').trim().split(/[\s,]+/).filter(Boolean);
}

export function createDraft(overrides = {}) {
  return {
    profileId: overrides.profileId || crypto.randomUUID(),
    name: overrides.name ?? '上肢音乐活动',
    status: 'draft',
    basedOnVersion: overrides.basedOnVersion ?? null,
    neutralClass: 'Neutral',
    modelBaseUrl: overrides.modelBaseUrl ?? '/models/mvp1/right-left/',
    modelVersion: overrides.modelVersion ?? 'v1',
    activationConfidence: overrides.activationConfidence ?? triggerConfig.activationConfidence,
    neutralConfidence: overrides.neutralConfidence ?? triggerConfig.neutralConfidence,
    activationHoldMs: overrides.activationHoldMs ?? triggerConfig.activationHoldMs,
    neutralHoldMs: overrides.neutralHoldMs ?? triggerConfig.neutralHoldMs,
    cooldownMs: overrides.cooldownMs ?? triggerConfig.cooldownMs,
    maxFrameGapMs: overrides.maxFrameGapMs ?? triggerConfig.maxFrameGapMs,
    volumeDb: overrides.volumeDb ?? musicConfig.volumeDb,
    durationSeconds: overrides.durationSeconds ?? musicConfig.durationSeconds,
    velocity: overrides.velocity ?? musicConfig.velocity,
    transposeSemitones: overrides.transposeSemitones ?? musicConfig.transposeSemitones,
    mapping: overrides.mapping ? sanitizeMapping(overrides.mapping) : sanitizeMapping(DEFAULT_MAPPING),
    previewedClasses: Array.isArray(overrides.previewedClasses)
      ? overrides.previewedClasses.filter((name) => typeof name === 'string')
      : [],
    therapistConfirmed: overrides.therapistConfirmed === true,
    updatedAt: overrides.updatedAt ?? new Date().toISOString(),
  };
}

export function draftFromPublished(published, updatedAt = new Date().toISOString()) {
  return createDraft({
    profileId: published.profileId,
    name: published.name,
    basedOnVersion: published.version,
    modelBaseUrl: published.modelBaseUrl,
    modelVersion: published.modelVersion,
    activationConfidence: published.activationConfidence,
    neutralConfidence: published.neutralConfidence,
    activationHoldMs: published.activationHoldMs,
    neutralHoldMs: published.neutralHoldMs,
    cooldownMs: published.cooldownMs,
    maxFrameGapMs: published.maxFrameGapMs,
    volumeDb: published.volumeDb,
    durationSeconds: published.durationSeconds,
    velocity: published.velocity,
    transposeSemitones: published.transposeSemitones ?? 0,
    mapping: published.mapping,
    previewedClasses: [],
    therapistConfirmed: false,
    updatedAt,
  });
}

export function asPublished(draft, { version, labels, publishedAt }) {
  return {
    profileId: draft.profileId,
    name: String(draft.name ?? '').trim(),
    version,
    status: 'published',
    modelVersion: draft.modelVersion || 'v1',
    neutralClass: 'Neutral',
    modelBaseUrl: String(draft.modelBaseUrl ?? '').trim(),
    activationConfidence: draft.activationConfidence,
    neutralConfidence: draft.neutralConfidence,
    activationHoldMs: draft.activationHoldMs,
    neutralHoldMs: draft.neutralHoldMs,
    cooldownMs: draft.cooldownMs,
    maxFrameGapMs: draft.maxFrameGapMs,
    volumeDb: draft.volumeDb,
    durationSeconds: draft.durationSeconds,
    velocity: draft.velocity,
    transposeSemitones: draft.transposeSemitones,
    mapping: sanitizeMapping(draft.mapping),
    modelLabels: Array.isArray(labels) ? labels.slice() : [],
    publishedAt,
  };
}

export function triggerSettings(profile) {
  return {
    neutralClass: 'Neutral',
    activationConfidence: profile.activationConfidence,
    neutralConfidence: profile.neutralConfidence,
    activationHoldMs: profile.activationHoldMs,
    neutralHoldMs: profile.neutralHoldMs,
    cooldownMs: profile.cooldownMs,
    maxFrameGapMs: profile.maxFrameGapMs,
  };
}

export function musicSettings(profile) {
  return {
    volumeDb: profile.volumeDb,
    durationSeconds: profile.durationSeconds,
    velocity: profile.velocity,
    transposeSemitones: profile.transposeSemitones,
  };
}

export function formalSessionSource(profile) {
  if (!profile || profile.status !== 'published' || !Number.isInteger(profile.version)) return null;
  return structuredClone(profile);
}

export function clientEntry(records) {
  const activities = [];
  for (const record of records ?? []) {
    for (const version of record.published ?? []) {
      const source = formalSessionSource(version);
      if (source) activities.push(source);
    }
  }
  if (activities.length === 0) {
    return {
      startInference: false,
      activities,
      message: '还没有已发布的活动。请先在设计里完成并发布。这里不会打开摄像头。',
    };
  }
  return {
    startInference: false,
    activities,
    message: '这些是已固定的发布版本。客户正式活动在下一步才会打开，这里不会开始推理。',
  };
}

function modelAddressOk(value) {
  const text = String(value ?? '').trim();
  if (!text) return false;
  if (text.startsWith('/')) return true;
  return /^https?:\/\//i.test(text);
}

export function validateDraft(draft, { labels = null, forPublish = false } = {}) {
  const errors = [];
  const name = String(draft?.name ?? '').trim();
  if (!name) errors.push({ field: 'name', message: '请填写活动名称。' });
  else if (name.length > 80) errors.push({ field: 'name', message: '活动名称请控制在 80 个字以内。' });

  for (const [field, min, max, label, integer] of NUMBER_FIELDS) {
    const value = draft?.[field];
    const inRange = typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
    const whole = !integer || Number.isInteger(value);
    if (!inRange || !whole) {
      const message = integer
        ? `${label}需要是 ${min} 到 ${max} 之间的整数。`
        : `${label}需要在 ${min} 到 ${max} 之间。`;
      errors.push({ field, message });
    }
  }

  const mapping = sanitizeMapping(draft?.mapping);
  for (const [className, notes] of Object.entries(mapping)) {
    if (SILENT.has(className)) {
      errors.push({ field: className, message: `${classTitle(className)}保持无声，不能写音符。` });
      continue;
    }
    if (notes.length > 6) {
      errors.push({ field: className, message: `${classTitle(className)}最多六个音。` });
    }
    if (notes.some((note) => noteToMidi(note) == null)) {
      errors.push({ field: className, message: `${classTitle(className)}的音符无效。请写成 C4 或 C4 E4 G4。` });
    }
    if (forPublish && notes.length === 0) {
      errors.push({ field: className, message: `请为${classTitle(className)}填写音符。` });
    }
  }

  if (forPublish) {
    const playable = Object.keys(mapping).filter((className) => !SILENT.has(className) && mapping[className].length > 0);
    if (playable.length === 0) {
      errors.push({ field: 'mapping', message: '至少启用一个动作。' });
    }
    if (!modelAddressOk(draft?.modelBaseUrl)) {
      errors.push({ field: 'modelBaseUrl', message: '请填写可再次打开的模型地址。本地文件只能用于这次试奏。' });
    }
    if (labels == null) {
      // The caller has not read the model yet. Publish itself always passes labels.
    } else if (!Array.isArray(labels) || labels.length === 0) {
      errors.push({ field: 'model', message: '还没有读到模型类别。请确认模型地址可以打开。' });
    } else if (new Set(labels).size !== labels.length) {
      errors.push({ field: 'model', message: '模型类别有重复，不能发布。' });
    } else if (!labels.includes('Neutral')) {
      errors.push({ field: 'model', message: '模型里没有 Neutral，不能发布。' });
    } else {
      for (const className of Object.keys(mapping)) {
        if (SILENT.has(className)) continue;
        if (!labels.includes(className)) {
          errors.push({ field: className, message: `${classTitle(className)}（${className}）不在这个模型里。` });
        }
      }
    }
    const previewed = new Set(draft?.previewedClasses ?? []);
    const unheard = Object.keys(mapping).filter((className) => !SILENT.has(className) && mapping[className].length > 0 && !previewed.has(className));
    if (unheard.length > 0) {
      errors.push({ field: 'preview', message: `请先试听：${unheard.map(classTitle).join('、')}。` });
    }
    if (draft?.therapistConfirmed !== true) {
      errors.push({ field: 'confirmed', message: '请确认休息姿势和启用的动作已经试奏通过。' });
    }
  }

  return { ok: errors.length === 0, errors };
}
