import { useEffect, useRef } from 'react';
import { Icon, IconButton } from './Icon.jsx';

export function PublishSignIn({ open, onClose, onSignIn }) {
  const dialogRef = useRef(null);
  const closing = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) {
      closing.current = true;
      dialog.close();
      closing.current = false;
    }
    return () => {
      if (!dialog.open) return;
      closing.current = true;
      dialog.close();
    };
  }, [open]);

  function dismiss() {
    if (closing.current) return;
    onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      className="notice-dialog"
      aria-labelledby="publish-signin-title"
      onClose={dismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <button type="button" className="notice-close" aria-label="Close" onClick={onClose}>
        <Icon name="x" />
      </button>
      <h2 id="publish-signin-title">Sign in to publish</h2>
      <p>You are not signed in, so this activity cannot be published.</p>
      <IconButton onClick={onSignIn}>Sign in</IconButton>
    </dialog>
  );
}
