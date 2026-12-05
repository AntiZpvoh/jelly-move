import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import {
  activityIssues,
  addMovement,
  displayName,
  usableCover,
  removeMovement,
  renameMovement,
} from '../../../../src/activity.js';
import { createActivityStore } from '../../../../src/activity-store.js';
import { playbackDecision } from '@jelly-move/activity-runtime';
import {
  ACCEPTANCE,
  MIN_SAMPLES,
  REST_ID,
  acceptedPose,
  activeModel,
  buildModel,
  featuresFromPose,
  refineModel,
  usableModel,
} from '../../../../src/body-model.js';
import { playbackOptions } from '../../../../src/audio.js';
import { triggerConfig } from '../../../../src/config.js';
import { paintPreview, PoseSession } from '../../../../src/pose.js';
import { createTrigger } from '../../../../src/trigger.js';
import { useAccount } from '../cloud/account.jsx';
import { createAudioSlot } from '../audio-slot.js';
import { prepareCoverFile } from '../cover.js';
import { IconButton } from '../components/Icon.jsx';
import { MovementSound } from '../components/MovementSound.jsx';
import { WakeSlider } from '../components/WakeSlider.jsx';
import { Screen } from '../components/Screen.jsx';
import { createFrameLoop } from '../frame-loop.js';
import {
  cameraStatus,
  captureLabel,
  savedCaptureMessage,
  tryPrompt,
  tryView,
} from '../frame-status.js';
import { createLensOwner, lensError } from '../lens-owner.js';
import { PENDING_STUDIO_KEY } from './NewStudio.jsx';
import { PATH } from '../paths.js';
import { STEP_COPY, STEP_IDS, forwardBlock } from '../studio-nav.js';

function deviceStore() {
  return createActivityStore(window.localStorage);
}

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

export function Studio() {
  const { id, step } = useParams();
  const navigate = useNavigate();
  const account = useAccount();
  const [activity, setActivity] = useState(null);
  const [message, setMessage] = useState('');
  const [capture, setCapture] = useState(null);
  const [seen, setSeen] = useState('');
  const [tryText, setTryText] = useState('Teach the movements, then try them here.');
  const [tryTone, setTryTone] = useState('idle');
  const activityRef = useRef(null);
  const stepRef = useRef(step);
  const captureRef = useRef(null);
  const modeRef = useRef('preview');
  const seenRef = useRef('');
  const ownerRef = useRef(null);
  const audioRef = useRef(null);
  const triggerRef = useRef(null);
  const modelRef = useRef(null);
  const canvasRef = useRef(null);
  const loopStop = useRef(() => {});
  const loopOn = useRef(false);
  const loopToken = useRef(null);
  const startLoopRef = useRef(() => {});
  const countdownToken = useRef(0);
  const countdownTimer = useRef(0);
  const lastSampleAt = useRef(0);
  const focusMovement = useRef(false);
  const coverInput = useRef(null);
  const saveCopyRef = useRef(() => Promise.resolve(null));
  const cloudChain = useRef(Promise.resolve());
  saveCopyRef.current = (snapshot) => {
    if (!usableModel(snapshot?.priorModel) || !account.user) return Promise.resolve(null);
    return account.saveDeviceActivity(snapshot);
  };

  function queueCloudSave(snapshot) {
    const run = cloudChain.current.catch(() => null).then(() => saveCopyRef.current(snapshot));
    cloudChain.current = run;
    return run;
  }

  stepRef.current = step;
  captureRef.current = capture;
  activityRef.current = activity;

  useEffect(() => {
    const found = deviceStore().list().find((item) => item.id === id);
    if (!found) {
      navigate(PATH.library, { replace: true, state: { message: 'This activity could not be found.' } });
      return undefined;
    }
    activityRef.current = found;
    setActivity(found);
    sessionStorage.removeItem(PENDING_STUDIO_KEY);
    return () => {
      const current = activityRef.current;
      if (!current) return;
      try {
        deviceStore().save(current);
      } catch {
        // A full browser store is reported while the page is still open.
      }
      queueCloudSave(current);
    };
  }, [id, navigate]);

  useEffect(() => {
    const slot = createAudioSlot();
    audioRef.current = slot;
    return () => {
      audioRef.current = null;
      slot.dispose();
    };
  }, []);

  useEffect(() => {
    if (!focusMovement.current) return;
    focusMovement.current = false;
    const inputs = document.querySelectorAll('#movement-list [data-movement]');
    inputs[inputs.length - 1]?.focus();
  }, [activity]);

  useEffect(() => {
    if (step === 'try' && modeRef.current !== 'try' && activity) {
      const prompt = tryPrompt(activity);
      setTryText(prompt.text);
      setTryTone(prompt.tone);
    }
  }, [step, activity]);

  const cameraOn = Boolean(activity) && (step === 'camera' || step === 'try');
  useEffect(() => {
    if (!cameraOn) return undefined;
    const session = new PoseSession();
    session.load().catch(() => {});
    const owner = createLensOwner(session);
    ownerRef.current = owner;
    let stopped = false;
    setMessage('Opening the camera. The first time takes a moment.');

    function paint(frame) {
      if (canvasRef.current) paintPreview(canvasRef.current, frame);
    }

    function showSeen(text) {
      if (seenRef.current === text) return;
      seenRef.current = text;
      setSeen(text);
    }

    function stopLoop() {
      loopStop.current();
      loopStop.current = () => {};
      loopOn.current = false;
    }

    function startLoop(token) {
      loopStop.current();
      if (!owner.isCurrent(token)) return;
      loopToken.current = token;
      loopOn.current = true;
      let ended = false;
      const markEnded = () => {
        if (ended) return;
        ended = true;
        if (loopToken.current === token) loopOn.current = false;
      };
      const stop = createFrameLoop({
        session,
        token,
        isCurrent: (value) => owner.isCurrent(value),
        paint,
        infer: () => session.hasTracker() && (stepRef.current === 'camera' || modeRef.current === 'try'),
        onEnded: markEnded,
        onError: (error) => {
          stopLoop();
          owner.close();
          setMessage(lensError(error));
        },
        onFrame: (frame, idle, now) => {
          if (!session.hasTracker()) return;
          const vector = frame.waiting ? null : featuresFromPose(frame.pose);
          if (stepRef.current === 'try' && modeRef.current === 'try') {
            onTryFrame(vector, now, idle);
            return;
          }
          if (stepRef.current === 'camera' && modeRef.current === 'teach') {
            onTeachFrame(vector);
            return;
          }
          if (stepRef.current === 'camera') {
            showSeen(vector ? 'I can see you. Hold this pose.' : 'Sit in the middle so both shoulders show.');
          }
        },
      });
      loopStop.current = () => {
        stop();
        markEnded();
      };
    }
    startLoopRef.current = startLoop;

    function open() {
      return owner.open().then(async (result) => {
        if (stopped || !result.ok) return result;
        setMessage('');
        startLoop(result.token);
        try {
          const ready = await result.tracker;
          if (stopped || !ready?.ok || !owner.isCurrent(result.token)) return ready;
          return ready;
        } catch (error) {
          if (stopped || !owner.isCurrent(result.token)) return { ok: false, reason: 'error' };
          stopLoop();
          owner.close();
          const text = lensError(error);
          if (stepRef.current === 'try') {
            setTryText(text);
            setTryTone('wait');
          } else setMessage(text);
          return { ok: false, reason: 'error' };
        }
      }).catch((error) => {
        if (!stopped) {
          const text = lensError(error);
          if (stepRef.current === 'try') {
            setTryText(text);
            setTryTone('wait');
          } else setMessage(text);
        }
        return { ok: false, reason: 'error' };
      });
    }

    open();
    function onVisibility() {
      if (stopped) return;
      if (document.hidden) {
        stopLoop();
        owner.close();
        audioRef.current?.current()?.stopAll();
        if (modeRef.current === 'try') {
          modeRef.current = 'preview';
          triggerRef.current = null;
          setTryText('Return to rest, then press Try.');
          setTryTone('idle');
        }
        if (modeRef.current === 'teach') {
          modeRef.current = 'preview';
          window.clearTimeout(countdownTimer.current);
          countdownToken.current += 1;
          setCapture(null);
        }
        return;
      }
      open();
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibility);
      stopLoop();
      startLoopRef.current = () => {};
      ownerRef.current = null;
      owner.dispose();
      modeRef.current = 'preview';
      if (canvasRef.current) paintPreview(canvasRef.current, null);
    };
  }, [cameraOn, id]);

  async function onCover(event) {
    const [file] = event.target.files ?? [];
    event.target.value = '';
    if (!file) return;
    try {
      const cover = await prepareCoverFile(file);
      const current = activityRef.current;
      if (!current) return;
      commit({ ...current, cover });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'This picture could not be used.');
    }
  }

  function commit(next) {
    const saved = { ...next, updatedAt: new Date().toISOString() };
    activityRef.current = saved;
    setActivity(saved);
    try {
      deviceStore().save(saved);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'This could not be saved.');
    }
  }

  function cancelCapture() {
    countdownToken.current += 1;
    window.clearTimeout(countdownTimer.current);
    setCapture(null);
    captureRef.current = null;
    if (modeRef.current === 'teach') modeRef.current = 'preview';
  }

  function onTeachFrame(vector) {
    const cap = captureRef.current;
    const movement = activityRef.current?.movements.find((item) => item.id === cap?.id);
    if (!movement) return;
    if (!vector) {
      if (seenRef.current !== 'Sit in the middle so both shoulders show.') {
        seenRef.current = 'Sit in the middle so both shoulders show.';
        setSeen(seenRef.current);
      }
      return;
    }
    if (seenRef.current !== 'I can see you. Hold this pose.') {
      seenRef.current = 'I can see you. Hold this pose.';
      setSeen(seenRef.current);
    }
    const now = performance.now();
    if (now - lastSampleAt.current < 200) return;
    const have = activityRef.current.samples.filter((sample) => sample.movementId === cap.id).length;
    if (have >= cap.goal) return;
    lastSampleAt.current = now;
    const next = {
      ...activityRef.current,
      samples: [...activityRef.current.samples, { movementId: cap.id, vector }],
    };
    commit(next);
    const count = have + 1;
    const text = `Learning “${movement.name}” ${count} / ${cap.goal}`;
    const updated = { ...cap, text };
    captureRef.current = updated;
    setCapture(updated);
    if (count >= cap.goal) finishCapture(movement.name);
  }

  function finishCapture(name) {
    modeRef.current = 'preview';
    cancelCapture();
    const current = activityRef.current;
    const learned = usableModel(current.priorModel)
      ? refineModel(current.priorModel, current.samples, current.movements)
      : buildModel(current.samples, current.movements);
    const next = learned.model ? { ...current, model: learned.model } : current;
    try {
      const saved = deviceStore().save(next);
      commit(saved);
      if (learned.model && usableModel(saved.priorModel)) queueCloudSave(saved);
      setMessage(savedCaptureMessage(name, learned));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'This could not be saved.');
    }
  }

  function onTryFrame(vector, now, idle) {
    if (!modelRef.current || !triggerRef.current || !activityRef.current) return;
    const result = vector
      ? acceptedPose(vector, modelRef.current, activityRef.current.strictness)
      : { id: null, confidence: 0 };
    const predictions = result.id
      ? [{ className: result.id, probability: result.confidence }]
      : [];
    const outcome = triggerRef.current.processFrame(predictions, Boolean(vector), now, idle);
    const movement = activityRef.current.movements.find((item) => item.id === (outcome.emitted?.className || outcome.seen));
    const notes = movement?.notes ?? [];
    let decision = null;
    if (outcome.emitted) {
      const planned = playbackOptions(movement);
      const played = audioRef.current?.current()?.play(planned.notes, planned.options)
        ?? { played: false, reason: 'unready' };
      decision = playbackDecision(played);
    }
    const view = tryView({
      vector,
      outcome,
      name: movement?.name || 'this movement',
      notes,
      decision,
    });
    setTryText(view.text);
    setTryTone(view.tone);
  }

  function beginCountdown(movement, goal) {
    const token = ++countdownToken.current;
    const initial = { id: movement.id, name: movement.name, phase: 'countdown', goal, left: 5, text: '' };
    captureRef.current = initial;
    setCapture(initial);
    const tick = (left) => {
      countdownTimer.current = window.setTimeout(() => {
        if (token !== countdownToken.current) return;
        const next = left - 1;
        if (next <= 0) {
          if (stepRef.current !== 'camera') return;
          modeRef.current = 'teach';
          lastSampleAt.current = 0;
          const hold = { id: movement.id, name: movement.name, phase: 'hold', goal, text: `Hold “${movement.name}”.` };
          captureRef.current = hold;
          setCapture(hold);
          return;
        }
        const counting = { id: movement.id, name: movement.name, phase: 'countdown', goal, left: next, text: '' };
        captureRef.current = counting;
        setCapture(counting);
        tick(next);
      }, 1000);
    };
    tick(5);
  }

  async function startCapture(movementId) {
    const current = activityRef.current;
    const movement = current?.movements.find((item) => item.id === movementId);
    if (!movement?.name.trim()) {
      setMessage('Name this movement first.');
      return;
    }
    if (captureRef.current?.id === movementId && captureRef.current.phase === 'countdown') {
      cancelCapture();
      return;
    }
    if (modeRef.current === 'teach' && captureRef.current?.id === movementId) {
      modeRef.current = 'preview';
      cancelCapture();
      setMessage('Stopped here. What was captured is kept.');
      return;
    }
    cancelCapture();
    const owner = ownerRef.current;
    if (!owner) return;
    if (!loopOn.current || !owner.isCurrent(loopToken.current)) {
      const opened = await owner.open();
      if (!opened.ok || stepRef.current !== 'camera') return;
      startLoopRef.current(opened.token);
    }
    try {
      const ready = await owner.ready();
      if (!ready?.ok || stepRef.current !== 'camera') return;
    } catch {
      return;
    }
    const have = activityRef.current.samples.filter((sample) => sample.movementId === movementId).length;
    const goal = have >= MIN_SAMPLES ? have + MIN_SAMPLES : MIN_SAMPLES;
    modeRef.current = 'preview';
    beginCountdown(movement, goal);
  }

  function redo(movementId) {
    if (captureRef.current?.id === movementId) cancelCapture();
    const current = activityRef.current;
    const samples = current.samples.filter((sample) => sample.movementId !== movementId);
    let next = { ...current, samples };
    if (usableModel(current.priorModel)) {
      const refined = refineModel(current.priorModel, samples, current.movements);
      if (refined.model) next = { ...next, model: refined.model };
    }
    commit(next);
    if (usableModel(next.priorModel)) queueCloudSave(next);
    setMessage(usableModel(current.priorModel)
      ? 'This movement’s extra captures were cleared.'
      : 'This movement’s recording was cleared. You can capture it again.');
  }

  function go(target) {
    const block = forwardBlock(activityRef.current, step, target);
    if (block) {
      setMessage(block.message);
      navigate(PATH.studio(id, block.step));
      return;
    }
    if (target === 'done') {
      const title = displayName(activityRef.current);
      try {
        deviceStore().save(activityRef.current);
        navigate(PATH.library, { state: { message: `“${title}” saved.` } });
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'This could not be saved.');
      }
      return;
    }
    setMessage('');
    navigate(PATH.studio(id, target));
  }

  async function listen(movement) {
    const audio = await audioRef.current?.load();
    if (!audio) {
      setMessage('Sound is not ready. Press Listen again.');
      return;
    }
    try {
      audio.stopAll();
      await audio.unlock();
      audio.setVolume(activityRef.current.volumeDb);
      const planned = playbackOptions(movement);
      await audio.prepare(planned.options.instrumentId);
      const outcome = audio.play(planned.notes, planned.options);
      if (!outcome.played) setMessage('Nothing played. Press Listen again.');
    } catch {
      setMessage('Sound is not ready. Press Listen again.');
    }
  }

  async function startTry() {
    const current = activityRef.current;
    const learned = activeModel(current);
    const model = learned.model;
    if (!model) {
      setTryText(learned.errors[0] || 'Teach the movements first.');
      setTryTone('wait');
      return;
    }
    const issue = activityIssues(current)[0];
    if (issue) {
      setTryText(issue);
      setTryTone('wait');
      return;
    }
    try {
      const owner = ownerRef.current;
      if (!owner) return;
      if (!loopOn.current || !owner.isCurrent(loopToken.current)) {
        const opened = await owner.open();
        if (!opened?.ok || stepRef.current !== 'try') return;
        startLoopRef.current(opened.token);
      }
      const ready = await owner.ready();
      if (!ready?.ok || stepRef.current !== 'try') return;
      const audio = await audioRef.current?.load();
      if (!audio) throw new Error('Sound is not ready. Press Try again.');
      await audio.unlock();
      if (stepRef.current !== 'try') return;
      audio.setVolume(activityRef.current.volumeDb);
      await Promise.all(activityRef.current.movements.map((movement) => (
        audio.prepare(playbackOptions(movement).options.instrumentId)
      )));
      if (stepRef.current !== 'try') return;
      modelRef.current = model;
      triggerRef.current = triggerFor(activityRef.current);
      modeRef.current = 'try';
      setTryText('Return to rest. Once rest is steady, do a movement.');
      setTryTone('wait');
    } catch (error) {
      setMessage(lensError(error));
    }
  }

  if (!STEP_IDS.includes(step)) return <Navigate to={PATH.studio(id, 'name')} replace />;
  if (!activity) return <p className="hint">Opening this activity.</p>;

  const stepIndex = STEP_IDS.indexOf(step);
  const [title, lede] = STEP_COPY[stepIndex];
  const learnedView = cameraStatus(activity, capture, REST_ID);
  const last = stepIndex === STEP_IDS.length - 1;

  return (
    <Screen
      title={title}
      lede={lede}
      actions={(
        <>
          <IconButton icon="arrow-left" className="secondary" onClick={() => {
            const titleText = displayName(activityRef.current);
            try {
              deviceStore().save(activityRef.current);
              navigate(PATH.library, { state: { message: `“${titleText}” saved.` } });
            } catch (error) {
              setMessage(error instanceof Error ? error.message : 'This could not be saved.');
            }
          }}
          >
            Back to list
          </IconButton>
          <IconButton icon="check" onClick={() => {
            try {
              const saved = deviceStore().save(activityRef.current);
              commit(saved);
              setMessage('Saved. You can continue next time.');
            } catch (error) {
              setMessage(error instanceof Error ? error.message : 'This could not be saved.');
            }
          }}
          >
            Save
          </IconButton>
        </>
      )}
    >
      <section className="steps">
        <p className="hint">{`Step ${stepIndex + 1} of ${STEP_IDS.length}`}</p>
        <nav className="step-nav" aria-label="Steps">
          {['Name', 'Movements', 'Camera', 'Sound', 'Try'].map((label, index) => (
            <IconButton
              key={label}
              icon={['pencil', 'person', 'camera', 'note', 'play'][index]}
              aria-current={index === stepIndex ? 'step' : undefined}
              onClick={() => go(STEP_IDS[index])}
            >
              {label}
            </IconButton>
          ))}
        </nav>
        <p className="message" role="status">{message}</p>
        {step === 'name' ? (
          <section className="step">
            <label htmlFor="activity-name">Name
              <input
                id="activity-name"
                type="text"
                maxLength={40}
                autoComplete="off"
                placeholder="For example, seated arm raise"
                value={activity.name}
                onChange={(event) => commit({ ...activity, name: event.target.value })}
              />
            </label>
            <div className="cover-field">
              <p id="cover-label">Cover</p>
              {usableCover(activity.cover) ? (
                <img className="cover-preview" src={usableCover(activity.cover)} alt="" />
              ) : (
                <p className="hint">No picture yet. The card uses a plain cover until you add one.</p>
              )}
              <div className="stage-actions">
                <IconButton icon="upload" className="secondary" onClick={() => coverInput.current?.click()}>
                  Choose a picture
                </IconButton>
                {usableCover(activity.cover) ? (
                  <IconButton icon="trash" className="danger" onClick={() => commit({ ...activity, cover: '' })}>
                    Remove picture
                  </IconButton>
                ) : null}
              </div>
              <input
                ref={coverInput}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                aria-labelledby="cover-label"
                onChange={onCover}
              />
              <p className="hint">This picture appears at the top of the card and is shared with the activity.</p>
            </div>
          </section>
        ) : null}
        {step === 'movements' ? (
          <section className="step">
            <ul id="movement-list" className="movement-list">
              {activity.movements.map((movement) => (
                <li className="movement-row" key={movement.id}>
                  {movement.id === REST_ID ? (
                    <>
                      <strong>Rest</strong>
                      <span className="hint">Return here after each movement</span>
                    </>
                  ) : (
                    <input
                      type="text"
                      maxLength={24}
                      placeholder="For example, raise right hand"
                      aria-label="Movement name"
                      data-movement={movement.id}
                      value={movement.name}
                      onChange={(event) => commit(renameMovement(activity, movement.id, event.target.value))}
                    />
                  )}
                  {movement.id !== REST_ID ? (
                    <IconButton
                      icon="trash"
                      className="danger"
                      onClick={() => {
                        if (captureRef.current?.id === movement.id) cancelCapture();
                        commit(removeMovement(activity, movement.id));
                      }}
                    >
                      Remove
                    </IconButton>
                  ) : null}
                </li>
              ))}
            </ul>
            <IconButton
              icon="plus"
              className="secondary"
              onClick={() => {
                focusMovement.current = true;
                commit(addMovement(activity));
              }}
            >
              Add a movement
            </IconButton>
          </section>
        ) : null}
        {step === 'camera' ? (
          <section className="step">
            <div className="teach-layout">
              <div className="preview-slot">
                <div className="preview-frame">
                  <canvas ref={canvasRef} width="400" height="400" aria-label="Camera" />
                  <p className="capture-count" hidden={capture?.phase !== 'countdown'} aria-live="assertive">
                    {capture?.phase === 'countdown' ? capture.left : ''}
                  </p>
                </div>
              </div>
              <div>
                <p className={`step-status is-${learnedView.tone}`} aria-live="polite">{learnedView.text}</p>
                <p className="hint seen-status" aria-live="polite">{seen}</p>
                <ul id="teach-list" className="movement-list">
                  {activity.movements.map((movement) => {
                    const have = activity.samples.filter((sample) => sample.movementId === movement.id).length;
                    const shared = Boolean(usableModel(activity.priorModel)?.centroids.some((item) => item.id === movement.id));
                    const live = capture?.id === movement.id;
                    return (
                      <li className={live ? 'movement-row is-recording' : 'movement-row'} key={movement.id}>
                        <strong>{movement.id === REST_ID ? 'Rest' : (movement.name.trim() || 'Unnamed movement')}</strong>
                        <div className="teach-actions">
                          <span className="hint">
                            {shared
                              ? (have > 0 ? `Captured ${have} more` : 'Already learned')
                              : captureLabel(have, MIN_SAMPLES)}
                          </span>
                          <IconButton icon={live ? 'stop' : 'record'} onClick={() => startCapture(movement.id)}>
                            {live ? 'Stop' : (have >= MIN_SAMPLES ? 'Capture more' : 'Capture')}
                          </IconButton>
                          <IconButton icon="redo" className="secondary" onClick={() => redo(movement.id)}>Redo</IconButton>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </section>
        ) : null}
        {step === 'sound' ? (
          <section className="step">
            <ul id="sound-list" className="sound-list">
              {activity.movements.map((movement) => (
                <li className="sound-row" key={movement.id}>
                  {movement.id === REST_ID ? (
                    <div className="sound-head">
                      <strong>Rest</strong>
                      <span className="hint">Silent</span>
                    </div>
                  ) : (
                    <MovementSound
                      name={movement.name.trim() || 'Unnamed movement'}
                      movement={movement}
                      onListen={() => listen(movement)}
                      onChange={(next) => commit({
                        ...activity,
                        movements: activity.movements.map((item) => (item.id === movement.id ? next : item)),
                      })}
                    />
                  )}
                </li>
              ))}
            </ul>
            <div className="sound-field volume-field">
              <span className="sound-field-label">Volume</span>
              <span className="sound-field-control">
                <WakeSlider
                  label="Volume"
                  min={-36}
                  max={-8}
                  step={1}
                  value={activity.volumeDb ?? -18}
                  readout={`${activity.volumeDb ?? -18} dB`}
                  onChange={(volumeDb) => {
                    commit({ ...activity, volumeDb });
                    audioRef.current?.current()?.setVolume(volumeDb);
                  }}
                />
              </span>
            </div>
          </section>
        ) : null}
        {step === 'try' ? (
          <section className="step">
            <div className="teach-layout">
              <div className="preview-slot">
                <div className="preview-frame">
                  <canvas ref={canvasRef} width="400" height="400" aria-label="Camera" />
                </div>
              </div>
              <div>
                <p className={`live-status is-${tryTone}`} aria-live="polite">{tryText}</p>
                <div className="stage-actions">
                  <IconButton icon="play" onClick={startTry}>Try</IconButton>
                  <IconButton
                    icon="stop"
                    className="secondary"
                    onClick={() => {
                      if (modeRef.current !== 'try') return;
                      triggerRef.current = null;
                      audioRef.current?.current()?.releaseAll();
                      modeRef.current = 'preview';
                      setTryText('Stopped. The camera is still on, so you can try again.');
                      setTryTone('idle');
                    }}
                  >
                    Stop
                  </IconButton>
                </div>
                <label htmlFor="strictness">How close a match
                  <select
                    id="strictness"
                    value={activity.strictness ?? 'normal'}
                    onChange={(event) => {
                      const next = { ...activity, strictness: event.target.value };
                      commit(next);
                      if (modeRef.current === 'try') {
                        triggerRef.current = triggerFor(next);
                        setTryText('Return to rest first.');
                        setTryTone('idle');
                      }
                    }}
                  >
                    <option value="loose">A little loose</option>
                    <option value="normal">Just right</option>
                    <option value="strict">Only a close match</option>
                  </select>
                </label>
              </div>
            </div>
          </section>
        ) : null}
        <div className="stage-actions">
          <IconButton icon="arrow-left" className="secondary" hidden={stepIndex === 0} onClick={() => go(STEP_IDS[stepIndex - 1])}>Back</IconButton>
          <IconButton icon={last ? 'check' : 'arrow-right'} onClick={() => go(last ? 'done' : STEP_IDS[stepIndex + 1])}>
            {last ? 'Done' : 'Next'}
          </IconButton>
        </div>
      </section>
    </Screen>
  );
}
