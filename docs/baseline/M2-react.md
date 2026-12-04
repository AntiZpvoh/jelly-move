# M2 React shell

The therapist pages now run from `apps/web`. `pnpm dev` and `pnpm build` build that app, and the static files still land in `dist/`. There is no account and no cloud save.

| Route | Screen |
|---|---|
| `/` | Redirects to My Library |
| `/library` | Activities on this device. The signed-in name sits beside the account button. |
| `/studio/new`, `/studio/:id/:step` | Name, Movements, Camera, Sound, Try |
| `/local/play/:localId` | Play for one local activity |
| `/explore` | Empty community list |
| `/legacy.html` | Previous pages, same browser storage |

The camera and the synth are created after a page is shown or after a click, not while React is rendering. Leaving Camera, Try, or Play closes the camera. A start that resolves after the page is gone does not keep the camera on. Strict Mode’s extra mount still ends with one camera. Hiding the browser tab closes the camera; showing it opens the camera again when the step still needs it.

Captured poses stay in the existing device storage. The shareable template split from M1 is unchanged.

## Checks

`pnpm test`: 71 passed. That includes the previous activity, trigger, audio, backup, schema, and runtime tests, plus the five-step gate, the played-versus-muted cue, a stale camera open, overlapping opens, and a Strict Mode mount followed by unmount. `pnpm build` writes `dist/`. Camera hardware was not re-run in this pass; the camera step did open in the browser check.
