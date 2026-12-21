# Interview Scope Parallel Workstreams

- Status: Proposed execution blueprint
- Authority: `Interview_Scope_SRS.md`, `Interview_Scope_SDD.md`, and `Interview_Restructuring_Plan.md`
- Use: Assign one workstream per agent after Stage 0 decisions and Stage 1 contracts are accepted.
- Rule: Agents own disjoint file areas. Shared interfaces are frozen before parallel implementation begins.

## 1. Parallelization model

Do not start independent agents by asking each to “restructure the app.” That creates overlapping edits to Electron bootstrap, IPC contracts, persistence, package scripts, and broad deletion work.

Use this sequence instead:

```text
Coordinator: decisions + repository inventory + interface freeze
                    │
        ┌───────────┼───────────┬───────────┐
        ▼           ▼           ▼           ▼
      Pet UI     Google I/O   Signal/reward  Test fixtures /
      workstream workstream   workstream     platform matrix
        └───────────┴───────────┴───────────┘
                    │
          Coordinator integration gate
                    │
            scoped deletion and cleanup
```

The coordinator owns shared contracts and final integration. Parallel agents may propose contract changes, but must not independently edit frozen shared files.

## 2. Required preflight before assigning work

The coordinator completes these items first:

1. Record the decisions from SRS §7 and SDD §9: supported operating systems, exact Google Tasks meaning, data windows/fields, privacy defaults, reward catalogue, and OAuth client/distribution assumptions.
2. Inventory current tracked and ignored files, import/build reachability, current IPC channels, persistence schema, and local user changes. Record keep/adapt/remove decisions.
3. Choose the renderer model (React-only pet view or React shell with retained PixiJS scene), local store, and credential-store adapter strategy.
4. Publish the contracts in §3 below as actual schemas/types and fixture examples before agents implement against them.
5. Publish branch/worktree names, base commit, file ownership, and how completed work is delivered. Preserve all pre-existing local changes.

No destructive pruning starts during preflight. In particular, do not delete old persistence tables until the old-profile handling decision is documented.

## 3. Frozen integration contracts

The exact TypeScript names are for the coordinator to confirm against current source. The behavior is the contract agents must share.

### Renderer-safe snapshot

```ts
type AppSnapshot = {
  pet: {
    mood: "idle" | "positive" | "neutral" | "lowEnergy";
    stats: Array<{ id: string; label: string; value: number; display: string }>;
  };
  providers: Record<"gmail" | "calendar" | "tasks", {
    status: "disconnected" | "syncing" | "connected" | "stale" | "error";
    lastSuccessAt: number | null;
    itemCount: number;
    safeErrorCode: string | null;
  }>;
  recentSignals: ProductivitySignalSummary[];
  recentRewards: RewardSummary[];
  version: number;
};

type ProductivitySignalSummary = {
  key: string; // opaque deduplication reference; not a token or provider payload
  source: "gmail" | "calendar" | "tasks";
  kind: "recent_email_activity" | "upcoming_event" | "task_activity";
  observedAt: number;
  label: string; // generic by default; no subject/body/task text unless approved
};

type RewardSummary = {
  signalKey: string;
  rewardKind: string;
  amount: number;
  grantedAt: number;
  explanation: string; // safe, user-facing explanation
};

type ProviderReadResult = {
  provider: "gmail" | "calendar" | "tasks";
  signals: ProductivitySignal[];
  nextCursor: string | null;
  completedAt: number;
};
```

`ProductivitySignal` is the normalized domain type in SDD §5. `ProviderReadResult` is the provider boundary output; it must not contain OAuth credentials or unrestricted raw API objects. Cursor contents remain main-process-only and are not part of `AppSnapshot`.

### Commands and events

- Commands: `connectGoogle`, `disconnectGoogle`, `refreshProviders`, `setPrivacySettings`, `setRewardsEnabled`, `dismissReward`.
- Main-to-renderer events: versioned `snapshotUpdated`, `providerStatusChanged`, and `rewardGranted` with renderer-safe payloads only.
- Every command has runtime validation, authorization by sender window, bounded input, and typed error results.
- Renderer receives no token, raw provider response, filesystem path, message body, or unrestricted event/task text.

### Domain boundary

Provider adapters return normalized `ProductivitySignal` records. The reward module consumes those records and produces zero or more `RewardGrant` values. Persistence accepts the unseen signal identity and reward grants in one atomic operation. UI consumes summaries only.

### Error contract

Use a small stable error vocabulary: `authorization_required`, `permission_denied`, `rate_limited`, `provider_unavailable`, `invalid_provider_response`, `storage_unavailable`, `cancelled`, and `unknown`. Provider-specific details stay in main-process diagnostics, redacted by default.

## 4. Workstream charters

### Workstream A — Desktop pet and renderer

**Goal:** Deliver the visible pet experience from SRS FR-01–06.

**Owns:** `src/renderers/` pet UI files and styles; pet sprite/mood assets; renderer-local state/presentation modules. Own only new pet-specific files under `src/shared/` when approved by the coordinator.

**Must not edit:** Electron window bootstrap/adapters, preload/API contracts, Google provider code, reward domain, persistence repositories, root build scripts, or deletion of other renderer surfaces.

**Deliverables:**

- Transparent draggable pet view using the frozen `AppSnapshot` contract.
- Idle, positive, neutral, and low-energy mood presentation with documented fallback behavior.
- Hover stat overlay with pointer transition behavior and keyboard-accessible equivalent.
- Loading, stale, provider-offline, and disconnected states that do not block pet use.
- UI tests or a repeatable manual check list for hit testing, hover, mood transitions, and keyboard access.

**Acceptance:** The pet is usable without Google, hover behavior is reliable, and this workstream does not add new simulation, commerce, or career dependencies.

### Workstream B — Google authorization and provider adapters

**Goal:** Deliver bounded, read-only Gmail, Calendar, and Google Tasks data according to SRS FR-07–14.

**Owns:** `src/main/integrations/` (or the frozen provider directory), provider-specific tests, and OAuth-specific code. If existing OAuth code is reused, changes remain within this workstream.

**Must not edit:** Renderer UI, reward rules, shared frozen contracts, generic persistence schema, Electron window bootstrap, or root scripts.

**Deliverables:**

- OAuth scopes limited to approved read-only services; PKCE/state/timeout behavior and secure credential adapter usage.
- Gmail, Calendar, and Tasks adapters implementing the frozen normalized provider interface.
- Per-service caps, windows, response validation, timeout/rate-limit/error mapping, and failure isolation.
- Fixtures for empty data, malformed payload, pagination cap, authorization expiry, throttling, timeout, and partial provider outage.
- Native authorization notes for each claimed OS; do not mark an OS supported without this evidence.

**Acceptance:** Each service can return normalized bounded signals or a typed service error. No write API is called; secrets and unrestricted provider payloads do not cross into renderer contracts.

### Workstream C — Signal rules, rewards, and durable idempotency

**Goal:** Turn observed productivity signals into explainable, nonduplicating in-app rewards according to SRS FR-15–19.

**Owns:** Pure modules under `src/domain/` for signal classification/reward mapping and the new reward-ledger repository implementation/tests under the approved persistence boundary.

**Must not edit:** Provider network/OAuth clients, renderer components, Electron bootstrap, frozen shared types, schema migration coordinator, or unrelated legacy persistence repositories.

**Deliverables:**

- Stable signal identity and classification rules.
- Small documented reward catalogue, caps, recency rules, and repeat-poll behavior.
- Atomic unseen-signal/reward-ledger write API with restart/retry safety.
- Tests/fixtures for duplicates, out-of-order items, clock changes, daily caps, transaction rollback, and repeated app restart.
- No dependency on legacy wallet, career, item, or broad simulation types unless the coordinator explicitly approves a narrow adapter.

**Acceptance:** Identical or retried provider data never creates a duplicate reward, and each grant traces back to a supported observed signal.

### Workstream D — Contract, fixture, and platform verification

**Goal:** Prepare integration evidence and catch boundary mismatches without becoming a second implementation owner.

**Owns:** New isolated fixture files, contract tests, test documentation, and the OS verification matrix. Coordinate any existing test-file edits with its owning workstream.

**Must not edit:** Production modules owned by A–C, frozen contract definitions, or build/package configuration without coordinator assignment.

**Deliverables:**

- Shared provider fixture set and contract examples.
- IPC sender/payload/redaction acceptance cases.
- Platform test matrix covering transparent window, drag, overlay, OAuth callback, packaged launch, restore/close, and multi-display behavior.
- Traceability table mapping every SRS requirement to an automated or manual check.
- Integration report listing pass, fail, and not-yet-verified items separately.

**Acceptance:** Each workstream can run against the same fixtures/contracts, and no platform claim is inferred from a build alone.

### Coordinator — Integration and scope control

**Owns:** Frozen shared types/schemas, preload APIs, IPC channels, Electron main bootstrap/window orchestration, persistence schema/migrations, root scripts/dependencies, final README, and pruning/deletion.

**Responsibilities:**

- Review current source and assign precise paths before parallel work begins.
- Merge/rebase workstreams in small slices and resolve interface changes centrally.
- Add only the minimum glue needed to connect provider signals, reward commits, and renderer snapshots.
- Run integration checks after each merge; do not ask one agent to rewrite another workstream’s area.
- Remove legacy features only after replacement behavior and data implications are verified.
- Keep an SRS traceability status: implemented, verified, partial, or not started.

## 5. Dependency and merge order

| Order | Work | Parallel? | Exit condition |
| --- | --- | --- | --- |
| 0 | Decisions, inventory, current-state baseline | No | Scope choices and keep/adapt/remove list approved |
| 1 | Shared contracts, schemas, fixtures, directory ownership | No | Types and examples compile conceptually and are frozen |
| 2A | Pet renderer | Yes | Stream A uses only frozen snapshot/commands |
| 2B | Google adapters | Yes | Stream B conforms to provider interface |
| 2C | Signal/reward logic and ledger | Yes | Stream C conforms to normalized signal and repository interface |
| 2D | Contract/platform checks | Yes | Stream D prepares independent fixtures/matrix |
| 3 | Coordinator integration | No | End-to-end fake-provider flow and test suite pass |
| 4 | Real provider/native platform verification | Partially | Real Google + each target OS verified or explicitly marked incomplete |
| 5 | Legacy pruning, scripts, dependencies, packaging docs | No | All retained files trace to target scope and profile impact is addressed |

The provider, reward, and renderer work can proceed concurrently only after normalized signal, snapshot, command, and error contracts are frozen. Changes to these contracts pause dependent work until the coordinator records a versioned contract update.

## 6. File ownership and conflict protocol

Before starting each agent, the coordinator supplies:

- A base commit/worktree path and exact assigned file list.
- Explicit read-only paths and prohibited files.
- Contract version and sample payloads.
- A single acceptance checklist and expected verification commands.
- A requirement to report changed paths and unresolved assumptions.

If an agent discovers a required change outside its ownership:

1. It writes a short proposed interface/change note with reason and compatibility impact.
2. It does not edit the other workstream’s file.
3. The coordinator either implements the shared change or reassigns that file explicitly.
4. Dependent agents resume only after the change is communicated and fixtures are updated.

Avoid parallel edits to `package.json`, `package-lock.json`, `.gitignore`, `src/shared/*`, `src/preload/*`, Electron startup, and persistence migrations. These are coordinator-only because they are high-conflict integration points.

## 7. Agent task prompt template

```text
Implement only Workstream [A/B/C/D] from docs/Interview_Parallel_Workstreams.md.
Read the SRS and SDD first. Work from the coordinator-provided base commit and
contract version. Own only these paths: [exact paths]. Do not edit: [shared and
other-owned paths]. Preserve pre-existing changes. Do not broaden product scope.
Implement against the frozen contracts, add the assigned checks, and report:
changed paths, acceptance evidence, commands run, failures, assumptions, and any
interface change you propose. Do not prune legacy features or change package
metadata unless the coordinator assigns that work.
```

## 8. Integration gate

Before legacy pruning, the coordinator verifies one vertical flow with fake providers:

1. Pet renderer launches and displays its baseline snapshot.
2. A simulated connect command updates provider status without revealing credentials.
3. Gmail, Calendar, and Tasks fixtures normalize independently.
4. Signal rules create bounded grants once, with a repeated sync producing no duplicates.
5. Persistence restart preserves status/cursors/ledger behavior within the chosen privacy policy.
6. Provider failure preserves pet usability and last-known successful summaries.
7. Disconnect stops sync and clears local credentials.

Only after this gate passes should the coordinator remove old simulation/care/career/Home/commerce/character-pack surfaces. Prune in batches and re-run the full traceability gate after each batch.

