# ADR 0021 — The sound starts on the frame the movement is recognized

A playable movement sounds on the frame it is recognized. A different movement sounds on the frame it replaces the previous one. Rest arms the same movement again on the frame rest is recognized. The note is placed on the current audio time. The player does not add a tenth of a second before the attack, and it does not wait for a later frame to confirm a pose that has already passed the line.

Holding one movement still sounds only once. A frame under the confidence line, a lost body, or a gap over 250 ms still does not sound, and the gap still waits for rest. The picture on screen can stay a little smoother than the pose used for recognition, so the drawing does not have to lag the note.

Already saved and shared activities use this the next time they play.

This replaces the 50 ms confirmation, the 80 ms rest, and the 50 ms gap in `docs/adr/0020-quick-movement.md`.
