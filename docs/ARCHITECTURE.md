# Architecture

SecondBrain is a local-first, markdown-native knowledge base. This document describes
the layering, data flow and the decisions behind them.

## Layers

```
┌─────────────────────────────────────────────────────┐
│ src/ui/            React components (shell, panels)  │
│ src/state/         Zustand store (tabs, layout, UI)  │
├─────────────────────────────────────────────────────┤
│ src/core/          Pure domain logic — no DOM,       │
│                    no storage, fully unit-testable   │
├─────────────────────────────────────────────────────┤
│ src/storage/       VaultAdapter interface +          │
│                    implementations (IndexedDB, mem)  │
└─────────────────────────────────────────────────────┘
```

Dependency direction is strictly downward: `ui → state → core → storage`.
Core never imports from UI, state or storage implementations (only the
`VaultAdapter` interface type).

### core/

| Module           | Responsibility                                                                  |
| ---------------- | ------------------------------------------------------------------------------- |
| `wikilinks.ts`   | Parsing `[[…]]`/`![[…]]` syntax (code-aware), tags, headings, frontmatter split |
| `linkindex.ts`   | Resolving links between notes; backlinks, broken links, tag map                 |
| `vault.ts`       | VaultService: CRUD + rename propagation + incremental re-index + events         |
| `search.ts`      | Inverted-index full-text search (terms, phrases, tag:/file: filters)            |
| `frontmatter.ts` | YAML-subset parser/serializer with typed property inference                     |
| `filetree.ts`    | Path validation, tree building, collision-safe naming, move helpers             |
| `stats.ts`       | Word/char counts (CJK-aware), outline extraction                                |

### storage/

`VaultAdapter` is the only storage contract:

```ts
interface VaultAdapter {
  listFiles(): Promise<string[]>;
  readFile(path): Promise<Uint8Array | null>;
  writeFile(path, data): Promise<void>; // atomic per file
  deleteFile(path): Promise<void>;
  exists(path): Promise<boolean>;
  readMeta(key): Promise<string | null>; // app state (e.g. empty folders)
  writeMeta(key, value): Promise<void>;
  clear(): Promise<void>;
}
```

Implementations: `IndexedDbAdapter` (web), `MemoryAdapter` (tests). A
filesystem adapter (Tauri desktop shell, Milestone 7) and an IndexedDB→SQLite
index adapter (desktop FTS5) plug into the same contract.

**Markdown files are the source of truth.** Indexes (link index, search index)
are always rebuildable from file contents; nothing user-authored lives only in
an index.

### state/

Zustand store holds UI state only: open tabs, active tab, view mode, sidebar
layout/widths, theme, editor status (counts, cursor, save state). Layout and
theme persist to localStorage via `zustand/middleware` `persist`. Note content
never goes through the store — components read it from the vault service, so
there is a single source of truth per note.

### ui/

React 19 components. Notables:

- `EditorPane` owns one CodeMirror 6 view per open tab (registry pattern for
  cross-panel actions like outline scrolling and global save flush).
- `markdown.ts` renders preview HTML: frontmatter strip → block-embed lifting →
  source-level wikilink rewriting (using the tested `extractWikiLinks` scanner,
  so code blocks are untouched) → remark-parse + GFM → rehype → sanitize →
  HTML. Transclusion recurses with a shared cycle-guard set and depth limit.
- All rendered HTML passes `rehype-sanitize`; no `allowDangerousHtml` anywhere.

## Data flow

1. **Load**: `VaultService.load()` lists files, reads `.md` notes, rebuilds the
   link + search indexes, emits `loaded`.
2. **Edit**: CodeMirror update → dirty flag → debounced `writeNote()` →
   adapter write → incremental re-index of that note (outgoing links, tags,
   search terms, incoming-list bookkeeping) → `note-changed` event → store
   bumps `vaultVersion` → subscribing components recompute.
3. **Rename**: links in _other_ notes are rewritten first (while the old path
   still resolves), then the file moves, then a full re-index runs (renames are
   rare; correctness over micro-optimisation).
4. **Delete**: references in surviving entries are marked broken / pruned in
   place; no full re-parse.

## Incremental indexing

`writeNote()` re-indexes only the changed note: it rebuilds that note's entry
from scratch (cheap: one note's content) and patches the incoming lists and tag
map of affected targets. Whole-vault re-index happens only on load and rename.
This keeps per-keystroke-save cost O(note size), not O(vault size) — the
foundation for the 10k/50k-note performance targets (Milestone 4).

## Platform strategy

The brief targets a Tauri 2 desktop app plus a web build on GitHub Pages. The
codebase is web-first with a platform seam at `VaultAdapter`:

- **Web (now)**: IndexedDB vault, JS inverted index, service-worker/PWA later.
- **Desktop (Milestone 7)**: Tauri shell, filesystem adapter over the same
  `VaultAdapter`, optional SQLite FTS5 search adapter behind the same index
  facade. Core and UI are shared unchanged.

## Synchronization (`src/sync/`)

Sync is an optional layer on top of the local vault — it never replaces IndexedDB as
the working copy:

```
src/sync/types.ts       SyncProvider contract + persisted SyncState/Journal types
src/sync/engine.ts      3-way merge engine (local snapshot, remote snapshot, base state)
src/sync/googleDrive.ts Google Drive REST provider + in-memory token manager
src/sync/oauth.ts       web GIS token client + native Authorization Code/PKCE flow
src/state/syncStore.ts  orchestration, auto-sync scheduling, settings state
```

- **Base state** (`sync-state` adapter meta) records the last synced SHA-256 hash and
  remote id per path. Each sync reads, hashes and compares local files, remote files and
  base entries: one-sided changes upload/download, deletions propagate, edits racing a
  deletion resurrect the edited copy, and both-sides edits create a conflict copy
  (remote version saved as `Note (conflict <UTC timestamp>).md` locally and remotely,
  local version stays the main file). A capped journal feeds the settings UI.
- **Google Drive** uses the private `appDataFolder` (`drive.appdata` scope). Files are
  flat and keyed by `appProperties.sbPath` + `appProperties.sha256`, so names and Drive
  timestamps are not authoritative. Uploads use `multipart/related` (POST new / PATCH
  existing); 401 responses trigger one forced token refresh.
- **OAuth**: browsers use Google Identity Services (`initTokenClient`, implicit token).
  The Capacitor Android build uses the system browser with PKCE S256 and returns through
  the deployed `oauth-callback.html` page to the `com.wzelek.secondbrain://` scheme.
  Access tokens live in memory (sessionStorage only for reload continuity); no client
  secret is shipped.
- **Android shell**: Capacitor wraps the same `dist/` build (`capacitor.config.ts`,
  `android/`); the web layer detects the native platform to pick the PKCE flow.

## Testing strategy

- **Unit (vitest, node env)**: every core module, including parser edge cases
  (code fences, escapes, CRLF), resolution rules, rename propagation, folder
  moves with collision pre-checks, search operators, and the full markdown
  rendering pipeline (sanitize, transclusion, cycles).
- **E2E (scripts/smoke-test.mjs, mobile-test.mjs, sync-test.mjs)**: headless Chrome
  against the production build — boots the real app, drives real UI interactions,
  asserts on rendered DOM and persistence across reload. The sync suite intercepts
  Google OAuth/Drive requests and runs them against an in-memory fake Drive, so the
  full connect → upload → download → conflict → disconnect flow is tested without
  credentials.
- CI runs lint + typecheck + unit tests on every push/PR; Pages deploys the
  production build from `main` after desktop, mobile and sync E2E suites; the Android
  workflow builds a debug APK.
