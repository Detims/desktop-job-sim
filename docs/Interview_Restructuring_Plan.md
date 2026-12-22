# Interview Scope Restructuring Plan

- Status: Implementation in progress on `restructuring`; stages 1-4 have working code and focused validation. Stage 5 legacy pruning is in progress.
- Scope authority: `Interview_Scope_SRS.md` and `Interview_Scope_SDD.md`.
- Parallel execution blueprint: `Interview_Parallel_Workstreams.md`.
- Outcome: a smaller codebase whose shipped behavior can be demonstrated and explained against the two supplied resume bullets.

## Current repository snapshot

Based on the files inspected on 2026-12-21:

- The repository is a single npm Electron application using TypeScript, React, Vite, and PixiJS.
- The original application included multiple renderer surfaces and substantial pet simulation, care, careers, exams, Home, commerce, character import, SQLite persistence, and diagnostics.
- Google Gmail, Calendar, and Tasks read adapters are now connected through main-process sync and provider-specific status reporting.
- Hover stats and mood-driven pet visuals are implemented. macOS native window behavior and packaging have not been run on macOS.
- Scope documents and this plan are tracked. Stage 5 began with the removal of the Home, Management, Commerce, and Character Library windows and their IPC and build entries.
- The pre-existing `package-lock.json` worktree change remains user-owned and is excluded from commits.

## Implementation update

On the `restructuring` branch, the following target slices are now implemented:

- Pet stats open on hover, with keyboard/right-click pinning and mood-driven
  positive, neutral, and low-mood effects.
- Google OAuth requests Gmail, Calendar-event, and Tasks read-only scopes.
- Main-process sync reads bounded recent Gmail activity, upcoming events on the
  primary calendar, and completed Tasks from the preceding seven days.
- Newly observed completed Tasks earn 2 productivity coins, with a durable
  20-coin-per-local-day cap and idempotent SQLite ledger.
- The Integrations screen shows the three service summaries and isolates
  provider errors. Missing read scopes require Google reconnection.

Focused tests, typechecking, and main/integration renderer builds passed for
these slices. A macOS packaging target is now declared for Intel and Apple
Silicon. Live Google authorization and native macOS window/packaging behavior
remain unverified. A Mac is unavailable for native testing.

The pet overlay displays mood and energy and includes Shop, Work, Settings,
Google Integrations, and Quit. Shop and Work follow the reference desktop-pet
project's catalog and progression rules. The old career, Home, care, and
autonomy code and content are removed. SQLite migrations and legacy saved
fields remain readable so existing profiles retain their data.

## Resume traceability

| Resume claim | Target requirement | Current evidence / gap |
| --- | --- | --- |
| Cross-platform Electron, React, TypeScript, Vite app | SRS FR-01, NFR-01; SDD window and build boundaries | Windows targets and macOS DMG/ZIP targets are declared. Run and smoke-test macOS architectures on macOS before claiming verified support. |
| Draggable pet | SRS FR-02 | Implemented; native behavior still needs Windows/macOS matrix evidence. |
| Animated mood states | SRS FR-03 | Implemented with positive, neutral, and low-mood effects; add visual smoke evidence on each supported OS. |
| Hover-based stat overlays | SRS FR-04, FR-05 | Implemented with keyboard/right-click pinning; validate pointer hit testing per OS. |
| Transparent window states | SRS FR-01, SDD window design | Transparent Electron pet window is configured; verify hit testing, restore, and display behavior on each OS. |
| Google Gmail, Calendar, tasks read | SRS FR-07–14 | Read-only adapters and OAuth scopes are implemented; live consent and authorized sync remain unverified. |
| Read recent mail, upcoming events, task activity | SRS FR-09, FR-15–19 | Gmail unread summary, upcoming primary-calendar events, and completed Tasks from the last seven days are implemented. |
| Convert signals into in-app rewards | SRS FR-15–19; SDD signal/reward model | Completed Tasks grant 2 coins each, capped at 20 per local day, through a durable idempotent ledger. |

## Staged reconstruction sequence

Use the ownership and merge sequence in `Interview_Parallel_Workstreams.md` for
Stages 1–4. The coordinator should complete its preflight and freeze the shared
contracts before assigning concurrent implementation work.

### Stage 0 — Evidence inventory and decisions

- Confirm current branch/worktree and retain user changes.
- Map reachable entry points, build configs, IPC bridges, tests, persistence schema, packaging, and current Google flow.
- Mark each file/module as keep, adapt, or remove with a reason tied to SRS/SDD or security/platform needs.
- Resolve the open product choices that materially affect data model or OAuth scopes: supported OSes, task semantics, privacy defaults, signal windows, reward rules, and OAuth distribution.
- Exit: an evidence-backed file inventory and a short list of fixed decisions; no code changes.

### Stage 1 — Freeze the reduced product seam

- Define normalized signal, provider status, reward ledger, pet mood, and renderer snapshot contracts.
- Choose how React and the existing PixiJS pet scene divide rendering responsibilities.
- Lock the main/preload/renderer security boundaries and cross-platform window adapter contract.
- Exit: contract and architecture tests describe the new flow without dragging in the old game systems.

### Stage 2 — Retain and reshape the desktop pet

- Keep the smallest Electron bootstrap, secure preload, pet renderer, sprite/mood assets, drag support, transparent window, and settings shell.
- Replace right-click-only stats access with the hover behavior and accessible equivalent required by the SRS.
- Remove unused links and window entry points only after all remaining flows work from the pet/settings surfaces.
- Exit: Windows and macOS smoke evidence for pet launch, drag, mood animation, overlay, hide/restore, and close.

### Stage 3 — Finish Google read adapters

- Keep and review Gmail OAuth/provider code; align scopes and UI with final privacy choices.
- Add bounded Calendar and Google Tasks adapters behind the same normalized read interface.
- Add independent provider status, refresh cadence, failure isolation, response validation, and stale-data behavior.
- Exit: provider adapter tests pass with fixtures and packaged/native authorization is verified for each claimed OS.

### Stage 4 — Add idempotent signal rewards

- Implement the small agreed signal catalogue and explicit reward mapping.
- Persist provider dedupe identity and reward ledger transactionally.
- Remove unrelated wallet/career/item/economy systems if no target requirement consumes them.
- Exit: repeated, reordered, partial, and restart/retry syncs never duplicate grants; UI explains the observed signal and reward.

### Stage 5 — Delete broad product slices

- Remove obsolete career/exam/study, care/illness, Home/furniture, commerce/inventory, character-pack, and general simulation modules in dependency-aware batches.
- Remove corresponding renderer entries, preload bridges, IPC channels, build configs, content JSON, tests, and persistence tables only after replacement acceptance checks cover the desired behavior.
- Keep reusable security, platform, persistence, and diagnostics code only when directly used by the target app.
- Remove dead dependencies and scripts, then regenerate the lockfile intentionally in a separate reviewed change.
- Exit: a source-to-requirement trace shows each retained module serves a target requirement or security/platform boundary; no dead application surface remains reachable.

### Stage 6 — Interview evidence and release gate

- Run automated checks and the Windows/macOS manual matrix from SDD §8.
- Capture a short demo path: launch/drag/mood/hover stats; connect; observe Gmail, upcoming Calendar, and Tasks summaries; trigger a nonduplicating reward; disconnect.
- Record unverified limitations, OAuth consent-screen state, provider scopes, and tested OS versions honestly.
- Exit: both supplied bullets map to visible behavior, source modules, tests, and native evidence.

## Migration guardrails

- Do not delete files simply because a feature is out of scope; trace imports, build inputs, persistence migrations, tests, and user data impact first.
- Do not rewrite or discard `.env.local`, `package-lock.json`, or other existing user changes while pruning.
- Do not break upgrades by deleting old persistence tables/data without deciding whether the reconstruction preserves, exports, or intentionally abandons those local profiles. For an interview demo-only rebuild, document a fresh-profile migration explicitly.
- Do not claim cross-platform support or Google service integration until the relevant adapter and native checks exist.
- Keep implementation commits small and reversible: pet shell, providers, rewards, removal, then packaging/docs.

## Completion definition

Reconstruction is complete when the acceptance criteria in `Interview_Scope_SRS.md` pass, every retained subsystem is traceable to the scope, each removed subsystem has no reachable code/build/persistence dependency, user data handling is decided, and the README plus demo notes describe verified behavior rather than the former product ambition.
