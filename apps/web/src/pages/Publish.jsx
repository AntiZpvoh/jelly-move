import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { canPlay, displayName } from '../../../../src/activity.js';
import { usableModel } from '../../../../src/body-model.js';
import { createActivityStore } from '../../../../src/activity-store.js';
import { useAccount, useDraftLibrary } from '../cloud/account.jsx';
import { useAuthDialog } from '../cloud/auth-dialog.jsx';
import { Icon, IconButton } from '../components/Icon.jsx';
import { PublishSignIn } from '../components/PublishSignIn.jsx';
import { Screen } from '../components/Screen.jsx';
import { PATH } from '../paths.js';

const TAGS = [
  ['upper-limb', 'Upper limb'],
  ['lower-limb', 'Lower limb'],
  ['seated', 'Seated'],
  ['standing', 'Standing'],
];

function store() {
  return createActivityStore(window.localStorage);
}

export function Publish() {
  const { localId } = useParams();
  const navigate = useNavigate();
  const { openAuth } = useAuthDialog();
  const account = useAccount();
  useDraftLibrary();
  const activity = store().list().find((item) => item.id === localId) ?? null;
  const draft = account.drafts.find((item) => item.legacyId === localId || item.activityId === localId);
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState([]);
  const [seeded, setSeeded] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (seeded || !draft?.payload) return;
    const payload = draft.payload;
    setDescription(typeof payload.description === 'string' ? payload.description : '');
    const chosen = Array.isArray(payload.tags) ? payload.tags : [];
    setTags(chosen.filter((tag) => TAGS.some(([id]) => id === tag)));
    setSeeded(true);
  }, [draft, seeded]);

  function toggleTag(id) {
    setTags((current) => (current.includes(id) ? current.filter((tag) => tag !== id) : [...current, id]));
  }

  async function publish() {
    if (!activity || busy) return;
    setBusy(true);
    const result = await account.publishDeviceActivity(activity, { description, tags });
    setBusy(false);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    navigate(PATH.activity(result.activityId), { replace: true, state: { message: result.message } });
  }

  if (!account.ready) {
    return <Screen title="Share this activity"><p className="hint">Loading.</p></Screen>;
  }
  if (!activity) {
    return <Screen title="Share this activity"><p className="hint">This activity could not be found.</p></Screen>;
  }
  const copied = Boolean(draft?.copied) || Boolean(usableModel(activity?.priorModel));
  const shareable = canPlay(activity) && !copied;

  return (
    <Screen
      title="Share this activity"
      lede={`“${displayName(activity)}” can be found in Explore after you share it.`}
      actions={(
        <IconButton icon="arrow-left" className="secondary" onClick={() => navigate(PATH.library)}>
          Back to list
        </IconButton>
      )}
    >
      {!account.configured ? (
        <p className="hint">Cloud saving is not set up on this copy. Activities on this device still work.</p>
      ) : null}
      {account.configured && !account.user ? (
        <PublishSignIn
          open
          onClose={() => navigate(PATH.library)}
          onSignIn={openAuth}
        />
      ) : null}
      {account.user && copied ? (
        <p>This copy stays in your library.</p>
      ) : null}
      {account.user && !shareable && !copied ? (
        <>
          <p>Teach this activity on this device before sharing it. The trained poses are what another person plays.</p>
          <IconButton icon="pencil" onClick={() => navigate(PATH.studio(activity.id, 'camera'))}>Continue teaching</IconButton>
        </>
      ) : null}
      {account.user && shareable ? (
        <section className="step publish-form">
          <p>The trained poses and the cover are shared. Another person can play this without teaching it again.</p>
          <label htmlFor="share-description">Description
            <textarea
              id="share-description"
              maxLength={1000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What should someone know before they play this?"
            />
          </label>
          <fieldset className="tag-field">
            <legend>Tags</legend>
            <p className="hint">Choose any that apply.</p>
            <div className="tag-row">
              {TAGS.map(([id, label]) => {
                const selected = tags.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    className="tag"
                    aria-pressed={selected}
                    onClick={() => toggleTag(id)}
                  >
                    {selected ? <Icon name="check" /> : null}
                    {label}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <label className="check-line" htmlFor="share-license">
            <input
              id="share-license"
              type="checkbox"
              checked={agreed}
              onChange={(event) => setAgreed(event.target.checked)}
            />
            <span>Share this under CC BY 4.0. Others may use it if they credit you.</span>
          </label>
          <IconButton icon="share" disabled={!agreed || busy} onClick={publish}>Publish</IconButton>
        </section>
      ) : null}
      <p className="message" role="status">{message}</p>
    </Screen>
  );
}
