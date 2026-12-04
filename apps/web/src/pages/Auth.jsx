import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getSupabase } from '../cloud/client.js';
import { useAccount } from '../cloud/account.jsx';
import { useAuthDialog } from '../cloud/auth-dialog.jsx';
import { Icon } from '../components/Icon.jsx';
import { PATH } from '../paths.js';
import jellyPanel from '../../../../statics/login-jellyfish.webp';

export function Auth() {
  const navigate = useNavigate();
  const location = useLocation();
  const account = useAccount();
  const { open, closeAuth } = useAuthDialog();
  const dialogRef = useRef(null);
  const [mode, setMode] = useState('in');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [notice, setNotice] = useState('');
  const [message, setMessage] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removing, setRemoving] = useState(false);

  function switchMode(next) {
    setMode(next);
    setMessage('');
    setNotice('');
  }

  function dismiss() {
    closeAuth();
    if (location.pathname === PATH.auth) navigate(PATH.library, { replace: true });
  }

  async function removeAccount() {
    if (removing) return;
    setRemoving(true);
    setMessage('');
    const result = await account.deleteAccount();
    setRemoving(false);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    setConfirmDelete(false);
    dismiss();
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
    return undefined;
  }, [open]);

  async function signIn(event) {
    event.preventDefault();
    setMessage('');
    const { error } = await getSupabase().auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      const unconfirmed = error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message ?? '');
      setMessage(unconfirmed
        ? 'Open the confirmation link in your email before signing in.'
        : 'Those sign-in details were not accepted.');
      return;
    }
    dismiss();
  }

  async function signUp(event) {
    event.preventDefault();
    setMessage('');
    const name = displayName.trim();
    if (!name) {
      setMessage('Enter your full name.');
      return;
    }
    if (password !== confirm) {
      setMessage('The two passwords do not match.');
      return;
    }
    if (!terms || !privacy) {
      setMessage('Agree to the terms and the privacy note before creating an account.');
      return;
    }
    if (!email.trim().includes('@') || password.length < 8) {
      setMessage('Use an email and a password of at least 8 characters.');
      return;
    }
    const { data, error } = await getSupabase().auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { display_name: name },
        emailRedirectTo: `${window.location.origin}${PATH.library}`,
      },
    });
    if (error) {
      setMessage('The account could not be created. Try a different email.');
      return;
    }
    if (!data.session) {
      setMessage('Check your email and open the confirmation link before signing in.');
      return;
    }
    dismiss();
  }

  async function sendReset(event) {
    event.preventDefault();
    setMessage('');
    if (!email.trim().includes('@')) {
      setMessage('Enter the email for this account.');
      return;
    }
    const { error } = await getSupabase().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}${PATH.auth}`,
    });
    if (error) {
      setMessage('A reset email could not be sent.');
      return;
    }
    setMessage('Check your email for a link to choose a new password.');
  }

  async function signInWithGoogle() {
    setMessage('');
    const { error } = await getSupabase().auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}${PATH.library}` },
    });
    if (error) setMessage('Google sign-in is not available on this project yet.');
  }

  const creating = mode === 'up';
  const resetting = mode === 'reset';

  let form;
  if (!account.ready) {
    form = <p className="auth-status">Opening sign in.</p>;
  } else if (account.problem === 'secret') {
    form = <p>This copy is configured with a server key. Sign-in stays off until it uses the public anon key.</p>;
  } else if (!account.configured) {
    form = <p>Cloud saving is not set up on this copy. Activities on this device still work.</p>;
  } else if (account.user) {
    form = (
      <div className="auth-form">
        <h2>You are signed in</h2>
        <p className="auth-lede">{account.user.displayName}</p>
        {confirmDelete ? (
          <>
            <p className="auth-lede">This removes your account, your drafts, and every activity you have published.</p>
            <button type="button" className="auth-danger" disabled={removing} onClick={removeAccount}>
              {removing ? 'Deleting account' : 'Delete account'}
            </button>
            <p className="auth-switch">
              <button type="button" className="auth-link" onClick={() => { setConfirmDelete(false); setMessage(''); }}>Cancel</button>
            </p>
          </>
        ) : (
          <>
            <button type="button" className="auth-primary" onClick={() => account.signOut().then(dismiss)}>
              Sign out
            </button>
            <button type="button" className="auth-danger" onClick={() => { setConfirmDelete(true); setMessage(''); }}>
              Delete account
            </button>
          </>
        )}
      </div>
    );
  } else if (resetting) {
    form = (
      <form className="auth-form" onSubmit={sendReset}>
        <h2>Reset your password</h2>
        <p className="auth-lede">We will email you a link.</p>
        <Field icon="mail" label="Email" id="account-email">
          <input id="account-email" type="email" autoComplete="email" required placeholder="Enter your email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </Field>
        <button type="submit" className="auth-primary">Send reset link</button>
        <p className="auth-switch">Remembered it? <button type="button" className="auth-link" onClick={() => switchMode('in')}>Log in</button></p>
      </form>
    );
  } else if (creating) {
    form = (
      <form className="auth-form" onSubmit={signUp}>
        <h2>Create your account</h2>
        <p className="auth-lede">Join the Jelly Move community</p>
        <Field icon="person" label="Full name" id="account-name">
          <input id="account-name" type="text" autoComplete="name" maxLength={80} required placeholder="Enter your full name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
        </Field>
        <Field icon="mail" label="Work email" id="account-email">
          <input id="account-email" type="email" autoComplete="email" required placeholder="Enter your work email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </Field>
        <Field icon="lock" label="Password" id="account-password">
          <input id="account-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={8} placeholder="Create a password" value={password} onChange={(event) => setPassword(event.target.value)} />
        </Field>
        <Field icon="lock" label="Confirm password" id="account-confirm">
          <input id="account-confirm" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={8} placeholder="Confirm your password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
        </Field>
        <p className="auth-hint">Use at least 8 characters.</p>
        <Check id="account-terms" checked={terms} onChange={setTerms} lead="I agree to the" action="Terms" onAction={() => setNotice('terms')} />
        <Check id="account-privacy" checked={privacy} onChange={setPrivacy} lead="I agree to the" action="Privacy Policy" onAction={() => setNotice('privacy')} />
        <button type="submit" className="auth-primary">Create account</button>
        <Divider />
        <GoogleButton onClick={signInWithGoogle} />
        <p className="auth-switch">Already have an account? <button type="button" className="auth-link" onClick={() => switchMode('in')}>Log in</button></p>
      </form>
    );
  } else {
    form = (
      <form className="auth-form" onSubmit={signIn}>
        <h2>Welcome back</h2>
        <p className="auth-lede">Sign in to your account</p>
        <Field icon="mail" label="Email" id="account-email">
          <input id="account-email" type="email" autoComplete="email" required placeholder="Enter your email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </Field>
        <Field icon="lock" label="Password" id="account-password">
          <input id="account-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required minLength={8} placeholder="Enter your password" value={password} onChange={(event) => setPassword(event.target.value)} />
        </Field>
        <div className="auth-row">
          <label className="auth-check">
            <input type="checkbox" checked={showPassword} onChange={(event) => setShowPassword(event.target.checked)} />
            <span>Show password</span>
          </label>
          <button type="button" className="auth-link" onClick={() => switchMode('reset')}>Forgot password?</button>
        </div>
        <button type="submit" className="auth-primary">Sign in</button>
        <Divider />
        <GoogleButton onClick={signInWithGoogle} />
        <p className="auth-switch">Don&apos;t have an account? <button type="button" className="auth-link" onClick={() => switchMode('up')}>Sign up</button></p>
      </form>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className="auth-dialog"
      aria-labelledby="auth-dialog-title"
      onClose={dismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
    <section className="auth-card">
      <header className="auth-top">
        <p id="auth-dialog-title">Jelly Move</p>
        <div className="auth-top-actions">
          <button type="button" className="auth-help" onClick={() => setNotice('help')}>Help</button>
          <button type="button" className="auth-close" aria-label="Close" onClick={dismiss}><Icon name="x" /></button>
        </div>
      </header>
      <div className="auth-split">
        <aside className="auth-art">
          {open ? <img src={jellyPanel} alt="Jelly Move. Create and share movement-based musical experiences." /> : null}
        </aside>
        <div className="auth-panel">
          {form}
          <p className="message" role="status">{message}</p>
        </div>
      </div>
      {notice ? (
        <div className="auth-note" role="dialog" aria-labelledby="auth-note-title">
          <h2 id="auth-note-title">{notice === 'terms' ? 'Terms' : notice === 'privacy' ? 'Privacy' : 'Help'}</h2>
          <p>{noteCopy(notice)}</p>
          <button type="button" className="auth-primary" onClick={() => setNotice('')}>Close</button>
        </div>
      ) : null}
    </section>
    </dialog>
  );
}

function Check({ id, checked, onChange, lead, action, onAction }) {
  return (
    <div className="auth-check">
      <input id={id} type="checkbox" aria-label={`${lead} ${action}`} checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <label htmlFor={id}>{lead}</label>
      <button type="button" className="auth-link" onClick={onAction}>{action}</button>
    </div>
  );
}

function noteCopy(notice) {
  if (notice === 'terms') {
    return 'An account holds your drafts and the activities you publish. Another person can play a published activity. You can withdraw it from Explore.';
  }
  if (notice === 'privacy') {
    return 'The camera picture is not stored or uploaded. Captured poses stay on this device. A published activity shares its trained poses and cover.';
  }
  return 'Use the email and password for this Jelly Move project. Signing in shows the drafts in your account.';
}

function Divider() {
  return <p className="auth-or"><span>or</span></p>;
}

function GoogleButton({ onClick }) {
  return (
    <button type="button" className="auth-google" onClick={onClick}>
      <svg viewBox="0 0 18 18" aria-hidden="true" width="18" height="18">
        <path fill="#4285F4" d="M17.6 9.2c0-.6-.1-1.2-.2-1.8H9v3.4h4.8c-.2 1.1-.8 2-1.8 2.7v2.2h2.9c1.7-1.6 2.7-3.9 2.7-6.5z" />
        <path fill="#34A853" d="M9 18c2.4 0 4.5-.8 6-2.2l-2.9-2.2c-.8.6-1.9.9-3.1.9-2.4 0-4.4-1.6-5.1-3.8H.9v2.3C2.4 16 5.5 18 9 18z" />
        <path fill="#FBBC05" d="M3.9 10.7A5.4 5.4 0 0 1 3.6 9c0-.6.1-1.2.3-1.7V5H.9A9 9 0 0 0 0 9c0 1.4.3 2.8.9 4l3-2.3z" />
        <path fill="#EA4335" d="M9 3.6c1.3 0 2.5.5 3.4 1.3l2.6-2.6C13.5.9 11.4 0 9 0 5.5 0 2.4 2 0.9 5l3 2.3C4.6 5.2 6.6 3.6 9 3.6z" />
      </svg>
      Continue with Google
    </button>
  );
}

function Field({ icon, label, id, children }) {
  return (
    <label className="auth-field" htmlFor={id}>
      {label}
      <span className="auth-input">
        <FieldIcon name={icon} />
        {children}
      </span>
    </label>
  );
}

function FieldIcon({ name }) {
  if (name === 'mail') {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M4 7l8 6 8-6" /></svg>;
  }
  if (name === 'lock') {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3" /><path d="M6 19c.8-2.8 3-4.2 6-4.2s5.2 1.4 6 4.2" /></svg>;
}

