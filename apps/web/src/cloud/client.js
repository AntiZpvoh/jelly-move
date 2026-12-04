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
    publishActivity(activityId, expectedDraftRevision, idempotencyKey) {
      return call(env, 'publish_activity', {
        activity_id: activityId,
        expected_draft_revision: expectedDraftRevision,
        license: 'CC-BY-4.0',
        idempotency_key: idempotencyKey,
      });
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
  };
}
