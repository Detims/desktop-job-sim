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
packaging and window behavior have not been verified on a Mac. Do not describe
either platform as fully supported until its SRS validation matrix passes.

Legacy care, career, Home, commerce, character, and simulation modules remain
in the repository while dependency-aware pruning proceeds. Their presence is
not part of the reduced interview scope.

## Run and verify

```bash
npm install
npm start
npm run verify:mvp
```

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
