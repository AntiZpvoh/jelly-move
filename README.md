# Jelly Move

A movement-to-music tool for music therapists. Name the movements, show them to the camera, then give each one a sound.

## Run

```bash
npm install
npm test
npm run dev
```

Open the localhost address from the terminal. The camera needs localhost or HTTPS.

## How to use

1. Create an activity and give it a name.
2. Name the movements in words the participant understands. Rest is the pose they return to.
3. Press Capture and hold the pose for about two seconds. Capture every movement, including rest.
4. For every movement except rest, pick one to three notes. Listen first if you want.
5. Press Try. Return to rest, then do a movement. A different movement can play next. The same one plays again after rest.

Activities stay in this browser. The camera picture is not stored or uploaded.

If two movements look too alike, the page asks you to make them more different and capture each again.

## For developers

The page finds the body with MediaPipe Pose Landmarker Full. The model and its runtime are stored in `public/models/pose/` and `public/vendor/mediapipe/wasm/`, so opening the camera does not download them. What the therapist captures are body positions, and the browser learns the movements from those positions. Older saved activities keep their names and notes; their captured poses need to be recorded again.

`npm test` checks that movements can be told apart, that an activity can be saved, and that the original trigger and sound rules still hold.
