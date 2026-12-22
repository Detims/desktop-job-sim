# Desktop Pet

An Electron desktop pet built with React, TypeScript, and Vite. This branch is
being reduced to the interview project scope: a draggable animated pet with
mood and hover stats, plus optional read-only Google Gmail, Calendar, and Tasks
signals. Completed Google Tasks are the only signals that grant in-app rewards.

## Current implementation

- Transparent, borderless pet window with click interaction and drag support.
- Hover-based stats with keyboard and right-click pinning.
- Positive, neutral, and low-mood visual states.
- Read-only Gmail unread summary, upcoming primary-calendar events, and recently
  completed Google Tasks in the Integrations window.
- Newly observed completed Tasks grant 2 coins each, capped at 20 coins per
  local day. The SQLite ledger makes grants durable and idempotent.
- Provider errors are isolated. Missing Google scopes require reconnecting.

Google authorization and sync have automated fixture coverage but have not been
verified against a live Google account. Windows builds are available. macOS
DMG and ZIP targets are declared for Intel and Apple Silicon, but native macOS
packaging and window behavior remain unverified because a Mac is unavailable
for testing.

The pet overlay shows mood and energy and includes Shop, Work, Settings,
Google Integrations, and Quit. Work uses the catalog, timers, coin rewards,
XP, and level gates from the reference desktop-pet project. Shop purchases
apply immediately. Food, drinks, and the Soft Blanket restore energy, while
the Bouncy Ball restores mood. The receipt shows how much was restored.

Shop and Work share the saved pet balance. Google Tasks rewards are tracked
in the separate integration ledger. The live app no longer runs the Home,
career, exam, care, or autonomy systems. Existing SQLite profiles keep their
balances, window position, Google configuration, and older saved data.
Every profile uses the built-in cat sprite.
On first launch, Settings asks you to name your pet. Gmail bubbles show only
the number of newly detected unread emails. Clicking a bubble opens Gmail
in your browser. The app does not fetch mail content or offer notification
preferences or quiet hours.
The app no longer records or prunes Activity and Memory history. Existing
history tables and their records stay in the local database.

The app writes local diagnostic events to `diagnostics/diagnostics.jsonl`
under its user data directory. Each entry contains a timestamp, severity,
event code, and short message. The active log rotates at 1 MiB and keeps one
previous file.

## Run and verify

```bash
npm install
npm start
npm run verify:mvp
```

### Connect Google from a local checkout

In Google Auth Platform, use an OAuth client of type **Desktop app**. Enable
the Gmail, Calendar, and Tasks APIs in the same project. For an external project
in Testing, add the account under **Audience → Test users**.

Copy `.env.example` to `.env.local` in the repository root. Fill in
`DESKTOP_PET_GOOGLE_CLIENT_ID` and, if provided, `DESKTOP_PET_GOOGLE_CLIENT_SECRET`
from the same Desktop app client. Keep the values in the ignored local file or
set both environment variables before launch. Restart with `npm start` and
select **Connect** in Google Integrations.

If Google reports a missing client secret after browser consent, check the
secret on the Desktop app client under **Google Auth Platform → Clients**.
The Audience setting controls who can consent. The token endpoint uses the
OAuth client's credentials to exchange the returned authorization code.

Create a Windows installer and portable build:

```bash
npm run package:win
```

Create macOS DMG and ZIP builds on macOS:

```bash
npm run package:mac
```

Artifacts are written to the ignored `release/` directory. macOS packaging
must run on macOS; signing and notarization are separate distribution steps.

## Architecture and scope

- `src/main`: Electron orchestration, Google read providers, and integration
  controller.
- `src/preload`: context-isolated, typed IPC bridges.
- `src/renderers/pet`: PixiJS pet surface and hover stats.
- `src/renderers/integrations`: React Google connection and signal summaries.
- `src/persistence`: SQLite repositories, credential vault, and reward ledger.
- `src/shared`: IPC, provider, pet, and renderer contracts.

The target requirements, technical design, staged migration, and workstream
ownership are recorded in:

- [Interview scope SRS](docs/Interview_Scope_SRS.md)
- [Interview scope SDD](docs/Interview_Scope_SDD.md)
- [Restructuring plan](docs/Interview_Restructuring_Plan.md)
- [Parallel workstreams](docs/Interview_Parallel_Workstreams.md)
