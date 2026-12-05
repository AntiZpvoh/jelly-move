import { createClient } from '@supabase/supabase-js';
import { cloudConfig, mapDraft } from './drafts.js';

let client;

export function getSupabase(env = import.meta.env) {
  const config = cloudConfig(env);
  if (!config.ok) return null;
  if (!client) {
    client = createClient(config.url, config.key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return client;
}

async function call(env, name, args) {
  const supabase = getSupabase(env);
  if (!supabase) throw new Error('Cloud saving is not set up on this copy.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}

function coverBytes(dataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl ?? ''));
  if (!match) return null;
  const type = match[1];
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpeg';
  return { type, ext, bytes };
}

async function putCover(env, activityId, dataUrl) {
  const file = coverBytes(dataUrl);
  const id = String(activityId ?? '').toLowerCase();
  if (!file || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const supabase = getSupabase(env);
  if (!supabase) throw new Error('Cloud saving is not set up on this copy.');
  const path = `${id}/${crypto.randomUUID().toLowerCase()}.${file.ext}`;
  const { error } = await supabase.storage.from('covers').upload(path, file.bytes, {
    contentType: file.type,
    upsert: false,
  });
  if (error) throw new Error('The cover picture could not be stored.');
  return path;
}

export function createDraftApi(env = import.meta.env) {
  return {
    configured: cloudConfig(env),
    async listDrafts() {
      const rows = await call(env, 'list_my_drafts', {});
      return (rows ?? []).map(mapDraft);
    },
    importLegacy(legacyId, payload, idempotencyKey) {
      return call(env, 'import_legacy', {
        legacy_id: legacyId,
        payload,
        idempotency_key: idempotencyKey,
      });
    },
    copyPublicActivity(activityId, legacyId, idempotencyKey) {
      return call(env, 'copy_public_activity', {
        activity_id: activityId,
        legacy_id: legacyId,
        idempotency_key: idempotencyKey,
      });
    },
    saveDraft(activityId, expectedDraftRevision, payload) {
      return call(env, 'save_draft', {
        activity_id: activityId,
        expected_draft_revision: expectedDraftRevision,
        payload,
      });
    },
    deleteDraft(activityId) {
      return call(env, 'delete_draft', { activity_id: activityId });
    },
    deleteAccount() {
      return call(env, 'delete_account', {});
    },
    unpublishActivity(activityId) {
      return call(env, 'unpublish_activity', { activity_id: activityId });
    },
    publishActivity(activityId, expectedDraftRevision, idempotencyKey, coverPath = null) {
      return call(env, 'publish_activity', {
        activity_id: activityId,
        expected_draft_revision: expectedDraftRevision,
        license: 'CC-BY-4.0',
        idempotency_key: idempotencyKey,
        cover_path: coverPath,
      });
    },
    uploadCover(activityId, dataUrl) {
      return putCover(env, activityId, dataUrl);
    },
    async storePendingCovers() {
      const rows = await call(env, 'list_covers_pending', {});
      for (const row of rows ?? []) {
        const path = await putCover(env, row.activity_id, row.cover);
        if (!path) continue;
        await call(env, 'attach_activity_cover', {
          version_id: row.version_id,
          cover_path: path,
        });
      }
    },
    listPublic(query = '', filter = 'all') {
      return call(env, 'list_public_activities', { query, filter });
    },
    getDetail(activityId, versionId = null) {
      return call(env, 'get_activity_detail', {
        activity_id: activityId,
        version_id: versionId,
      });
    },
    setBookmark(activityId, saved) {
      return call(env, 'set_bookmark', { activity_id: activityId, saved });
    },
    listBookmarks() {
      return call(env, 'list_my_bookmarks', {});
    },
    listBookmarkIds() {
      return call(env, 'list_my_bookmark_ids', {});
    },
  };
}
