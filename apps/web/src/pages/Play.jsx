import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { playbackDecision } from '@jelly-move/activity-runtime';
import { canPlay, displayName } from '../../../../src/activity.js';
import { createActivityStore } from '../../../../src/activity-store.js';
import {
  ACCEPTANCE,
  REST_ID,
  acceptedPose,
  activeModel,
  featuresFromPose,
} from '../../../../src/body-model.js';
import { playbackOptions } from '../../../../src/audio.js';
import { musicConfig, triggerConfig } from '../../../../src/config.js';
import { paintPreview, PoseSession } from '../../../../src/pose.js';
import { createTrigger } from '../../../../src/trigger.js';
import banner from '../../../../statics/banner.webp';
import { createAudioSlot } from '../audio-slot.js';
import { useAccount, useDraftLibrary } from '../cloud/account.jsx';
import { ACCOUNT_PREFIX, currentActivityName } from '../cloud/drafts.js';
import { readUsedActivity, readUsedMap, rememberUsedActivity } from '../cloud/used.js';
import { Icon, IconButton } from '../components/Icon.jsx';
import { createFrameLoop } from '../frame-loop.js';
import { playView } from '../frame-status.js';
import { createLensOwner, lensError } from '../lens-owner.js';
import { PATH } from '../paths.js';

function triggerFor(activity) {
  const bar = ACCEPTANCE[activity.strictness] ?? ACCEPTANCE.normal;
  const mapping = {};
  for (const movement of activity.movements) {
    if (movement.id === REST_ID) continue;
    mapping[movement.id] = [...movement.notes];
  }
  return createTrigger({
    ...triggerConfig,
    neutralClass: REST_ID,
    activationConfidence: bar,
    neutralConfidence: bar,
  }, mapping);
}

function linkedDeviceId(storage, publishedId) {
  if (!publishedId || typeof storage?.length !== 'number') return '';
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith(ACCOUNT_PREFIX)) continue;
    try {
      const links = JSON.parse(storage.getItem(key) ?? '{}');
      for (const [legacyId, link] of Object.entries(links ?? {})) {
        if (link?.activityId === publishedId) return legacyId;
      }
    } catch {
      // A broken account record does not hide the name already on this copy.
    }
  }
  return '';
}

function playedName(played, drafts) {
  const storage = window.localStorage;
  const activities = createActivityStore(storage).list();
  const usedMap = readUsedMap(storage);
  const publishedId = Object.keys(usedMap).find((key) => usedMap[key] === played?.id);
  const draft = (drafts ?? []).find((item) => (
    item.legacyId === played?.id
    || item.activityId === played?.id
    || item.activityId === publishedId
  ));
  const deviceId = draft?.legacyId || linkedDeviceId(storage, publishedId);
  const device = activities.find((item) => item.id === played?.id)
    ?? activities.find((item) => item.id === deviceId);
  return currentActivityName([
    device ? { name: device.name, updatedAt: device.updatedAt } : null,
    draft ? { name: draft.title, updatedAt: draft.updatedAt } : null,
    played ? { name: played.name, updatedAt: played.updatedAt } : null,
  ]);
}

export function Play() {
  const { localId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const account = useAccount();
  useDraftLibrary();
  const [activity, setActivity] = useState(null);
  const [fromUsed, setFromUsed] = useState(false);
  const [missing, setMissing] = useState(false);
  const [blocked, setBlocked] = useState('');
  const [cue, setCue] = useState('Return to your resting position');
  const [tone, setTone] = useState('idle');
  const [detail, setDetail] = useState('Then do a movement.');
  const [note, setNote] = useState('');
  const [wave, setWave] = useState(false);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [summary, setSummary] = useState(null);
  const activityRef = useRef(null);
  const pausedRef = useRef(false);
  const endedRef = useRef(false);
  const triggerRef = useRef(null);
  const modelRef = useRef(null);
  const audioRef = useRef(null);
  const ownerRef = useRef(null);
  const countsRef = useRef(new Map());
  const canvasRef = useRef(null);
  const loopStop = useRef(() => {});
  const openRef = useRef(() => {});

  useEffect(() => {
    const drafts = createActivityStore(window.localStorage).list();
    const found = drafts.find((item) => item.id === localId)
      ?? readUsedActivity(window.localStorage, localId);
    setFromUsed(Boolean(found) && !drafts.some((item) => item.id === localId));
    if (!found) {
      setMissing(true);
      return undefined;
    }
    const snapshot = structuredClone(found);
    activityRef.current = snapshot;
    setActivity(snapshot);
    if (!canPlay(snapshot)) setBlocked('Finish this activity before playing.');
    return undefined;
  }, [localId, location.key]);

  const title = activity ? playedName(activity, account.drafts) : '';

  useEffect(() => {
    if (!title || !activity || activity.name === title) {
      if (title) document.title = `Jelly Move · ${title}`;
      return undefined;
    }
    document.title = `Jelly Move · ${title}`;
    if (fromUsed) {
      const map = readUsedMap(window.localStorage);
      const publishedId = Object.keys(map).find((key) => map[key] === activity.id);
      const stored = readUsedActivity(window.localStorage, activity.id);
      if (publishedId && stored && stored.name !== title) {
        rememberUsedActivity(window.localStorage, publishedId, { ...stored, name: title });
      }
      return undefined;
    }
    try {
      const deviceStore = createActivityStore(window.localStorage);
      const device = deviceStore.list().find((item) => item.id === activity.id);
      if (device && device.name !== title) deviceStore.save({ ...device, name: title });
    } catch {
      // The name on screen still comes from the newer saved copy.
    }
    return undefined;
  }, [activity, fromUsed, title]);

  useEffect(() => {
    if (!activity || blocked) return undefined;
    const learned = activeModel(activity);
    const model = learned.model;
    if (!model) {
      setBlocked('Finish this activity before playing.');
      return undefined;
    }
    modelRef.current = model;
    const session = new PoseSession();
    session.load().catch(() => {});
    const owner = createLensOwner(session);
    const audio = createAudioSlot();
    ownerRef.current = owner;
    audioRef.current = audio;
    let stopped = false;
    countsRef.current = new Map();
    triggerRef.current = triggerFor(activity);

    function stopLoop() {
      loopStop.current();
      loopStop.current = () => {};
    }

    function startLoop(token) {
      stopLoop();
      const stop = createFrameLoop({
        session,
        token,
        isCurrent: (value) => owner.isCurrent(value),
        paint: (frame) => {
          if (canvasRef.current) paintPreview(canvasRef.current, frame);
        },
        infer: () => session.hasTracker(),
        onError: (error) => {
          stopLoop();
          owner.close();
          setCue('The camera did not open.');
          setTone('wait');
          setDetail(lensError(error));
        },
        onFrame: (frame, idle, now) => {
          if (!session.hasTracker()) return;
          if (pausedRef.current || endedRef.current) return;
          const vector = frame.waiting ? null : featuresFromPose(frame.pose);
          const current = activityRef.current;
          const result = vector
            ? acceptedPose(vector, modelRef.current, current.strictness)
            : { id: null, confidence: 0 };
          const predictions = result.id
            ? [{ className: result.id, probability: result.confidence }]
            : [];
          const outcome = triggerRef.current.processFrame(predictions, Boolean(vector), now, idle);
          const movement = current.movements.find((item) => item.id === outcome.emitted?.className);
          const notes = movement?.notes ?? [];
          let decision = null;
          if (outcome.emitted) {
            const planned = playbackOptions(movement);
            const played = audio.current()?.play(planned.notes, planned.options)
              ?? { played: false, reason: 'unready' };
            decision = playbackDecision(played);
            if (decision.count) {
              const id = outcome.emitted.className;
              countsRef.current.set(id, (countsRef.current.get(id) ?? 0) + 1);
            }
          }
          const view = playView({ vector, outcome, decision, notes });
          if (view.keep) return;
          setCue(view.cue);
          setTone(view.tone);
          setDetail(view.detail);
          setWave(view.wave);
          if (view.note) setNote(view.note);
        },
      });
      loopStop.current = stop;
    }

    async function open() {
      try {
        const result = await owner.open();
        if (stopped || !result.ok) return;
        if (!triggerRef.current) triggerRef.current = triggerFor(activityRef.current);
        if (!session.hasTracker()) {
          setCue('Opening the camera.');
          setTone('wait');
          setDetail('The picture comes up first.');
        }
        startLoop(result.token);
        const ready = await result.tracker;
        if (stopped || !ready?.ok || !owner.isCurrent(result.token)) return;
        const engine = await audio.load();
        if (stopped || !engine || !owner.isCurrent(result.token)) return;
        await engine.unlock();
        if (stopped || !owner.isCurrent(result.token)) return;
        engine.setVolume(activityRef.current.volumeDb ?? musicConfig.volumeDb);
        Promise.all(activityRef.current.movements.map((movement) => (
          engine.prepare(playbackOptions(movement).options.instrumentId)
        ))).catch(() => {});
      } catch (error) {
        if (stopped) return;
        stopLoop();
        owner.close();
        setCue('The camera did not open.');
        setTone('wait');
        setDetail(lensError(error));
      }
    }

    openRef.current = open;
    open();
    function onVisibility() {
      if (stopped || endedRef.current) return;
      if (document.hidden) {
        stopLoop();
        owner.close();
        audio.current()?.stopAll();
        triggerRef.current = null;
        pausedRef.current = false;
        setPaused(false);
        setWave(false);
        setCue('Return to your resting position');
        setTone('idle');
        setDetail('Then do a movement.');
        return;
      }
      open();
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibility);
      stopLoop();
      owner.dispose();
      audio.dispose();
      ownerRef.current = null;
      audioRef.current = null;
    };
  }, [activity, blocked]);

  function endPlay() {
    if (!activityRef.current || endedRef.current) return;
    endedRef.current = true;
    loopStop.current();
    ownerRef.current?.close();
    audioRef.current?.current()?.stopAll();
    audioRef.current?.current()?.setMuted(false);
    const played = activityRef.current.movements
      .filter((movement) => countsRef.current.get(movement.id))
      .map((movement) => ({
        id: movement.id,
        name: movement.name.trim() || 'Movement',
        times: countsRef.current.get(movement.id),
      }));
    setSummary(played);
    setWave(false);
    setCue('Stopped.');
    setTone('idle');
    setDetail('The camera is off. This list stays on this page only.');
  }

  if (missing || blocked) {
    return (
      <article className="session-card">
        <p className="session-headline">{blocked || 'This activity could not be found.'}</p>
        <IconButton icon="arrow-left" onClick={() => navigate(fromUsed ? PATH.explore : PATH.library)}>
          {fromUsed ? 'Back to Explore' : 'Back to activities'}
        </IconButton>
      </article>
    );
  }
  if (!activity) return <p className="hint">Opening this activity.</p>;

  return (
    <section id="play-view">
      <article className="session-card">
        <header className="session-head">
          <div>
            <img className="brand-banner" src={banner} width="756" height="252" alt="Jelly Move" />
            <p className="session-name">{title || displayName(activity)}</p>
          </div>
          <button
            type="button"
            aria-pressed={muted}
            aria-label={muted ? 'Muted' : 'Mute'}
            onClick={() => {
              const next = !muted;
              audioRef.current?.current()?.setMuted(next);
              setMuted(next);
            }}
          >
            <Icon name={muted ? 'speaker-off' : 'speaker'} />
          </button>
        </header>
        {summary ? null : (
          <>
            <div className="session-stage">
              <div className="preview-slot">
                <div className="preview-frame">
                  <canvas ref={canvasRef} width="960" height="540" aria-label="Camera" />
                </div>
              </div>
            </div>
            <div id="play-feedback">
              <p className="session-headline" data-tone={tone}>{cue}</p>
              <p className="session-sub">{detail}</p>
              {cue === 'The camera did not open.' ? (
                <IconButton icon="play" onClick={() => openRef.current()}>Start</IconButton>
              ) : null}
              <p className={note ? 'session-note' : 'session-note is-blank'} aria-hidden={note ? 'false' : 'true'}>
                <span aria-hidden="true">♪</span>
                <span>{note}</span>
              </p>
              <div className={wave ? 'session-wave is-live' : 'session-wave'} aria-hidden="true">
                {Array.from({ length: 12 }, (_, index) => <span key={index} />)}
              </div>
            </div>
            <div className="session-actions">
              <IconButton
                className="session-key"
                icon={paused ? 'play' : 'pause'}
                onClick={() => {
                  if (endedRef.current) return;
                  const next = !pausedRef.current;
                  pausedRef.current = next;
                  setPaused(next);
                  if (next) {
                    audioRef.current?.current()?.releaseAll();
                    setWave(false);
                    setCue('Paused.');
                    setTone('idle');
                    setDetail('Press Resume, then return to rest.');
                    return;
                  }
                  triggerRef.current = triggerFor(activityRef.current);
                  setCue('Return to rest.');
                  setTone('idle');
                  setDetail('');
                }}
              >
                {paused ? 'Resume' : 'Pause'}
              </IconButton>
              <IconButton
                className="session-key"
                icon={muted ? 'speaker-off' : 'speaker'}
                aria-pressed={muted}
                onClick={() => {
                  const next = !muted;
                  audioRef.current?.current()?.setMuted(next);
                  setMuted(next);
                }}
              >
                {muted ? 'Muted' : 'Mute'}
              </IconButton>
              <IconButton className="session-key" icon="stop" onClick={endPlay}>Stop</IconButton>
            </div>
          </>
        )}
        {summary ? (
          <div id="play-summary">
            <h2>This session</h2>
            <ul className="movement-list">
              {summary.length === 0 ? <li className="hint">Nothing played.</li> : summary.map((row) => (
                <li className="movement-row" key={row.id}>
                  <strong>{row.name}</strong>
                  <span className="hint">{row.times === 1 ? 'Played once' : `Played ${row.times} times`}</span>
                </li>
              ))}
            </ul>
            <IconButton className="session-key" icon="arrow-left" onClick={() => navigate(fromUsed ? PATH.explore : PATH.library)}>
              {fromUsed ? 'Back to Explore' : 'Back to activities'}
            </IconButton>
          </div>
        ) : null}
      </article>
    </section>
  );
}
