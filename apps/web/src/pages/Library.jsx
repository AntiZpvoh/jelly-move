import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import * as Tone from 'tone';
import { canPlay, usableCover } from '../../../../src/activity.js';
import { createActivityStore } from '../../../../src/activity-store.js';
import { REST_ID, usableModel } from '../../../../src/body-model.js';
import { useAccount, useDraftLibrary } from '../cloud/account.jsx';
import { currentActivityName, forgetAccountLocalId, libraryEntries, localActivityFromTemplate, readAccountLocalIds } from '../cloud/drafts.js';
import { usedLocalIds } from '../cloud/used.js';
import { useAuthDialog } from '../cloud/auth-dialog.jsx';
import { Icon, IconButton } from '../components/Icon.jsx';
import { PublishSignIn } from '../components/PublishSignIn.jsx';
import { Screen } from '../components/Screen.jsx';
import { libraryDetail } from '../frame-status.js';
import { PATH } from '../paths.js';

const TONES = ['sand', 'gold', 'clay', 'mint'];

function store() {
  return createActivityStore(window.localStorage);
}

function coverTone(id) {
  let hash = 0;
  for (const char of String(id)) hash = (hash + char.charCodeAt(0)) % TONES.length;
  return TONES[hash];
}

function LibraryCover({ id, src }) {
  if (src) {
    return (
      <div className="cover cover-photo">
        <img src={src} alt="" />
      </div>
    );
  }
  return (
    <div className={`cover cover-${coverTone(id)}`} aria-hidden="true">
      <span className="library-mark"><Icon name="note" /></span>
    </div>
  );
}

function DeleteDraft({ card, error, busy, onCancel, onConfirm }) {
  const dialogRef = useRef(null);
  const closing = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (card && !dialog.open) dialog.showModal();
    if (!card && dialog.open) {
      closing.current = true;
      dialog.close();
      closing.current = false;
    }
    return () => {
      if (!dialog.open) return;
      closing.current = true;
      dialog.close();
    };
  }, [card]);

  function dismiss() {
    if (closing.current || busy) return;
    onCancel();
  }

  return (
    <dialog
      ref={dialogRef}
      className="notice-dialog"
      aria-labelledby="delete-draft-title"
      onClose={dismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <button type="button" className="notice-close" aria-label="Close" onClick={dismiss}>
        <Icon name="x" />
      </button>
      <h2 id="delete-draft-title">Delete this draft?</h2>
      <p>{card ? `“${card.title}” will be removed from your library.` : ''}</p>
      {error ? <p className="message" role="alert">{error}</p> : null}
      <div className="notice-actions">
        <IconButton className="secondary" onClick={dismiss}>Cancel</IconButton>
        <IconButton icon="trash" className="danger" onClick={onConfirm} disabled={busy}>
          {busy ? 'Deleting…' : 'Delete'}
        </IconButton>
      </div>
    </dialog>
  );
}

export function Library() {
  const navigate = useNavigate();
  const location = useLocation();
  const account = useAccount();
  useDraftLibrary();
  const { openAuth } = useAuthDialog();
  const [publishPrompt, setPublishPrompt] = useState(false);
  const [activities, setActivities] = useState(() => store().list());
  const [usedIds, setUsedIds] = useState(() => usedLocalIds(window.localStorage));
  const [accountLocalIds, setAccountLocalIds] = useState(() => readAccountLocalIds(window.localStorage));
  const [message, setMessage] = useState(location.state?.message ?? '');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    setActivities(store().list());
    setUsedIds(usedLocalIds(window.localStorage));
    setAccountLocalIds(readAccountLocalIds(window.localStorage));
  }, [location.key, account.user]);

  useEffect(() => {
    if (!account.user && filter === 'published') setFilter('all');
  }, [account.user, filter]);

  function refresh(text) {
    setActivities(store().list());
    setUsedIds(usedLocalIds(window.localStorage));
    setAccountLocalIds(readAccountLocalIds(window.localStorage));
    if (text !== undefined) setMessage(text);
  }

  function ensureLocal(draft) {
    const localId = draft.legacyId || draft.activityId;
    const existing = store().list().find((item) => item.id === localId);
    if (existing) return existing;
    const activity = localActivityFromTemplate(draft.payload, localId);
    if (!activity) return null;
    if (draft.copied && activity.model) activity.priorModel = activity.model;
    const saved = store().remember(activity);
    setActivities(store().list());
    return saved;
  }

  function openDraft(draft) {
    try {
      const local = ensureLocal(draft);
      if (!local) {
        setMessage('This draft could not be opened.');
        return;
      }
      navigate(PATH.studio(local.id));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'This draft could not be opened.');
    }
  }

  function dropLocal(card) {
    const ids = [card.localId, card.activity?.id, card.draft?.legacyId, card.draft?.activityId];
    for (const id of ids) {
      if (!id) continue;
      try {
        store().remove(id);
      } catch {
        // A full device store should not keep the card after the account draft is gone.
      }
      forgetAccountLocalId(window.localStorage, id);
    }
  }

  async function confirmDelete() {
    const card = deleteTarget;
    if (!card || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      if (card.draft) {
        const result = await account.deleteDraft(card.draft.activityId);
        if (!result.ok) {
          setDeleteError(result.message);
          return;
        }
      }
      dropLocal(card);
      setDeleteTarget(null);
      refresh('Deleted.');
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'This draft could not be deleted.');
    } finally {
      setDeleting(false);
    }
  }

  async function unpublish(draft) {
    const result = await account.unpublishActivity(draft.activityId);
    setMessage(result.message);
  }

  const needle = query.trim().toLowerCase();
  const cards = useMemo(() => libraryEntries({
    activities,
    drafts: account.drafts,
    signedIn: Boolean(account.user),
    usedIds,
    accountLocalIds,
  }).map((entry) => {
    const virtual = !entry.activity && entry.draft
      ? localActivityFromTemplate(entry.draft.payload, entry.draft.legacyId || entry.draft.activityId)
      : null;
    const subject = entry.activity ?? virtual;
    const ready = Boolean(subject && canPlay(subject));
    return {
      ...entry,
      id: entry.draft?.activityId ?? entry.activity.id,
      title: currentActivityName([
        entry.activity ? { name: entry.activity.name, updatedAt: entry.activity.updatedAt } : null,
        entry.draft ? { name: entry.draft.title, updatedAt: entry.draft.updatedAt } : null,
      ]),
      meta: entry.published ? 'Published' : 'Draft',
      text: entry.activity
        ? libraryDetail(entry.activity, REST_ID)
        : (ready
          ? 'Ready to play the trained poses.'
          : 'Teach the movements before playing.'),
      ready,
      copied: Boolean(entry.draft?.copied) || Boolean(usableModel(entry.activity?.priorModel)),
      localId: entry.activity?.id ?? null,
      cover: usableCover(entry.activity?.cover) || usableCover(entry.draft?.payload?.cover),
    };
  }), [account.drafts, account.user, accountLocalIds, activities, usedIds]);
  const filters = [
    ['all', 'All drafts'],
    ['ready', 'Ready to play'],
    ['learning', 'Still learning'],
    ...(account.user ? [['published', 'Published']] : []),
  ];
  const visible = cards.filter((card) => {
    const matchesFilter = filter === 'all'
      || (filter === 'ready' && card.ready)
      || (filter === 'learning' && !card.ready)
      || (filter === 'published' && card.published);
    const haystack = `${card.title} ${card.meta} ${card.text}`.toLowerCase();
    return matchesFilter && (!needle || haystack.includes(needle));
  });

  function openCard(card) {
    if (card.draft) {
      openDraft(card.draft);
      return;
    }
    navigate(PATH.studio(card.activity.id));
  }

  function playCard(card) {
    Tone.start()?.catch(() => {});
    if (card.localId) {
      navigate(PATH.play(card.localId));
      return;
    }
    const local = ensureLocal(card.draft);
    if (!local) {
      setMessage('This draft could not be opened.');
      return;
    }
    navigate(PATH.play(local.id));
  }

  function publishCard(card) {
    if (account.ready && account.configured && !account.user) {
      setPublishPrompt(true);
      return;
    }
    if (card.localId) {
      navigate(PATH.publish(card.localId));
      return;
    }
    try {
      const local = ensureLocal(card.draft);
      if (!local) {
        setMessage('This draft could not be opened.');
        return;
      }
      navigate(PATH.publish(local.id));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'This draft could not be opened.');
    }
  }

  return (
    <Screen
      title="My Library"
      lede={account.user
        ? 'Your drafts. Publish one to share its trained poses.'
        : 'Your drafts. Sign in to publish one.'}
      actions={(
        <IconButton icon="plus" onClick={() => navigate(PATH.studioNew)}>New activity</IconButton>
      )}
    >
      <PublishSignIn
        open={publishPrompt}
        onClose={() => setPublishPrompt(false)}
        onSignIn={() => {
          setPublishPrompt(false);
          openAuth();
        }}
      />
      <DeleteDraft
        card={deleteTarget}
        error={deleteError}
        busy={deleting}
        onCancel={() => {
          if (deleting) return;
          setDeleteTarget(null);
          setDeleteError('');
        }}
        onConfirm={confirmDelete}
      />
      <label className="search-field">
        <Icon name="search" />
        <span className="visually-hidden">Search activities</span>
        <input
          type="search"
          placeholder="Search activities, movements..."
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="chip-row" role="toolbar" aria-label="Activity filters">
        {filters.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className="chip"
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="hint explore-empty">
          {cards.length === 0
            ? (account.user
              ? 'No drafts yet. Create one, such as raising a hand while seated.'
              : 'No drafts on this device. Sign in to see the drafts in your account.')
            : (needle ? 'Nothing matches that search.' : 'Nothing matches that filter.')}
        </p>
      ) : (
        <ul className="discover-grid">
          {visible.map((card) => (
            <li className="discover-card" key={card.key}>
              <LibraryCover id={card.id} src={card.cover} />
              <div className="discover-copy">
                <h2>{card.title}</h2>
                <p>{card.text}</p>
                <div className="discover-foot">
                  <span>{card.meta}</span>
                  <div className="card-actions">
                    {card.ready ? (
                      <IconButton icon="play" onClick={() => playCard(card)}>Play</IconButton>
                    ) : null}
                    {card.ready && !card.published && !card.copied ? (
                      <IconButton icon="share" className="secondary" onClick={() => publishCard(card)}>Publish</IconButton>
                    ) : null}
                    {card.published ? (
                      <IconButton icon="stop" className="secondary" onClick={() => unpublish(card.draft)}>Withdraw</IconButton>
                    ) : null}
                    <IconButton
                      icon="pencil"
                      className={card.ready ? 'secondary' : ''}
                      onClick={() => openCard(card)}
                    >
                      Edit
                    </IconButton>
                    <IconButton
                      icon="trash"
                      className="danger"
                      onClick={() => {
                        setDeleteError('');
                        setDeleteTarget(card);
                      }}
                    >
                      Delete
                    </IconButton>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="message" role="status">{message}</p>
    </Screen>
  );
}
