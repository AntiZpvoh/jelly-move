# Jelly Move — Platform Migration Design

> Version: 1.0-draft | Status: Proposed / implementation-ready architecture, pending integration validation
> Baseline: user-provided `jelly-move-main.zip`, ZIP comment commit `0eb9ee2a8389b93670b1cc52b7cb8a330d00a41b`, package version 0.1.0.
> Purpose: migrate from a local movement-to-music tool to a community Activity platform where music therapists can Create / Play / Share / Remix.
> This document specifies the target product and engineering migration, not completed functionality. Both the product interface and engineering documentation use English.

## 0. Executive summary

Jelly Move's core asset is the Activity, not an individual AI model. An Activity contains understandable movement instructions, recognition methods, musical mappings, activity guidance, and sharing metadata. Individual clients' pose samples and personalized calibration do not belong in public Activities.

The migration uses a single Git repository, a modular TypeScript monorepo, a React + Vite frontend, and a Supabase backend. The browser continues to handle camera capture, MediaPipe, movement recognition, and Tone.js audio without sending live video or body features to the cloud. Preserve existing demonstration-based movement learning; first implement shareable templates requiring local Teach/Calibrate, then gradually add rule-based movements that do not require repeated demonstrations. Do not rewrite the entire runtime at once for platformization.

Minimum platform loop: A creates an Activity → demonstrates and tests locally → publishes a template without body samples → B discovers the template in Explore → calibrates locally and plays → B remixes it into an independent draft → publishes the derivative → the original remains unchanged and attribution is traceable.

### Architecture decision records

| ID | Decision | Rationale |
|---|---|---|
| ADR-01 | Single-repository pnpm workspace; independent web / Supabase deployments | One commit can cover schema, editor, runtime, and database changes |
| ADR-02 | Prioritize MediaPipe Full and the existing demonstration classifier | Already implemented in the ZIP; avoid duplicate development |
| ADR-03 | Separate Activity Template from Local Calibration | Share without distributing body data; enable reuse across clients |
| ADR-04 | Immutable published revisions; Remix pins the source revision | Reproducibility and independent creation |
| ADR-05 | Preserve existing Rest / different movement trigger semantics | Consistent with PRODUCT.md and tests; do not silently revert to the earlier strict global Rest mode |
| ADR-06 | Public works require explicit licensing; CC BY 4.0 for the first release | Reduce adaptation-rule complexity; subject to product/legal review |
| ADR-07 | No client accounts or cloud client records in the first release | Reduce identity, privacy, and clinical data risks |
| ADR-08 | Generated cover presets and built-in instrument assets by default; no arbitrary file/code uploads | Control moderation, licensing, and execution risks |

## 1. As-is: ZIP-based source code review

### 1.1 Existing implementation

| Evidence (existing paths) | Current behavior | Migration |
|---|---|---|
| `package.json`, `vite.config.js` | ESM JavaScript + Vite ^6.4.1; MediaPipe tasks-vision 0.10.35; Tone ^15.1.22; npm lockfile | Establish pnpm lockfile, initially retain dependency versions, and upgrade separately |
| `index.html`, `src/main.js`, `src/design-ui.js`, `src/styles.css` | Native DOM; five-step wizard, Library, standalone Play; main manages runtime loop, state, storage, and events | Replace UI incrementally and extract runtime; preserve existing copy and styling |
| `src/activity.js` | UUID, name, movements (id/name/notes), samples, strictness, volumeDb, updatedAt; fixed silent Rest; C/D/E/G/A, 1–3 notes, octaves 3–5 | Explicit schema and migration adapter |
| `src/activity-store.js` | LocalStorage `jelly-move.activities.v2`; reads v1 and filters legacy vectors; list/create/save/remove | Preserve reading and export; add asynchronous repository |
| `src/body-model.js` | 13 body parts × (x,y,z,visibility mask) = 52 dimensions; shoulder-width normalization; nearest centroid; at least 8 samples per class; within-training separability check | Preserve algorithm, extract independent pure functions, strengthen validation |
| `src/pose.js`, `src/pose-frame.js`, `src/smooth-pose.js` | MediaPipe Full, VIDEO, numPoses=1, GPU→CPU; mirror adaptation; One Euro-style filtering; local camera resource cleanup | Preserve and extract tracker adapter; specify target selection and tracking-loss policies |
| `public/models/pose/`, `public/vendor/mediapipe/wasm/` | Local task / WASM assets; inference does not require an external CDN | Migrate static paths; verify deployment MIME, caching, and model versions |
| `src/trigger.js`, `src/config.js` | WAIT_NEUTRAL → ARMED → LOCKED; different movements can trigger consecutively; holding the same movement does not repeat; 150/200/300/250ms parameters | Migrate and preserve semantics; fix candidate stability timing boundaries |
| `src/audio.js`, `src/mapping.js` | Tone.PolySynth triangle wave, default -18dB, 0.35s, velocity .55; mute and dispose supported | Retain soft synth; deliver samplers/strumming separately |
| `src/profile.js`, `src/profile-store.js`, `src/model-source.js`, `src/interpret.js` | Early profile, model URL, and classification helper code; current main does not import these files | Temporarily retain compatibility tests; confirm all callers before moving to legacy or deleting; do not use as the new platform domain model |
| `PRODUCT.md`, `DESIGN.md` | English UI; calm/clear/bodily; Lovable cream/charcoal; no engineering jargon | Preserve visual and usability principles; add community rules |
| `tests/*.test.js` | Actual `npm test` result: 46/46 pass | Migration regression gate; do not reduce behavioral coverage |

The existing repository has no React, TypeScript, account system, cloud database, actual published revisions, or Remix. There is no evidence that guitar samples have been implemented. The existing demonstration classifier is neither Teachable Machine nor neural-network retraining; it constructs features from MediaPipe world coordinates and computes a centroid for each class. Classification confidence is a distance-difference score, not a calibrated probability. Within-training separability checks do not establish cross-person generalization.

### 1.2 Risks to fix rather than migrate unchanged

- `activity-store.js` currently validates mainly vector length. Validate finite values, masks, movementId, and size limits; do not silently discard corrupt data; imports must not execute code.
- `body-model.js` relies on both shoulders being visible and uses a uniform distance metric. Occlusion, seated positions, and localized movements may affect classification; numPoses=1 is not identity locking.
- `trigger.js` may retain a candidate when confidence for the same class is low, clearing it only for empty predictions. Reset the stability window on any invalid observation. Add tests for tracking loss and excessive frame gaps.
- In `main.js`, Play counts still increase when muted/unready, with a generic Muted message. Distinguish detected / played / suppressed to avoid treating recognition counts as therapeutic outcomes.
- The five-step UI and global state are tightly coupled. Test resource cleanup during asynchronous startup/exit and repeated mounts; do not create cameras or AudioContexts directly during React render.
- The existing README states A→B can trigger directly, and B→A may also trigger. If every repeated movement must return to Rest first, introduce this as an explicit new policy, not an accidental behavior change.

## 2. Product scope

### 2.1 Users and permissions

- Creator / Therapist: registered users can create, save, publish, bookmark, use, and Remix; other authors cannot edit their works. Therapist identity is self-declared in the first release, not credential verification.
- Participant / Client: enters local Play through the therapist without an account and does not see Studio or community profiles.
- Visitor: can browse public works, read details, and use them locally without signing in; bookmarking, cloud saving, publishing, and Remix require sign-in. Local creation followed by explicit import is supported.
- Moderator: restricted backend role for reports and takedowns; does not automatically gain access to data on client devices.

### 2.2 MVP P0 / P1 / non-goals

P0: preserve all core tool behavior; Activity schema, private drafts, cloud saving, public publishing, immutable versions, Explore, details, bookmarks, copyable links, Use + local Teach, Remix + attribution, RLS, reporting/takedowns, and existing Activity import/export.

P1: rule-based movements, calibration relative to comfortable movement range, guitar samples and strumming, unlisted sharing, improved caching, creator profiles, more instruments, and mobile optimization. Guitar can be delivered independently earlier if needed, but must not block the platform loop.

Explicit non-goals: client accounts and health records, patient management/EHR, diagnosis, clinical efficacy ratings, camera image/video uploads, simultaneous multi-person tracking, AI-generated music, comments/direct messages, paid marketplace, microservices/Kubernetes. No executable user scripts or arbitrary model file URLs in the first release.

### 2.3 Product success metrics (non-clinical)

First-creation completion rate, detail-to-Ready/Play completion rate, valid publication count, cross-author reuse count, post-Remix republication rate, failure rate, audio startup time, and false-trigger reports. If product analytics are collected, record only coarse interface actions; never send joint coordinates, samples, client identifiers, or therapy session events. No third-party session replay by default.

## 3. Information architecture & workflows

### 3.1 Routes and navigation

| Route | Screen | Permissions |
|---|---|---|
| `/` or `/explore` | Explore: search, filters, community Activities | Public |
| `/activity/:id` | Current public revision details | Visibility check |
| `/activity/:id/versions/:versionId` | Pinned historical revision details | Visibility/takedown check |
| `/studio/new` | Creation wizard | Local guest or signed-in user |
| `/studio/:id` | Draft editing | Owner |
| `/library` | My activities / Saved / On this device | Separate signed-in and local sections |
| `/play/:activityId/:versionId` | Setup → Play | Revision access check; no client account required |
| `/local/play/:localId` | Local Activity Play | Device-local |
| `/auth` | Sign in, sign up, sign out | Public |
| `/creator/:id` | Public creator profile | P1 |

Navigation: Explore / Studio / My Library. Play is a focused task route entered from details, Library, or Try; it need not occupy a permanent global navigation item. Close camera and audio before leaving Play. Preserve the originating page for navigation back without losing drafts.

### 3.2 Flow A — Create & Publish

```mermaid
flowchart TD
  A[Name] --> B[Movements and instructions]
  B --> C[Camera: teach rest and poses locally]
  C --> D[Sound: notes and preview]
  D --> E[Try]
  E --> F[Save draft]
  F --> G[Publish review]
  G --> H{Validate template and consent to license}
  H -->|Invalid| G
  H -->|Valid| I[Published revision]
  I --> J[Share link / Explore]
```

Preserve the existing five-step interaction. Movements adds portable instructions (e.g., Raise your right hand as far as comfortable), body-part tags, and seated/standing guidance; templates do not store captured results. Local Capture in Camera supports author validation. Sound retains the pentatonic scale and 1–3 notes for the first release. Try uses the same runtime. Save local validation status and explain before publishing that validation applies only to the current device/demonstrator. Any draft edit affecting movement or audio invalidates validation. Add description, instructions, goals (self-described intended uses), tags, license, and privacy confirmation to the publishing form. Allow saving template drafts to the cloud, but prevent publishing before validation (frontend workflow control plus backend structural validation; do not claim the backend can verify clinical suitability or actual trial playback).

### 3.3 Flow B — Discover & Use & Play

```mermaid
flowchart TD
  A[Explore or shared link] --> B[Activity detail / Listen]
  B --> C[Use activity]
  C --> D[Pin revision and load local assets]
  D --> E{Compatible local calibration exists?}
  E -->|No| F[Teach rest and movements / Calibrate]
  E -->|Yes| G[Confirm participant and setup]
  F --> H[Test and confirm readiness]
  G --> H
  H --> I[Play full-screen]
  I --> J[Pause / mute / stop]
  J --> K[Local summary then clear]
```

Direct use of a public Activity means no need to copy or edit the work, not a guarantee of recognition for every body without calibration. Demonstration-based recognition requires capturing the local participant's comfortable poses (the therapist may operate the UI). Store data in session memory by default; persist only after an explicit Remember on this device choice with a shared-device risk notice. Before reuse, confirm the participant, camera orientation, recognition algorithm version, and movement signature. If calibration fails, retry, choose another Activity, or exit; never force a standard pose. The pinned revision does not refresh automatically during a session.

### 3.4 Flow C — Remix & Republish

```mermaid
flowchart LR
  A[Published revision] --> B[Remix]
  B --> C[New owner / independent draft]
  C --> D[Edit moves and sounds]
  D --> E[Teach and test locally]
  E --> F[Publish new revision]
  F --> G[Credit source revision]
```

The server creates a new activity UUID from the source revision, copies allowlisted template fields, assigns the author, and establishes parentVersionId/rootActivityId. Never copy calibration, samples, bookmarks, or sessions. Preserve movement IDs for source comparison, but reconfirm or recreate local calibration for a Remix. An author's own new revision is not a Remix; other users need not fork the repository, and no merge-back operation is provided. Display Remixed from, author, version, change description, and ancestry. If the source becomes invisible or is taken down, retain required attribution/source IDs without continuing to publish prohibited content.

### 3.5 Flow D — Publish & Share lifecycle

Draft (editable) → Published v1 (immutable); further editing creates a new draft (based on v1) → Published v2. Takedown/archive stops new access and distribution. Separate the Activity identity from revision content; read all public titles, descriptions, rules, and licenses from the published snapshot. Ordinary share links point to the latest visible revision; pinned links explicitly show the version. Bookmarks follow the activity; Play/Remix pin versionId. Users actively choose whether to accept update prompts. Downloaded data cannot be remotely recalled; do not promise to revoke offline copies or adaptations already lawfully licensed.

## 4. Target architecture

```mermaid
flowchart TB
  subgraph Web[React Vite Web App]
    UI[Explore / Studio / Library / Play]
    Repo[Activity repository / query cache]
    RT[Activity runtime controller]
    Local[Local calibration and legacy storage]
    Motion[MediaPipe + feature extraction + recognizer]
    Trigger[Discrete trigger]
    Audio[Tone.js audio]
    UI --> Repo
    UI --> RT
    RT --> Local
    RT --> Motion --> Trigger --> Audio
  end
  subgraph Cloud[Supabase]
    Auth[Auth]
    API[Validated commands / read API]
    DB[(Postgres + RLS)]
    Assets[Approved asset storage]
    API --> DB
    API --> Assets
    Auth --> API
  end
  Repo -->|Templates and account only| API
  Repo --> Auth
```

There is no upstream channel for live frames, body features, audio events, or client identifiers. After loading an Activity, a prepared Play session does not depend on the cloud during a temporary disconnection; offline startup is not guaranteed for uncached models/samples. The cloud handles sharing and permissions, not inference.

### 4.1 Monorepo layout (target structure, extracted in stages)

```text
jelly-move/
  apps/web/                  # React + Vite routes / feature UI
    public/models/pose/       # existing model
    public/vendor/mediapipe/  # existing WASM
    src/features/{explore,studio,library,play,auth}/
    src/services/             # repository adapters, query hooks
  packages/activity-core/    # pure types / Zod schemas / codecs / migration
  packages/motion-engine/    # tracker, body features, recognizers, calibration
  packages/trigger-engine/   # deterministic pure state machine
  packages/audio-engine/     # Tone adapter, instrument registry
  packages/activity-runtime/ # orchestration and lifecycle
  packages/database/        # generated DB types, data access helpers
  packages/ui/              # optional extraction after second consumer
  supabase/migrations/       # schema, RLS, functions, indexes
  supabase/functions/        # auth / publish / remix / moderation commands
  supabase/tests/            # policy & transaction tests
  docs/                     # this spec, ADRs, test plans
  tests/legacy/              # baseline tests until mapped to modules
  AGENTS.md
  pnpm-workspace.yaml
  pnpm-lock.yaml
  package.json
```

Establish activity-core and runtime boundaries first, then migrate existing JS files to TS in batches. Use allowJs as a transition if helpful rather than changing everything at once. pnpm workspace is sufficient; introduce Turborepo later if needed. Delete the existing package-lock only after successful migration verification. `activity-core` has no React, DOM, Tone, or Supabase dependencies. Runtime depends on motion/trigger/audio through interfaces; UI handles presentation and user operations; database access must not enter the real-time frame loop. Backend code can reuse the pure schema package through build/bundling; do not assume Supabase Edge/Deno automatically supports workspace symlinks. CI must verify deployable artifacts.

### 4.2 Source-to-target mapping

| Existing | Target | Action |
|---|---|---|
| `activity.js` | activity-core + Studio form helpers | extract pure note/name helpers; split DTO |
| `activity-store.js` | LocalLegacyRepository + CloudActivityRepository | preserve v1/v2 import; async interface |
| `body-model.js`, `pose-frame.js`, `smooth-pose.js` | motion-engine | preserve algorithms and fixtures |
| `pose.js` | motion-engine browser tracker + web preview renderer | separate DOM/canvas drawing |
| `trigger.js` | trigger-engine | preserve current semantics; improve invalid-frame behavior |
| `audio.js`, `mapping.js` | audio-engine | preserve existing adapter; extend registry |
| `main.js` | activity-runtime + route controllers/hooks | extract shared Try/Play, eliminate globals |
| `design-ui.js`, `index.html`, `styles.css` | apps/web feature UI | keep English and tokens; React migration |
| profile-era modules | legacy compatibility | verify references/tests before deletion |
| `tests/*.test.js` | existing node:test initially, Vitest where helpful | keep behavior assertions; add Playwright |

### 4.3 Runtime contract

```ts
interface Tracker {
  start(): Promise<void>;
  nextFrame(): Promise<PoseFrame | null>;
  stop(): void;
  dispose(): void;
}
interface Recognizer {
  classify(frame: PoseFrame): Recognition;
  reset(): void;
}
interface AudioEngine {
  unlock(): Promise<void>;
  prepare(outputs: MusicOutput[]): Promise<void>;
  play(output: MusicOutput): { played: boolean; reason?: string };
  setMuted(value: boolean): void;
  stopAll(): void;
  dispose(): void;
}
```

Runtime exposes `prepare`, `start`, `pause`, `resume`, `mute`, `stop`, `dispose` and typed UI events, not raw per-frame state in global React stores. Start/stop operations use generation token or AbortController; stale async results must release acquired resources. Try and Play use one runtime with different presentation. Play waits for camera/model/audio readiness and stable Rest. Pause stops queued sounds and inference (camera release policy may reopen on resume); resume resets trigger and requires Rest. Stop/navigation/unmount/page hidden cancel pending events and release camera/audio appropriately. Ensure React StrictMode double mount doesn't duplicate loops. Error states provide plain-language recovery.

## 5. Domain model and Activity schema

### 5.1 Separation

`Activity` = stable identity/owner/current public revision pointer. `ActivityDraft` = mutable candidate content and revision counter. `ActivityVersion` = immutable shareable snapshot. `LocalCalibration` = private captured examples plus optional model cache; no upload. `Session` = ephemeral runtime snapshot + local calibration + transient counts. A template is not itself a trained pose classifier.

### 5.2 Shared JSON payload (P0 example)

```json
{
  "schemaVersion": 1,
  "runtimeContractVersion": 1,
  "title": "Gentle Reaching",
  "description": "Make music through comfortable reaching movements.",
  "instructions": "Teach the resting pose and each movement before starting.",
  "tags": ["upper-limb", "seated", "soft-synth"],
  "suggestedGoals": ["active-participation", "range-of-motion"],
  "recognition": {
    "kind": "demonstration-centroid",
    "featureVersion": "shoulder-normalized-52-v1",
    "tracker": "mediapipe-pose-full",
    "strictness": "normal"
  },
  "trigger": {
    "kind": "discrete",
    "policy": "legacy-switchable",
    "activationHoldMs": 150,
    "restHoldMs": 200,
    "cooldownMs": 300,
    "maxFrameGapMs": 250
  },
  "movements": [
    {"id": "rest", "name": "Rest", "instruction": "Return to a comfortable resting pose.", "output": null},
    {"id": "m-right", "name": "Right hand reach", "instruction": "Reach with your right hand within your comfortable range.",
      "output": {"instrument": "soft-synth", "style": "block", "notes": ["C4", "E4"], "durationSeconds": 0.35, "velocity": 0.55}}
  ],
  "audio": {"volumeDb": -18},
  "coverPreset": "lavender-waves"
}
```

Metadata (`activityId`, ownerId, versionId, revision number, license, source version, publishedAt) are server-controlled envelope fields, not trusted client claims. Version payload includes title/description for consistency. Schema version describes format, runtime contract describes semantics, feature version describes vector compatibility, activity revision is an author's publication sequence; do not conflate them.

P0 validator: exact object allowlist (reject unknown keys), JSON serialized payload ≤64 KiB (proposed), title 1–100 chars, description ≤1000, instructions ≤4000, max 16 movements including exactly one `rest`, unique IDs/names (case-insensitive), all non-rest 1–3 valid C/D/E/G/A notes in octaves 3–5, Rest output null, finite numeric fields with conservative bounds, enums for recognizer/trigger/instrument/style, allowed tags/cover presets, no arbitrary URLs or HTML. Future instrument variants are discriminated unions with per-instrument note/range rules. Draft may be incomplete; publication must pass strict validator. Server validates even if client says tested. Use schema fixtures for valid/invalid data and migration compatibility.

Suggested engineering bounds: velocity 0.05–0.8; duration .1–3s; volume -45 to -6dB; hold 50–1500ms; cooldown 100–2000ms; max gap 100–1000ms. These are software guardrails, not hearing-safe SPL or clinical recommendations; device volume control and therapist judgment remain necessary. P0 may fix timing at legacy defaults instead of exposing sliders.

### 5.3 Local calibration

```ts
interface LocalCalibration {
  id: string;
  activityId: string;
  versionId: string | null; // null for local draft
  movementSignature: string;
  featureVersion: string;
  trackerAssetVersion: string;
  createdAt: string;
  samples: { movementId: string; vector: number[] }[];
  // no participant name, diagnosis, raw image, video or cloud identity
}
```

Use in-memory by default; optional IndexedDB device-local save, explicitly selected and deletable. Store per browser origin; separate account-local namespaces if needed and clear or lock on logout. Hash recognition settings + stable movement IDs + instructions + feature/model version to detect invalidation; music-only updates can reuse a confirmed compatible calibration, not automatically share it between people. Vector length 52, finite coordinates, mask 0/1, known IDs, min 8 valid samples/class, proposed max 32/class. Cache derived centroids only locally and rebuild on incompatibility. No persistence of session counts by default. On a shared device provide Forget local calibration / Clear local data; avoid promising encryption unless implemented. Camera permissions and local data remain under browser/device control.

### 5.4 P1 recognizer extension

Add `joint-rule` discriminant with declarative metric, side, relative activation/reset ratios, hold time, required landmarks. Measure within comfortable range and normalize relative to baseline; require min range above noise, direction-aware thresholds, hysteresis. No arbitrary expression eval. `demo-centroid` remains for therapist-defined poses, rules provide reusable common actions. Independent movement channels are a later explicitly versioned trigger policy; P0 remains single best class. A third-party source model is out of scope.

## 6. Backend persistence and security

### 6.1 PostgreSQL logical schema

| Table | Key fields and constraints |
|---|---|
| `profiles` | id uuid PK → auth.users; display_name, optional safe avatar preset; public view excludes email |
| `activities` | id uuid PK, owner_id FK, current_version_id nullable, created_at, updated_at, archived_at, distribution_state; owner immutable |
| `activity_drafts` | activity_id PK/FK, base_version_id nullable, payload jsonb, draft_revision int, updated_at; one mutable draft/activity |
| `activity_versions` | id uuid PK, activity_id FK, version_number int, payload jsonb, license, visibility, published_at, attribution snapshot, content_hash; unique(activity_id, version_number) |
| `activity_lineage` | child_activity_id PK, source_version_id FK, root_activity_id FK, source_author_display, created_at; immutable origin |
| `bookmarks` | user_id + activity_id composite PK, created_at |
| `activity_reports` | id, reporter_id, target_version_id, reason enum, details bounded, status, created_at |
| `moderation_actions` | actor_id, target, reason, state, timestamp; append-only, restricted |
| `command_requests` | caller_id, command, idempotency_key, result_reference; unique triple, bounded retention |
| `legacy_imports` | owner_id, legacy_id, activity_id, imported_at; unique(owner_id, legacy_id) |

Use `timestamptz`, DB-generated timestamps/UUID, FK constraints, check enums and revision >0, composite constraints to ensure current_version belongs to its activity. No cascade deleting a source revision referenced by a Remix; retain minimal provenance tombstone and handle account deletion/privacy separately. Version payload and license immutable; visibility access decisions and moderation state are separate mutable controls or restricted metadata, not content mutation. For P0 public/private only: private draft, public published. P1 unlisted needs non-guessable token/capability via controlled lookup, no broad anonymous select; not a privacy guarantee if link is forwarded.

Index: public current activity join and published_at desc/id; FTS GIN on published title/description and instructions if needed; tags GIN; owner_id, version FK, source_version_id, bookmarks user_id. Cursor pagination (publishedAt, id), default 20 max 50. Never include drafts in Explore. Historical revisions may be read when their distribution state allows, but search only current public revision.

### 6.2 Access matrix (enforced in DB/backend, not just UI)

| Resource | Anonymous | Auth non-owner | Owner | Moderator |
|---|---|---|---|---|
| Active public version/detail | read | read | read | read |
| Draft | none | none | read/edit through validated commands | none by default |
| Publish/revise | none | none | command | none |
| Remix source | none (login required) | command on permitted visible version | command | same as account |
| Bookmark | none | own only | own only | own only |
| Private profile/account data | none | own only | own only | minimum necessary |
| Reports | none | create own; no others' reports | same | review |
| Hide/archive | none | none | archive own via command | moderation command |

Enable RLS on all exposed tables; default deny; `auth.uid()` for owner policies; explicit grants. Expose only public projection fields; SQL views must not bypass underlying access checks (security invoker or controlled API). Revoke direct INSERT/UPDATE/DELETE on immutable versions, lineage and publication pointer from browser roles. Do not let caller supply ownerId, publish timestamp, moderation role, source attribution or version number. Admin roles only trusted server-managed claims/table. No service-role or secret key in frontend `VITE_*`. Rate limit write commands and reports. CSP, HTTPS, output text escaping, sanitized Markdown if used; no user-supplied executable HTML or remote models. No arbitrary URL fetch on server; no client-supplied custom storage paths. Restrict CORS to expected origins; check auth/authorization in each function. Model/assets version pin and license manifest.

### 6.3 Commands and transaction boundaries

Use Supabase SDK for safe RLS-protected reads; validated Edge Function or RPC commands for writes. Shared schema validation in server function plus DB constraints. For publish/remix, use one transaction in Postgres RPC, not multiple independent HTTP mutations. Prefer least-privilege invoker where practical; if using security definer, fixed search_path, schema-qualified objects, revoke PUBLIC execute, explicit caller and access checks; if only server role can invoke, derive caller from verified JWT and check in trusted command, never accept arbitrary user ID from frontend. Audit roles and test direct REST bypass.

| Command | Input | Server behavior |
|---|---|---|
| `createDraft` | template, idempotencyKey | create owner-bound activity+draft transaction |
| `saveDraft` | activityId, expectedDraftRevision, payload | validate draft, compare-and-swap, increment revision; 409 conflict |
| `publishActivity` | activityId, expectedDraftRevision, license, idempotencyKey | lock activity/draft, verify owner & complete template, license and moderation, allocate revision, insert snapshot, update pointer atomically |
| `remixActivity` | sourceVersionId, idempotencyKey | verify current access/license, copy only shareable fields, create independent owner activity/draft/lineage transaction |
| `archiveActivity` | activityId | verify owner, stop new distribution; no destructive lineage deletion |
| `setBookmark` | activityId, saved | own upsert/delete; visible when adding; allow remove if archived |
| `reportActivity` | versionId, reason, details | validate visibility, limit abuse, create restricted report |
| `importLegacy` | legacyId, sanitized template, idempotencyKey | owner-bound private draft, unique import record; no samples |

For retries, same caller/command/key + identical request returns original result; mismatched payload returns conflict. Publish transaction compares revision and serializes same activity; failed transactions must leave no half-published version. After publish, keep draft with base_version_id=new version or reset from snapshot consistently. UI indicates draft vs live, warns conflicts, never silently overwrites.

Read contracts: `listPublicActivities(query, filters, cursor)`, `getActivityDetail(id, versionId?)`, `listMyDrafts()`, `listBookmarks()`, `getLineage(versionId)`. Standard errors 400/401/403/404/409/429/503; avoid resource existence leaks for private rows; show actionable error messages. Query cache invalidated after writes. No realtime subscription required for MVP.

### 6.4 Publishing / moderation / licensing

P0 default all public publish actions require explicit CC BY 4.0 selection and acknowledgement; author can keep work private instead. Preserve source title, creator credit, source link/version, license and changes in every Remix. Original and derived templates contain no third-party media by default; bundled sample licenses handled separately. CC license choice, takedown policy, author deletion and retained attribution need review before public launch. No promise to revoke existing legitimate copies. Report categories privacy leak, unsafe/misleading instruction, copyright, abuse; moderator hide affects discoverability and new access, can suspend new remixes, retains minimal internal audit. Do not display “clinically approved” unless separately verified. Provide report and contact channel before open registration.

## 7. Runtime behavior and improvements

### 7.1 Preserve actual Mode A behavior

Current `trigger.js` is switchable latch, not the original v0.2 strict all-movement neutral gating. Adopt `legacy-switchable` contract: Rest must arm session; A held → one event; stable B after cooldown → B event without Rest; stable A after B may emit again; A held continuously never loops. Return to Rest re-arms. If product later wants strict `rest-between-events`, add separate policy and versioned behavior/tests.

| Condition | State / action |
|---|---|
| Start, resume, tracking loss, excessive frame gap | WAIT_REST; clear candidate/latch; no sound |
| Stable Rest for 200ms and cooled | ARMED |
| Stable accepted playable movement for 150ms, cooled, ARMED | LOCKED(id), emit exactly one event |
| LOCKED(id), same movement | no event |
| LOCKED(id), different stable movement | emit once and replace latch (legacy policy) |
| Low confidence/unknown | clear candidate stable timer; no new event |
| Pause / mute / stop | pause/stop cancels pending; mute suppresses audio without retroactive playback |

Current strictness thresholds .2/.35/.55 for distance separation, not legacy .85 probability. Default cooldown 300ms, gap 250ms. Timing use monotonic timestamps. Tests for interleaved invalid frames, no duplicate event, rest after occlusion, direct switch, pause/resume, stale asynchronous frames. Make user copy consistent with selected policy. Distinguish detection vs actual scheduled output; don't label suppressed audio as successful play.

### 7.2 Body tracking

Keep Full and local files; retain GPU fallback CPU and filter. Introduce versioned adapter for future Lite/Heavy, but don't silently reuse calibration across incompatible features. Benchmark on target hardware before switching. Main thread synchronous detectForVideo may block UI; first measure, then investigate worker inference with transferable frames and backpressure (only latest frame, one in flight; never queue stale frames). Verify CPU/GPU worker support and fallback, retain main-thread path if needed. Camera 720p ideal existing, optional resolution adaptation after measurement. Preview mirror must not swap anatomical left/right IDs. Single-person detection does not guarantee identity; require one participant in frame, therapist outside camera, pause on loss/uncertain subject. Validate seated and partially visible lower limbs. No claim of clinical-angle precision.

### 7.3 Audio

P0 preserve soft synth and 1–3 pentatonic notes. P1 add instrument registry (`soft-synth`, `piano`, `guitar-nylon`) and `block`, `pluck`, `strum`, `arpeggio` variants; only allow approved asset packs. Guitar using Tone.Sampler preloaded samples, scheduled ascending/descending string voicings (C: C3 E3 G3 C4 E4, e.g. 30ms spacing); distinguish chord from individual note. Downstroke/Upstroke determined by ordered strings. Limit polyphony and volume; cancel future scheduled notes on mute/stop/route change; test release tails. First interaction unlocks browser audio; failure message and retry; avoid new fetch on motion event. Verify sample license before bundling and verify actual sound, no assertion that guitar currently exists.

## 8. UI and accessibility

Inherit `PRODUCT.md` / `DESIGN.md` rather than introducing another visual system: cream #f7f4ed, charcoal #1c1c1c, muted #5f5f5d, borders #eceae4; primary 6px radius, cards 12px, no heavy shadows, English UI, 44px min targets, reduced motion. Use supplied logo in `statics/logo.png` after checking transparent/background treatment; no new logo required. Avoid confidence numbers, ms, technical model labels in primary therapist flow. Advanced diagnostics may be developer-only.

Explore: searchable cards with preset cover, title, author, instrument, position/body part, Remix indication; empty/loading/error states; query/filter reflected in URL; detail shows instructions, movement→sound preview, suggested goals disclaimer, version/source/license, prominent Use Activity and secondary Remix, bookmark/share/report.

Studio: one step at a time, camera on body steps only; publish review separate from core creation. My Library: My drafts / Published / Saved / On this device, status and update indicator. Play: activity name, camera preview optional, large readable cue, note feedback, Pause/Mute/Stop; no account UI, no prompts demanding movements beyond comfort. Use keyboard navigation, focus trap/return in dialogs, screen-reader status announcements throttled to avoid flooding, text not color-only status, accessible camera permission/retry. Don't use “failure” language for a participant's limited movement. Mobile portrait and tablet layout; test real devices.

## 9. Existing local Activity migration

1. Release backup/export UI before any destructive change. Read `jelly-move.activities.v2` and existing v1 fallback; preserve originals unchanged. If hosting origin changes, browser storage won't transfer; offer export from old origin and import to new one.
2. Parse and validate every record individually; show import preview, valid/invalid counts, duplicates, incomplete entries. Keep name, movement ID/name/notes, strictness, volume and updatedAt. Convert rest→output null; use existing soft synth defaults. Incomplete drafts can be saved privately, not published.
3. Split samples out into LocalCalibration; check current 52-dim feature compatibility and values. Older invalid samples are not reused; preserve activity names/notes and mark Teach needed. Never upload original raw legacy JSON or sample vectors. Export sharing template by default; optional explicit device backup with warning kept separate.
4. Ask authenticated owner to select local activities to import. Use idempotent import command keyed by owner + legacy ID, return new cloud ID; keep local→cloud mapping and local calibration linkage. Treat guest data on shared browser as not automatically belonging to newly logged-in user.
5. Import produces private draft, no automatic public publish. After confirmation, compare template round-trip and optionally run local test. Keep old data until user explicitly removes it. Retry safe; show partial failure and allow export; never silently replace cloud data.
6. Temporary rollback route/feature flag runs previous local editor/player using unchanged storage, with separate keys for new state. Do not dual-write incompatible schemas. Maintain schema migration pure functions and golden fixtures; version adapters read older published snapshots without altering them.

## 10. Delivery plan and merge gates

| Milestone | Deliverables | Exit criteria |
|---|---|---|
| M0 Baseline | tag current snapshot; document dependencies and assets; record tests and browser checklist; backup/export | 46 baseline tests pass, existing manual camera/audio behavior recorded; no data loss |
| M1 Modular local runtime | pnpm workspace, activity-core schemas, motion/trigger/audio/runtime interfaces, legacy adapter; progressively TS | pure test suite passes; local old Activity still plays; no cloud dependency; privacy split tested |
| M2 React migration | route shell, Library, five-step Studio, Play and local import; retain visual tokens | existing feature parity, camera cleanup and React lifecycle tests; old origin backup path |
| M3 Cloud private library | Supabase migrations/auth/RLS, draft commands, optimistic concurrency, signed-in library, import | two accounts cannot read/change each other's drafts; idempotent import; logout local isolation |
| M4 Publish & Explore | immutable version transaction, public details/search/filter, bookmark/share, Use with local Teach | A publishes, B can discover and play after calibration; no sample data in API requests; revision race tests |
| M5 Remix & safety | lineage, attribution, republish, archive/report/moderation, license review | end-to-end A→B Remix→B publish; source unchanged; hidden item not discoverable; security review |
| M6 Extensions (P1) | rule recognizer, guitar, performance tuning, optional unlisted | feature-specific tests and device benchmark; no regression |

Each milestone one or more focused PRs; not one big rewrite. M1 and M2 may interleave by feature, but keep a runnable local experience at every merge. M4 can ship to private beta; open public registration only after M5. Feature flags gate cloud workflows, not security checks. Avoid splitting code repos or adding dedicated API server without measured need.

### Coding Agent implementation backlog (suggested order)

- JM-001 Baseline tests and fixture snapshot; add legacy export/restore tests.
- JM-002 Canonical Template / LocalCalibration schemas, conversion functions and forbidden-field tests.
- JM-003 Extract tracker/recognizer/trigger/audio with injected clocks and audio fakes; fix stable window and status distinctions.
- JM-004 Shared runtime controller; lifecycle race tests and Try/Play parity.
- JM-005 pnpm/TS/React shell and local repository UI; preserve design and behavior.
- JM-006 Supabase schema, RLS, role grants, local integration setup; policy tests before UI integration.
- JM-007 Auth, private draft repository, conflict UI, local import.
- JM-008 Publish transaction, immutable snapshots, validation, Explore/detail/search.
- JM-009 Use with device-local calibration and revision pinning; session privacy test.
- JM-010 Remix transaction, lineage UI, bookmarks/share, attribution.
- JM-011 Archive/report/moderation, license/privacy notice, security review.
- JM-012 Browser/device QA, CI/CD, deployment and rollback runbook.

Every task includes tests, schema/docs updates where relevant and no unrelated refactoring. Root AGENTS.md should require reading this document, PRODUCT.md and DESIGN.md before modifying flows; do not expose backend keys or upload body data. Unknown requirements are recorded as ADRs, not silently chosen by agent.

## 11. Verification and acceptance

### 11.1 Automated and manual matrix

| Area | Required cases |
|---|---|
| Legacy regression | all 46 current tests or equivalent traced assertions; local create/edit/save/remove, old sample migration |
| Schema | unknown fields, injected samples/landmarks, NaN/Infinity from local input, malformed notes, duplicated IDs, rest output, oversized payload, unsupported version |
| Recognition | small variations, opposite arms, occlusion, head/shoulder only, insufficient classes, similar poses, seated, low-light, camera mirroring |
| Trigger | initial Rest, held pose once, switch A→B, A→Rest→A, invalid frames, low confidence reset, large gap, pause/resume |
| Audio | unlock by gesture, unready/muted/suspended distinctions, stop pending events, asset failure and no clipping in configured test cases |
| Lifecycle | repeated start/stop, navigation while camera permission pending, background tab, React remount, no orphan camera stream/RAF/audio |
| RLS | anonymous/owner/non-owner/moderator; direct REST writes denied; public reads allowed; draft/hidden access denied |
| Publication | validation failure no side effects; double submit same id; concurrent revisions; immutable content; stale save conflict |
| Remix | source version fixed; owner changed; source unchanged; no copied private fields; nested provenance; archived/downlisted behavior |
| Migration | v1/v2 import, invalid samples, repeated import, network failure, cross-origin export, unchanged original keys |
| Network/privacy | inspect requests during capture and Play; no camera/pose/sample/session payload; no third-party telemetry capture |
| Accessibility | keyboard, focus, reduced motion, screen reader, responsive and permission error flows |

Test tools: retain node:test initially; Vitest for migrated TS pure modules if useful; Playwright with fake media/tracker fixtures for deterministic flows; real hardware tests for model accuracy and audio; local Supabase integration with SQL/pgTAP or authenticated API tests. Mocks cannot replace real camera validation.

### 11.2 Proposed performance targets (not measured)

On a documented reference laptop/tablet and browser, target ≥20 processed frames/s when hardware permits; measure p50/p95 inference, frame gap, dropped frames, audio preparation and threshold-to-audio scheduling. Proposed p95 accepted-trigger→audio scheduling ≤50ms, overall stable-threshold-crossing→audio onset ≤300ms including 150ms hold; verify audible onset with loopback or other practical measurement, not just `Tone.now()`. Measure idle/peak memory and repeated session cleanup; define low-power fallback. Validate no repeated trigger on 10s held pose and no false sound during scripted tracking-loss sequence. These are engineering goals, not verified guarantees or clinical outcome targets.

### 11.3 Platform release acceptance scenario

A signs up → creates Gentle Reaching → locally teaches Rest & two movements → tests → publishes v1 → B logs in and finds it → B uses without copying → locally teaches different comfortable positions → hears notes → B remixes v1 and changes sound → publishes independent Activity → A's v1 unchanged → B sees attribution → A publishes v2 → B's lineage still points to v1 → ongoing Play stays pinned → unauthorized user cannot access drafts → moderation hide removes target from Explore and blocks new loads according to policy. Inspect network/DB to prove samples are absent. Test failed publish and remix retries. No public release until all P0 criteria pass.

## 12. Deployment / operations

Frontend Vercel (or equivalent static HTTPS) + Supabase separate projects for development/staging/production. Deploy independent from same repo. Configure SPA fallback without intercepting model/WASM assets; correct MIME and cache versioned static assets, no secrets in bundle. Keep local model/wasm asset sizes in build review; current archive contains ~44 MB uncompressed including multiple wasm variants and model; measure actual downloaded assets rather than assuming all are fetched. Self-host existing assets subject to license verification. Pin tested dependency versions and record checksums for model/feature version.

CI: install frozen pnpm lockfile → lint/typecheck → pure tests → build → local DB migrations + policy tests → browser tests → staged deploy. Database changes additive/backward-compatible first; deploy schema before dependent frontend; backup and tested restore before destructive migration. Roll back frontend to compatible release, disable community feature flags, preserve data, forward-fix DB where necessary. Separate credentials and projects; prevent preview deployments from production writes. Error logging redacts payloads, names, tokens, body metrics. Basic service status monitoring for Auth/DB/API, alerts for failed commands and unexpected access; no session replay. Document data export/delete, account deletion, incident handling and moderation escalation.

## 13. Risks and open decisions

| Risk / question | Decision / mitigation | Status |
|---|---|---|
| Shared template needs local reteaching for centroid mode | show Teach before Play; rule-based P1 for portable common moves | proposed, central tradeoff |
| Different subjects/occlusion/small movement | comfortable setup, local validation, no identity claims; evaluate intended population | unresolved empirical validation |
| Raw or derived body data accidentally shared | strict allowlist, separate store, server rejection, network tests | P0 release gate |
| Existing trigger policy differs from early design | preserve actual PRODUCT.md behavior; strict Rest policy optional later | proposed |
| Therapist account verification | self-declared initially, no verified badges | product decision pending |
| CC BY and sample assets | license review, attribution and takedown policy | legal/product review pending |
| Private/unlisted scope | P0 private drafts + public versions; unlisted P1 | proposed |
| Health/privacy compliance | no cloud clinical data; jurisdiction/institution review before clinical deployment, no HIPAA compliance claim | unresolved |
| Frontend rewrite risk | incremental interfaces, baseline tests, local rollback | proposed |
| Browser latency and GPU compatibility | benchmark, CPU fallback; worker optional | unresolved measurement |
| Account deletion and provenance | retain minimal permitted attribution/tombstones; legal policy | pending |
| Moderation staffing | nominate reviewers before open publishing | launch gate |

This audit used the ZIP rather than fetching live GitHub. `npm test` was executed successfully (46 tests); dependency install, Vite build, real browser/camera/audio, Supabase integration, security penetration tests and clinical validation were not performed. All new schema/API examples are design contracts, not deployed code. No repository changes made. Numeric limits, stack additions, rollout priorities, licensing default, guest use and local-only calibration are proposed design decisions requiring owner confirmation; no claim of medical efficacy or compliance.

## 14. Source and implementation references

Primary source: user-provided ZIP, paths cited in §1. Read `README.md`, `PRODUCT.md`, `DESIGN.md`, `package.json`, active source modules and test suite. Historical discussion and `docs/Movement-to-Music-System-Design-v0.2.md` provide intent, but current executable behavior takes precedence when inconsistent.

External implementation references (not evidence of current repository features):
- Supabase Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase Database Functions: https://supabase.com/docs/guides/database/functions
- Supabase API security: https://supabase.com/docs/guides/api/securing-your-api
- Supabase Edge Function security: https://supabase.com/docs/guides/functions/auth
- Supabase Storage access control: https://supabase.com/docs/guides/storage/security/access-control
- MediaPipe Pose Landmarker Web: https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker/web_js
- Tone.js: https://tonejs.github.io/
- Lovable-inspired design source as recorded in repository: https://getdesign.md/lovable/design-md

---

**Definition of platform:** Therapists can create, share, use, adapt and republish versioned musical activities, while each participant's movement-to-music experience remains local, accessible and individually calibrated.
