# ADR 0022 — A modest lead is enough to play the nearest movement

The sound uses the nearest taught movement once that movement leads the next one by a small margin. On the usual setting the lead is 0.1, where it used to be 0.35. Loose is 0.05 and strict is 0.2. The frame that passes the line still sounds immediately. A near tie does not play, and a pose outside the taught range does not play.

Already saved and shared activities use these lines the next time they play. Choosing a looser or stricter match in the activity still uses that choice.

This replaces the 0.2, 0.35, and 0.55 separation lines recorded in `docs/Jelly-Move-Platform-Migration-Design-v1.0-EN.md`.
