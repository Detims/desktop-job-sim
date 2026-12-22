# Interview Scope SRS — Desktop Pet Productivity App

- Status: Proposed target for reconstruction
- Purpose: Define the smallest product that supports the supplied resume bullets.
- Authority: This document defines product behavior for the interview-scope target. The existing v1.0 Word SRS describes a broader product and is not the scope authority for this reconstruction.
- Evidence rule: A requirement is not considered implemented merely because it is described here. Use the status and verification checklist in `Interview_Restructuring_Plan.md`.

## 1. Product goal

Build a cross-platform desktop companion that presents an animated pet, surfaces a small set of productivity signals from a user's Google account, and turns those signals into understandable in-app rewards. The pet remains the central product surface; the Google connection is optional and read-only.

## 2. Users and primary scenarios

1. A user launches the app on a supported desktop OS and sees a transparent pet window.
2. The user drags the pet, observes its mood animation, and hovers to see its current stats.
3. The user connects a Google account and grants only the access needed to read Gmail, Calendar, and task data.
4. The app reads recent email activity, upcoming events, and task activity, shows sync status, and maps configured signals into in-app rewards.
5. The user disconnects Google or runs the pet without an account; the pet interface remains usable.

## 3. Scope

### In scope

- Electron desktop shell with a React and TypeScript user interface and Vite build pipeline.
- Supported Windows and macOS desktop behavior, including a transparent pet window and platform-specific window handling behind adapters.
- Pet drag interaction, a small defined set of animated mood states, and hover-activated stat overlay.
- A small Shop and timed Work menu using the catalog and progression rules from the reference desktop-pet project.
- Google OAuth connection and read-only Gmail, Google Calendar, and Google Tasks access.
- Recent-email, upcoming-event, and task-activity summaries.
- A deterministic, documented mapping from productivity signals to in-app rewards.
- Local settings and minimal durable state needed for connection status, sync cursors, deduplication, and reward idempotency.
- Clear disconnected, loading, stale, empty, permission-denied, and provider-error states.

### Out of scope

- Full pet life simulation, needs decay, illness, careers, exams, rooms, furniture, inventory, character pack management, mod support, and broad game progression.
- Sending, deleting, editing, or marking Google data; calendar writes; task writes; email body archival; or storing complete mailbox/calendar/task datasets.
- A hosted application backend unless later evidence shows a server is needed. Google access and policy-sensitive operations are owned by the Electron main process in the baseline design.
- Mobile clients, Linux support, multiple pets, multiplayer, social features, and public extension marketplaces.
- Claims that Google production OAuth verification, macOS distribution, or all cross-platform behavior is complete without evidence.

## 4. Functional requirements

### Desktop pet

- **FR-01** The app shall open a pet window with transparent background and no standard title bar on each supported OS.
- **FR-02** The user shall be able to drag the pet window with the pointer. The window shall remain reachable after movement and display changes.
- **FR-03** The pet shall display at least idle and distinct positive, neutral, and low-energy/concerned mood states. State changes shall select a matching animation or a documented fallback.
- **FR-04** Hovering over the pet shall reveal a compact stat overlay; leaving the pet/overlay region shall dismiss it without trapping pointer interaction.
- **FR-05** The overlay shall communicate the values and state labels it displays. It shall not imply an unimplemented simulation system.
- **FR-06** Closing, hiding, or restoring the pet window shall not corrupt local state.

### Google integration

- **FR-07** The user shall be able to begin and cancel Google account authorization and see whether the connection is configured, connecting, connected, stale, or in error.
- **FR-08** The integration shall request read-only scopes limited to the Google services actually used: Gmail, Calendar, and Google Tasks. Scope additions require an explicit documented reason.
- **FR-09** The app shall retrieve a bounded recent Gmail activity summary, a bounded upcoming Calendar event summary, and a bounded Google Tasks activity summary. Bounds and time windows shall be configurable constants documented in the SDD.
- **FR-10** The app shall present a last-successful-sync time and an actionable error state when refresh fails. A failed provider request shall not erase previously displayed successful data.
- **FR-11** The user shall be able to request a manual refresh. Background refresh shall be rate-limited and shall not block pet interaction.
- **FR-12** Google data shall be read-only. The app shall not create, edit, complete, delete, or send provider data.
- **FR-13** Disconnect shall remove locally stored credentials and stop future provider requests. The app shall attempt provider revocation when supported and report when remote revocation could not be confirmed.
- **FR-14** No OAuth token, email body, or unnecessary event/task description shall be exposed to a renderer or written to ordinary diagnostics.

### Signals and rewards

- **FR-15** Each supported signal shall be translated into a named in-app event with source, occurrence time, and stable deduplication key.
- **FR-16** Reward rules shall be deterministic, bounded, and idempotent: syncing the same provider item repeatedly shall not grant duplicate rewards.
- **FR-17** Reward feedback shall state which type of activity was recognized and what reward was granted, without exposing sensitive content by default.
- **FR-18** Users shall be able to disable Google-derived rewards independently from disconnecting the account.
- **FR-19** The app shall not treat opening an email, attending an event, or completing a task as fact unless the provider data supports that claim. The UI shall distinguish observed signals from inferred productivity.

## 5. Quality and security requirements

- **NFR-01** The app shall build and run on the declared Windows and macOS support matrix. A platform is supported only after its window, OAuth callback, and packaging checks pass.
- **NFR-02** Domain rules and Google signal mapping shall be testable without Electron or network access.
- **NFR-03** Renderers shall be sandboxed with context isolation and no Node integration. A narrow, runtime-validated preload API shall mediate privileged actions.
- **NFR-04** OAuth shall use an external system browser, state validation, PKCE, loopback callback, bounded timeouts, and secure local credential storage.
- **NFR-05** Provider requests shall have timeouts, pagination/response caps, schema validation, retry limits, and rate-limit handling.
- **NFR-06** Pet interaction and animation shall remain responsive during sync, provider failure, or offline use.
- **NFR-07** Local persistence shall use transactions for sync cursor and reward settlement so restart/retry cannot duplicate rewards or skip committed signals.
- **NFR-08** The app shall collect the minimum provider data needed. User-facing privacy text shall explain read-only access, local retention, and disconnect behavior.
- **NFR-09** Automated checks shall cover domain behavior, IPC validation, OAuth flow boundaries, provider parsing/failure behavior, reward idempotency, and renderer builds. Native smoke checks shall cover each claimed OS.

## 6. Acceptance criteria

The interview-scope target is acceptable when:

1. On every declared supported OS, the app opens a transparent pet window, supports dragging, shows distinct mood animations, and opens a stat overlay on hover.
2. The user can connect and disconnect a Google account using the documented read-only scopes.
3. Gmail, Calendar, and Tasks each return a bounded summary or an explicit unavailable/empty state; one provider failure does not break the other providers or pet UI.
4. Repeated synchronization does not duplicate a productivity signal or its reward.
5. Provider data remains read-only; OAuth secrets stay in main-process/local secure storage and do not appear in renderer payloads or logs.
6. The full supported platform build matrix and the automated checks in NFR-09 pass, with any unverified platform stated plainly.

## 7. Open product decisions

- Define exact supported macOS versions and whether Linux is intentionally excluded.
- Define the time window and summary fields for each Google service, including the privacy mode for email details.
- **Resolved for the first build:** only completed Google Tasks grant rewards; incoming email and upcoming events stay awareness signals. Each newly observed task completion awards 2 coins, capped at 20 coins per local calendar day. The amount and cap are implementation defaults for review after the first demo.
- Decide whether the app needs a separate backend after validating Google OAuth client distribution, token custody, and provider-policy requirements. Until then, do not describe a local main-process provider adapter as a hosted backend.
- Decide what pet stats mean in this reduced product. Prefer a few explicit productivity-linked values over retaining the old life-simulation stat system by default.

