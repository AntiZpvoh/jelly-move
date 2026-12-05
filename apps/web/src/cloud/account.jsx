import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createActivityStore } from '../../../../src/activity-store.js';
import { accountDisplayName } from './account-name.js';
import { usableModel } from '../../../../src/body-model.js';
import { accountStorageKey, clearAccountOnLogout, cloudConfig, deviceDraftIds, forgetAccountLocalId, importBody, interpretDraftError, publishBody, readAccountLinks, rememberAccountLocalIds, removeAccountLink, writeAccountLink } from './drafts.js';
import { createDraftApi, getSupabase } from './client.js';
import { forgetUsed, usedLocalIds } from './used.js';

const AccountContext = createContext(null);
const profileNames = new Map();

function loadProfileName(supabase, userId) {
  if (!profileNames.has(userId)) {
    profileNames.set(userId, supabase
      .from('profiles')
      .select('display_name')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data, error }) => (error ? '' : data?.display_name ?? ''))
      .catch(() => ''));
  }
  return profileNames.get(userId);
}

function rememberAccountCopies(rows) {
  rememberAccountLocalIds(window.localStorage, (rows ?? []).flatMap((draft) => (
    [draft.legacyId, draft.activityId].filter(Boolean)
  )));
}

function toUser(session) {
  const user = session?.user;
  if (!user) return null;
  return {
    id: user.id,
    email: user.email ?? '',
    metadata: user.user_metadata ?? {},
    displayName: '',
  };
}

export function AccountProvider({ children }) {
  const config = cloudConfig(import.meta.env);
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!config.ok);
  const [drafts, setDrafts] = useState([]);
  const [draftsRequested, setDraftsRequested] = useState(false);
  const api = useMemo(() => createDraftApi(), []);

  useEffect(() => {
    if (!config.ok) return undefined;
    const supabase = getSupabase();
    let ignore = false;
    function show(session) {
      const next = toUser(session);
      setUser((current) => {
        if (!next) return null;
        if (current?.id === next.id) return current;
        return next;
      });
      if (!next) return;
      loadProfileName(supabase, next.id).then((profileName) => {
        if (ignore) return;
        const displayName = accountDisplayName(next.metadata, profileName);
        setUser((current) => {
          if (!current || current.id !== next.id || current.displayName === displayName) return current;
          return { ...current, displayName };
        });
      });
    }
    supabase.auth.getSession().then(({ data }) => {
      if (ignore) return;
      show(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (ignore) return;
      show(session);
      setReady(true);
    });
    return () => {
      ignore = true;
      data.subscription.unsubscribe();
    };
  }, [config.ok]);

  const userId = user?.id;
  const retainDrafts = useCallback(() => {
    setDraftsRequested(true);
  }, []);
  useEffect(() => {
    if (!userId) {
      setDrafts([]);
      return undefined;
    }
    if (!draftsRequested) return undefined;
    let ignore = false;
    api.listDrafts().then((rows) => {
      if (ignore) return;
      rememberAccountCopies(rows);
      setDrafts(rows);
      api.storePendingCovers().catch(() => {});
    }).catch(() => {
      if (!ignore) setDrafts([]);
    });
    return () => {
      ignore = true;
    };
  }, [api, draftsRequested, userId]);

  async function refreshDrafts() {
    if (!user) {
      setDrafts([]);
      return [];
    }
    const rows = await api.listDrafts();
    rememberAccountCopies(rows);
    setDrafts(rows);
    return rows;
  }

  async function unpublishActivity(activityId) {
    try {
      await api.unpublishActivity(activityId);
      await refreshDrafts();
      return { ok: true, message: 'Withdrawn from Explore. It is a private draft again.' };
    } catch (error) {
      return { ok: false, message: interpretDraftError(error).message };
    }
  }

  async function deleteDraft(activityId) {
    const draft = drafts.find((item) => item.activityId === activityId);
    try {
      await api.deleteDraft(activityId);
      if (user) {
        removeAccountLink(window.localStorage, user.id, {
          legacyId: draft?.legacyId,
          activityId,
        });
      }
      await refreshDrafts();
      return {
        ok: true,
        message: 'Deleted.',
      };
    } catch (error) {
      return { ok: false, message: interpretDraftError(error).message };
    }
  }

  async function publishDeviceActivity(activity, extras) {
    const known = drafts.find((draft) => draft.legacyId === activity.id || draft.activityId === activity.id);
    if (known?.copied || usableModel(activity?.priorModel)) {
      return { ok: false, conflict: false, message: 'This copy stays in your library.' };
    }
    const body = publishBody(activity, extras);
    if (!body.ok) return { ok: false, conflict: false, message: body.errors[0] };
    try {
      const saved = known
        ? await api.saveDraft(known.activityId, known.draftRevision, body.payload)
        : await api.importLegacy(activity.id, body.payload, crypto.randomUUID());
      const coverPath = await api.uploadCover(saved.activityId, activity.cover);
      const published = await api.publishActivity(
        saved.activityId,
        saved.draftRevision,
        crypto.randomUUID(),
        coverPath,
      );
      writeAccountLink(window.localStorage, user.id, {
        legacyId: activity.id,
        activityId: published.activityId,
        draftRevision: published.draftRevision,
      });
      await refreshDrafts();
      return {
        ok: true,
        conflict: false,
        activityId: published.activityId,
        versionId: published.versionId,
        message: 'Shared. Others can play the trained poses without teaching them again.',
      };
    } catch (error) {
      const interpreted = interpretDraftError(error);
      if (interpreted.conflict) {
        try {
          await refreshDrafts();
        } catch {
          // The warning still tells the person to reload.
        }
      }
      return { ok: false, ...interpreted };
    }
  }

  async function deleteAccount() {
    const id = user?.id;
    const publishedIds = drafts.map((draft) => draft.activityId).filter(Boolean);
    const store = createActivityStore(window.localStorage);
    const localIds = deviceDraftIds(store.list(), usedLocalIds(window.localStorage));
    try {
      await api.deleteAccount();
    } catch (error) {
      const message = interpretDraftError(error).message;
      return { ok: false, message: message === 'Sign in first.' ? message : 'The account could not be deleted.' };
    }
    for (const localId of localIds) {
      store.remove(localId);
      forgetAccountLocalId(window.localStorage, localId);
    }
    for (const activityId of publishedIds) forgetUsed(window.localStorage, activityId);
    if (id) window.localStorage.removeItem(accountStorageKey(id));
    setDrafts([]);
    setUser(null);
    try {
      await getSupabase()?.auth.signOut();
    } catch {
      // The account row is already gone.
    }
    return { ok: true, message: 'Account deleted.' };
  }

  async function signOut() {
    const id = user?.id;
    if (id) clearAccountOnLogout(window.localStorage, id);
    setDrafts([]);
    setUser(null);
    await getSupabase()?.auth.signOut();
  }

  async function saveDeviceActivity(activity) {
    const link = user ? readAccountLinks(window.localStorage, user.id)[activity.id] : null;
    const known = drafts.find((draft) => draft.legacyId === activity.id || draft.activityId === activity.id);
    const copied = Boolean(known?.copied) || Boolean(usableModel(activity?.priorModel));
    const body = importBody(activity, copied ? known?.payload : null);
    if (!body.ok) return { ok: false, conflict: false, message: body.errors[0] };
    const activityId = known?.activityId ?? link?.activityId;
    const revision = link?.draftRevision ?? known?.draftRevision;
    if (copied && (!activityId || !revision)) {
      return { ok: false, conflict: false, message: 'This copy could not be saved.' };
    }
    try {
      const result = copied || known
        ? await api.saveDraft(activityId, revision, body.payload)
        : await api.importLegacy(activity.id, body.payload, crypto.randomUUID());
      writeAccountLink(window.localStorage, user.id, {
        legacyId: activity.id,
        activityId: result.activityId,
        draftRevision: result.draftRevision,
      });
      await refreshDrafts();
      return {
        ok: true,
        conflict: false,
        message: 'Saved to your account. Captured poses stayed on this device.',
      };
    } catch (error) {
      const interpreted = interpretDraftError(error);
      if (interpreted.conflict) {
        try {
          await refreshDrafts();
        } catch {
          // The warning still tells the person to reload.
        }
      }
      return { ok: false, ...interpreted };
    }
  }

  const value = {
    ready,
    configured: config.ok,
    problem: config.ok ? '' : config.reason,
    user,
    drafts,
    refreshDrafts,
    retainDrafts,
    signOut,
    deleteAccount,
    saveDeviceActivity,
    publishDeviceActivity,
    deleteDraft,
    unpublishActivity,
  };

  return (
    <AccountContext.Provider value={value}>
      {children}
    </AccountContext.Provider>
  );
}

export function useAccount() {
  const value = useContext(AccountContext);
  if (!value) throw new Error('Account is unavailable.');
  return value;
}

export function useDraftLibrary() {
  const account = useAccount();
  useEffect(() => {
    account.retainDrafts();
  }, [account.retainDrafts]);
}
