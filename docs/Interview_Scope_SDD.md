# Interview Scope SDD — Desktop Pet Productivity App

- Status: Proposed target design
- Authority: Implements `Interview_Scope_SRS.md`; this design does not assert that the current repository already follows it.
- Primary objective: Reduce the existing broad simulator to a small, explainable Electron desktop app with a secure Google read path.

## 1. Proposed runtime shape

```text
React + TypeScript renderer(s)
  Pet view: sprite/mood presentation, hover stats, connection/reward summaries
            │ narrow typed preload API
            ▼
Electron main process
  window/platform adapters ─ integration coordinator ─ reward mapper
                            │                         │
                   Google provider adapters      local repositories
                    Gmail / Calendar / Tasks       credentials / cursors /
                                                   dedupe / rewards / settings
```

Vite builds the Electron main/preload and renderer entry points. Keep a single npm package unless a real independent release boundary appears. React owns conventional UI. A minimal canvas renderer can be introduced only if sprite animation needs it; do not preserve a second rendering stack by habit.

## 2. Process and module boundaries

### Renderer

- Owns transient presentation state and user interaction only.
- Receives validated snapshots and display-safe signal summaries.
- Sends explicit commands such as connect, disconnect, refresh, set privacy option, and dismiss reward feedback.
- Does not receive access/refresh tokens, raw OAuth responses, filesystem paths, or direct provider clients.

### Preload

- Exposes a small, typed API through `contextBridge`.
- Validates command payloads and identifies the sending window for each operation.
- Returns unsubscribe functions for event listeners and avoids generic IPC passthrough.

### Main process

- Owns BrowserWindow creation, transparency, drag/window behavior, lifecycle, OAuth callback, credentials, provider requests, persistence, sync scheduling, and reward settlement.
- Validates all provider responses at runtime before they enter domain logic.
- Serializes sync/reward commits and publishes sanitized snapshots to authorized windows.

### Domain

- Pure TypeScript modules define signal normalization, recency windows, deduplication identity, reward rules, caps, and mood presentation mapping.
- Domain modules do not import Electron, React, DOM, filesystem, or network libraries.
- Each normalized signal has a source kind, stable source ID, observed timestamp, and minimum display-safe metadata.

### Provider adapters

- Implement a common read interface with provider-specific OAuth scope, pagination, response schemas, request timeouts, and error translation.
- Proposed adapters: Gmail recent activity; Calendar upcoming events; Google Tasks task activity.
- Return bounded normalized records, not unrestricted API payloads.
- Provider failures are isolated and surfaced per service.

### Persistence

- Repository interfaces hide the storage engine from domain logic.
- Persist only settings, encrypted credentials, successful sync cursors, provider item IDs needed for deduplication, and settled reward ledger entries.
- Use atomic transactions for item-dedupe and reward-ledger writes.
- Set retention limits for dedupe records and summaries. Do not retain full message bodies.

## 3. Window design

- Pet window: transparent, borderless, draggable, always reachable, and presentation focused.
- Settings/integrations surface: conventional React view for Google connect/disconnect, per-provider status, privacy options, and last sync.
- Avoid reproducing the old Work, Careers, Home, Commerce, Characters, and simulation management windows. If a small settings surface is required, keep it a single window and keep provider status accessible from the pet.
- Keep platform-specific behavior behind `DesktopWindowAdapter` and `ExternalAuthAdapter` interfaces. Shared domain logic must not branch on `process.platform`.
- Define window hit testing carefully: pet pixels and overlay controls accept pointer input; transparent background permits interaction with the desktop when platform behavior allows. Verify per OS instead of assuming identical semantics.

## 4. Google sync flow

1. Renderer sends `connectGoogle` through preload.
2. Main process starts external-browser OAuth with state + PKCE and a loopback callback bound to localhost.
3. Main validates state and exchanges the code, then stores the refresh credential in the platform secure store. Access tokens remain short-lived in memory.
4. A sync coordinator starts bounded Gmail, Calendar, and Tasks reads independently. Per-provider status is published as syncing/success/error.
5. Provider adapters normalize and validate records, then the domain layer filters the configured time window and forms stable dedupe keys.
6. A transaction inserts unseen signal IDs and corresponding reward ledger entries. Duplicate records produce no second reward.
7. Renderer receives only counts, coarse signal labels, dates as needed, reward deltas, and status. Content snippets or titles are opt-in only if approved by the privacy decision.
8. Manual refresh and rate-limited background refresh reuse the same coordinator. Failure preserves the last successful provider snapshot and marks it stale.
9. Disconnect clears local credentials and pauses sync; remote token revocation is attempted separately.

### Initial bounded-data defaults

These are design defaults requiring product confirmation, not provider claims:

- Gmail: unread/recent count or a small recent activity sample from a documented lookback window; no body download.
- Calendar: next seven days, capped number of events; use start time and a display-safe title only if privacy setting permits.
- Tasks: active and recently completed tasks in selected task lists, capped result count; fetch only fields needed for activity classification.
- Every adapter: page cap, record cap, request timeout, and a maximum number of retries. Stop cleanly when a cap is reached.

## 5. Signal and reward model

```ts
type ProductivitySignal = {
  source: "gmail" | "calendar" | "tasks";
  sourceId: string;
  kind: "recent_email_activity" | "upcoming_event" | "task_activity";
  observedAt: number;
  displayLabel: string;
};

type RewardGrant = {
  signalKey: string;
  rewardKind: string;
  amount: number;
  grantedAt: number;
};
```

- Build a stable `signalKey` from provider + account + provider item ID + classification/version.
- Make rules explicit data or pure functions with tests for recency, caps, repeated polls, clock rollback, and out-of-order results.
- Enforce per-signal and per-day caps so an account with a large backlog cannot flood the pet with rewards.
- Avoid equating an upcoming event with attendance, an unread email with meaningful work, or a task's presence with completion. Use only provider-observed facts.
- Keep productivity rewards in their own ledger. The pet menu has a separate saved balance shared by Shop and Work.
- Shop and Work use the reference desktop-pet prices and progression rules. The main process validates item and job IDs and owns all prices, effects, rewards, and timers. A purchase deducts coins and restores energy or mood in one save. Work spends energy and grants coins and XP once on completion. Cancelling work grants no reward.

## 6. Proposed source layout

```text
src/
  main/                 # Electron lifecycle, window orchestration, sync coordinator
  preload/              # narrow per-window typed bridges
  renderer/             # React pet and integration/settings surfaces
  domain/               # pure signal, mood, and reward rules
  providers/google/     # OAuth and Gmail, Calendar, Tasks adapters
  persistence/          # credential store adapter, sync state, dedupe/reward ledger
  shared/               # runtime schemas and renderer-safe contracts
```

This is a target layout, not a requirement to rename every file before reducing scope. Prefer deleting unreachable product slices in dependency order after inventory and acceptance checks. Preserve useful infrastructure only when it directly supports an SRS requirement or a security/platform boundary.

## 7. Security and reliability

- `nodeIntegration: false`, `contextIsolation: true`, sandboxed renderer, restrictive CSP, and sender-authorized IPC.
- OAuth external browser, PKCE, state validation, loopback listener bound to localhost, timeout, and one-time callback handling.
- Use OS-backed secure credential storage where available; if a platform fallback is needed, document the threat model and user-facing limitation.
- Request only required read-only scopes. Never send client secrets to renderer code or commit real credentials.
- Runtime-validate commands and provider responses. Bound query size, pages, records, string lengths, and request durations.
- Diagnostics include provider/error code and timestamps, never tokens, message content, event titles, or task text by default.
- Sync runs off the interaction path. Cancel or ignore obsolete sync generations after disconnect/account change.
- Commit seen IDs and rewards atomically. On process restart, retry safely using dedupe keys.

## 8. Verification strategy

- Unit tests: mood state mapping, signal windows, reward amount/caps, stable dedupe key, duplicate and out-of-order sync.
- Provider tests: pagination caps, schema rejection, timeout, 401/403, 429, malformed data, partial service failure, and empty result.
- OAuth tests: PKCE/state, cancellation, callback timeout, invalid state, missing refresh token, secure-store failure, and disconnect.
- IPC tests: invalid payload, unauthorized sender, safe snapshot redaction, listener cleanup.
- Persistence tests: atomic signal/reward commit, restart retry, retention cleanup, corrupt/failed store behavior.
- Renderer checks: transparent window, drag, hover overlay, mood state transition, loading/offline/stale/error views, and keyboard-accessible settings.
- Native platform checks: Windows and macOS transparent-window hit testing, drag across displays/scales, OAuth loopback, restore/close, and packaged build.

## 9. Open technical decisions

- Select Windows/macOS minimum versions and capture actual test machines/VMs.
- Confirm secure credential-store behavior in packaged builds on each OS.
- Confirm Google Cloud OAuth client configuration and whether one client can support the distribution model. No client secret is stored in a desktop client.
- **Resolved for the first build:** task activity means task completions observed in Google Tasks during the preceding seven days. Completed task IDs and timestamps are read; task text is not sent to the renderer. Only those completions can earn rewards.
- Decide whether local persistence remains SQLite or can be reduced to a smaller store after the final schema is known. Keep the repository seam either way.
- Decide whether React owns pet rendering or whether the existing PixiJS scene is retained behind a thin React shell. Choose based on the resume claim and measured animation needs.

