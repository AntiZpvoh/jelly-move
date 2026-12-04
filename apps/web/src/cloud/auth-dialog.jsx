import { createContext, useCallback, useContext, useMemo, useState } from 'react';

const AuthDialogContext = createContext(null);

export function AuthDialogProvider({ children }) {
  const [open, setOpen] = useState(false);
  const openAuth = useCallback(() => setOpen(true), []);
  const closeAuth = useCallback(() => setOpen(false), []);
  const value = useMemo(() => ({ open, openAuth, closeAuth }), [open, openAuth, closeAuth]);
  return <AuthDialogContext.Provider value={value}>{children}</AuthDialogContext.Provider>;
}

export function useAuthDialog() {
  const value = useContext(AuthDialogContext);
  if (!value) throw new Error('Sign-in is not available on this screen.');
  return value;
}
