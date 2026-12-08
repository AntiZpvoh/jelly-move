# ADR 0020 — A quick movement plays when it is recognized

A fast change of pose is recognized on that movement, and the sound starts then. The pose filter follows a quick motion within a frame, and still smooths small jitter while the body is nearly still. A playable movement sounds after it has been the best match for 50 ms. A different movement can sound 50 ms after the previous one, without returning to rest. The same movement still sounds only once until rest, and rest arms it again after 80 ms. One rejected frame still clears that wait, so a flicker does not play. A gap over 250 ms still waits for rest.

Already saved and shared activities use these timings the next time they play. The numbers stored on a shared activity stay as they were, so an activity that was already published still opens. Play and Try read the timings from the session, not from those stored numbers.

This replaces the 150 ms hold, the 200 ms rest, and the 300 ms cooldown recorded in `docs/baseline/M0-baseline.md`.
