# ADR 0012 — Email sign-up waits for a confirmation link

An account created with an email and password cannot sign in until that person opens the confirmation link. Google sign-in does not send a second confirmation email.

On a local project the message is kept by the local mail catcher until an SMTP server is configured.
