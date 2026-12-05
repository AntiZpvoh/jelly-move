import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { canPlay, coverSrc, usableCover } from '../../../../src/activity.js';
import { createActivityStore } from '../../../../src/activity-store.js';
import { REST_ID, usableModel } from '../../../../src/body-model.js';
import { playbackOptions } from '../../../../src/audio.js';
import { musicConfig } from '../../../../src/config.js';
import { createAudioSlot } from '../audio-slot.js';
import { useAccount } from '../cloud/account.jsx';
import { useAuthDialog } from '../cloud/auth-dialog.jsx';
import { createDraftApi } from '../cloud/client.js';
import { cloudConfig, importBody, localActivityFromTemplate, publishedPlayCopy, writeAccountLink } from '../cloud/drafts.js';
import { readUsedActivity, readUsedMap, rememberUsedActivity } from '../cloud/used.js';
import { Icon, IconButton } from '../components/Icon.jsx';
import { PATH } from '../paths.js';

const TAG_LABELS = {
  'upper-limb': 'Upper limb',
  'lower-limb': 'Lower limb',
  seated: 'Seated',
  standing: 'Standing',
};

const GOAL_LABELS = {
  'active-participation': 'Active participation',
  'range-of-motion': 'Range of motion',
};

function labels(ids, names) {
  return (Array.isArray(ids) ? ids : []).map((id) => names[id]).filter(Boolean);
}

function soundLabel(notes) {
  if (!Array.isArray(notes)) return '';
  return notes.filter((note) => typeof note === 'string' && note).join(' ');
}

function store() {
  return createActivityStore(window.localStorage);
}

export function ActivityDetail() {
  const { activityId, versionId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const dialogRef = useRef(null);
  const leaving = useRef(false);
  const account = useAccount();
  const { openAuth } = useAuthDialog();
  const api = useMemo(() => createDraftApi(), []);
  const audioRef = useRef(null);
  const [detail, setDetail] = useState(null);
  const [status, setStatus] = useState('Loading this activity.');
  const [message, setMessage] = useState(location.state?.message ?? '');
  const [saved, setSaved] = useState(false);
  const [copying, setCopying] = useState(false);
  const cloud = cloudConfig(import.meta.env);

  useEffect(() => {
    leaving.current = false;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      leaving.current = true;
    };
  }, []);

  useEffect(() => {
    document.title = `Jelly Move · ${detail?.payload?.title || 'Activity'}`;
  }, [detail]);

  function dismiss() {
    if (leaving.current) return;
    leaving.current = true;
    navigate({ pathname: PATH.explore, search: location.search }, { replace: true });
  }

  useEffect(() => {
    const slot = createAudioSlot();
    audioRef.current = slot;
    return () => {
      audioRef.current = null;
      slot.dispose();
    };
  }, []);

  useEffect(() => {
    let ignore = false;
    setStatus('Loading this activity.');
    api.getDetail(activityId, versionId ?? null).then((row) => {
      if (ignore) return;
      setDetail(row);
      setStatus(row ? '' : 'This activity could not be found.');
    }).catch(() => {
      if (ignore) return;
      setDetail(null);
      setStatus('This activity could not be loaded.');
    });
    return () => {
      ignore = true;
    };
  }, [activityId, api, versionId]);

  useEffect(() => {
    if (!account.user || !activityId) return undefined;
    let ignore = false;
    api.listBookmarkIds().then((rows) => {
      if (!ignore) setSaved((rows ?? []).some((row) => row.activity_id === activityId));
    }).catch(() => {
      if (!ignore) setSaved(false);
    });
    return () => {
      ignore = true;
    };
  }, [account.user?.id, activityId, api]);

  async function listen(movement) {
    const audio = await audioRef.current?.load();
    if (!audio) {
      setMessage('Sound is not ready. Press Listen again.');
      return;
    }
    try {
      audio.stopAll();
      await audio.unlock();
      audio.setVolume(detail?.payload?.audio?.volumeDb ?? musicConfig.volumeDb);
      const planned = playbackOptions({
        notes: movement.output?.notes ?? [],
        sound: {
          instrumentId: movement.output?.instrument,
          style: movement.output?.style,
          chord: movement.output?.chord,
          direction: movement.output?.direction,
          intervalMs: movement.output?.intervalMs,
          durationSeconds: movement.output?.durationSeconds,
          velocity: movement.output?.velocity,
        },
      });
      await audio.prepare(planned.options.instrumentId);
      const outcome = audio.play(planned.notes, planned.options);
      if (!outcome.played) setMessage('Nothing played. Press Listen again.');
    } catch {
      setMessage('Sound is not ready. Press Listen again.');
    }
  }

  function useHere() {
    if (!detail?.payload) return;
    const map = readUsedMap(window.localStorage);
    const existingId = map[detail.activityId];
    const existing = existingId
      ? (store().list().find((item) => item.id === existingId) ?? readUsedActivity(window.localStorage, existingId))
      : null;
    const activity = publishedPlayCopy(detail.payload, existing?.id || crypto.randomUUID(), existing);
    const shared = publishedPlayCopy(detail.payload, activity?.id);
    if (!activity || !shared || !canPlay(activity)) {
      setMessage('This activity could not be played.');
      return;
    }
    try {
      if (existing && store().list().some((item) => item.id === existing.id)) {
        store().save(activity);
      }
      rememberUsedActivity(window.localStorage, detail.activityId, shared);
      navigate(PATH.play(activity.id));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'This activity could not be opened.');
    }
  }

  async function share() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setMessage('Link copied.');
    } catch {
      setMessage(window.location.href);
    }
  }

  async function coverFromPath(path) {
    const src = coverSrc(path, cloud.ok ? cloud.url : '');
    if (!src || src.startsWith('data:')) return src;
    try {
      const response = await fetch(src);
      if (!response.ok) return '';
      const blob = await response.blob();
      if (!/^image\/(jpeg|png|webp)$/.test(blob.type)) return '';
      const dataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => resolve('');
        reader.readAsDataURL(blob);
      });
      return dataUrl;
    } catch {
      return '';
    }
  }

  async function saveCopy() {
    if (!detail?.payload || copying || detail.owned) return;
    if (!account.configured) {
      setMessage('Cloud saving is not set up on this copy.');
      return;
    }
    if (!account.user) {
      openAuth();
      return;
    }
    setCopying(true);
    setMessage('');
    const localId = crypto.randomUUID();
    try {
      const copied = await api.copyPublicActivity(detail.activityId, localId, crypto.randomUUID());
      const cover = usableCover(await coverFromPath(detail.coverPath));
      const made = localActivityFromTemplate({
        ...detail.payload,
        ...(cover ? { cover } : {}),
      }, localId);
      const model = usableModel(made?.model);
      if (!made || !model) {
        setMessage('This activity could not be saved.');
        return;
      }
      const activity = { ...made, model, priorModel: model };
      store().remember(activity);
      writeAccountLink(window.localStorage, account.user.id, {
        legacyId: localId,
        activityId: copied.activityId,
        draftRevision: copied.draftRevision,
      });
      if (cover) {
        const body = importBody(activity, detail.payload);
        if (body.ok) {
          const savedDraft = await api.saveDraft(copied.activityId, copied.draftRevision, body.payload);
          writeAccountLink(window.localStorage, account.user.id, {
            legacyId: localId,
            activityId: savedDraft.activityId,
            draftRevision: savedDraft.draftRevision,
          });
        }
      }
      await account.refreshDrafts();
      navigate(PATH.studio(localId));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'This activity could not be saved.');
    } finally {
      setCopying(false);
    }
  }

  async function toggleSaved() {
    if (!account.user || !detail) {
      openAuth();
      return;
    }
    const next = !saved;
    setSaved(next);
    try {
      await api.setBookmark(detail.activityId, next);
    } catch (error) {
      setSaved(!next);
      setMessage(error instanceof Error ? error.message : 'This could not be saved.');
    }
  }

  const payload = detail?.payload;
  const movements = (Array.isArray(payload?.movements) ? payload.movements : [])
    .filter((movement) => movement?.id !== REST_ID);
  const tags = labels(payload?.tags, TAG_LABELS);
  const goals = labels(payload?.suggestedGoals, GOAL_LABELS);
  const instructions = typeof payload?.instructions === 'string' ? payload.instructions.trim() : '';
  const description = typeof payload?.description === 'string' ? payload.description.trim() : '';
  const cover = coverSrc(detail?.coverPath, cloud.ok ? cloud.url : '');

  return (
    <dialog
      ref={dialogRef}
      className="shared-dialog"
      aria-labelledby={detail ? 'shared-title' : undefined}
      aria-label={detail ? undefined : 'Activity'}
      onClose={dismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div className="shared-window">
        <button type="button" className="shared-close" aria-label="Close" onClick={dismiss}><Icon name="x" /></button>
        {status ? <p className="hint">{status}</p> : null}
        {detail ? (
        <article className="shared">
          {cover ? (
            <div className="shared-cover cover cover-photo">
              <img src={cover} alt="" />
            </div>
          ) : (
            <div className="shared-cover cover cover-mint" aria-hidden="true">
              <span className="library-mark"><Icon name="note" /></span>
            </div>
          )}
          <h1 id="shared-title">{payload.title || 'Activity'}</h1>
          <p className="shared-by">
            <Icon name="person" />
            <strong>{detail.authorDisplay}</strong>
          </p>
          <p className="shared-version">{`Version ${detail.versionNumber} · CC BY 4.0`}</p>
          {tags.length > 0 ? (
            <ul className="shared-tags">
              {tags.map((tag) => <li key={tag}>{tag}</li>)}
            </ul>
          ) : null}
          {description ? <p className="shared-lead">{description}</p> : null}
          <div className="shared-actions">
            <IconButton className="shared-use" icon="person" onClick={useHere}>Use activity</IconButton>
            {detail.owned ? null : (
              <IconButton className="secondary shared-keep" icon="library" disabled={copying} onClick={saveCopy}>
                {copying ? 'Saving…' : 'Save to my library'}
              </IconButton>
            )}
            <button
              type="button"
              className="shared-icon"
              aria-pressed={saved}
              aria-label={saved ? 'Saved' : 'Save'}
              onClick={toggleSaved}
            >
              <Icon name="heart" />
            </button>
            <button type="button" className="shared-icon" aria-label="Share" onClick={share}>
              <Icon name="share" />
            </button>
          </div>
          {movements.length > 0 ? (
            <section className="shared-section">
              <h2>Movement and music</h2>
              <ul className="shared-moves">
                {movements.map((movement) => {
                  const notes = soundLabel(movement.output?.notes);
                  return (
                    <li className="shared-move" key={movement.id}>
                      <span className="shared-mark" aria-hidden="true"><Icon name="person" /></span>
                      <div>
                        <h3>{movement.name || 'Movement'}</h3>
                        {movement.instruction ? <p>{movement.instruction}</p> : null}
                      </div>
                      {notes ? (
                        <button type="button" className="shared-sound" onClick={() => listen(movement)}>
                          {notes}
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          {goals.length > 0 ? (
            <section className="shared-section">
              <h2>Suggested goals</h2>
              <p>{goals.join(', ')}.</p>
            </section>
          ) : null}
          {instructions ? (
            <section className="shared-section">
              <h2>Session instructions</h2>
              <p>{instructions}</p>
            </section>
          ) : null}
        </article>
        ) : null}
        <p className="message" role="status">{message}</p>
      </div>
    </dialog>
  );
}
