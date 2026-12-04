# Jelly Move

A movement-to-music tool for music therapists. Name the movements, show them to the camera, then give each one a sound.

## Run

```bash
corepack enable
corepack prepare pnpm@9.15.9 --activate
pnpm install
pnpm test
pnpm dev
```

Open the localhost address from the terminal. The camera needs localhost or HTTPS. My Library is the first page. Studio is the five setup steps, Play is the session, and Explore is empty until activities can be shared. `/legacy.html` opens the previous pages and uses the same activities already stored in this browser.

The account button opens sign-in over the current page. `/auth` opens that same window over My Library. Use it when this copy has a Supabase project. Put the public project URL and the publishable key, or the legacy anon key, in `apps/web/.env.local` (`apps/web/.env.example` lists the names). Do not put a secret or service-role key there. Google sign-in stays off until a client id and secret are in `supabase/.env` (`supabase/.env.example` lists the names). Do not put that secret in a `VITE_*` variable. Without those values, activities stay on this device. Saving to an account sends the activity text only; captured poses stay in the browser. Signing out leaves those device activities where they are.

## How to use

1. Create an activity and give it a name.
2. Name the movements in words the participant understands. Rest is the pose they return to.
3. Press Capture and hold the pose for about two seconds. Capture every movement, including rest.
4. For every movement except rest, choose a note, chord, strum, or arpeggio. Listen first if you want.
5. Press Try. Return to rest, then do a movement. A different movement can play next. The same one plays again after rest.

Activities stay in this browser. The camera picture is not stored or uploaded.

If two movements look too alike, the page asks you to make them more different and capture each again.

## For developers

The page finds the body with MediaPipe Pose Landmarker Full. The model and its runtime are stored in `public/models/pose/` and `public/vendor/mediapipe/wasm/`, so opening the camera does not download them. What the therapist captures are body positions, and the browser learns the movements from those positions. Older saved activities keep their names and notes; their captured poses need to be recorded again.

`pnpm test` checks that movements can be told apart, that an activity can be saved, and that the original trigger and sound rules still hold. The local runtime is split into `packages/`: a shareable activity template never includes captured poses, and those poses stay in a separate calibration used only on this device.
