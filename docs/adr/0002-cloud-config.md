# ADR 0002 — Cloud saving stays off until a public project is configured

My Library keeps working from this device when `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are absent. The browser key may be the publishable key or the legacy anon key. A secret key or a key whose role is `service_role` is refused and does not open sign-in. `http` is accepted only for `localhost` and `127.0.0.1`, for a local Supabase project.

Signing out removes that account’s cloud links from this browser. It does not delete activities already stored on the device, and it does not give the next signed-in account those links. My Library does not list that account’s drafts while signed out, or while a different account is signed in. Saving a device activity to an account sends the shareable template only.
