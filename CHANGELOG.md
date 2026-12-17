# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added (knowledge graph filters)

- **Graph filters by tag & folder**: the knowledge graph modal gains a tag multi-select
  (checklist of every vault tag with note counts, prefix-aware `#parent` matching) and a
  folder dropdown (single-select, includes nested subfolders), alongside the existing
  search box and hide-orphans toggle. A "Clear (n)" button resets all active filters.
  `filterGraphData` in `src/core/graph.ts` gained a `folders` dimension (prefix match,
  empty/trailing-slash entries ignored); the tag filter was already wired through the
  engine but previously had no UI. 3 new unit tests; E2E covers tag filtering, the
  clear-filters action, and header overflow on a 390px phone viewport.

### Added (Google Drive sync + Android app)

- **Sync engine** (`src/sync/engine.ts`): provider-independent 3-way sync over the
  `VaultAdapter` + `SyncProvider` contract, content SHA-256 hashes, attachment support,
  deletion propagation both ways, resurrection of edits when the other side deleted and
  conflict copies (`Note (conflict YYYY-MM-DD HHMMSS).md`) so nothing is overwritten
  silently; base state and journal persisted in adapter metadata.
- **Google Drive provider** (`src/sync/googleDrive.ts`): REST provider storing notes and
  attachments in the private Drive `appDataFolder` with `sbPath`/`sha256` appProperties,
  pagination, in-place updates, 401 token refresh retry, and `GoogleTokenManager`
  (in-memory token with expiry + coalesced refresh).
- **Google OAuth** (`src/sync/oauth.ts`): web via Google Identity Services token client;
  Android via Authorization Code + PKCE through the system browser with the hosted
  `oauth-callback.html` → `com.wzelek.secondbrain://oauth2redirect` deep link.
- **Sync UI**: Settings modal (client ID, connect/disconnect, sync now, auto-sync,
  status, last summary, recent sync activity, setup help) reachable from the command
  palette and the status-bar sync indicator; auto-sync after edits, on reconnect and
  periodically; session token restore after reload.
- **Android app**: Capacitor 7 project (`android/`, `capacitor.config.ts`) with branded
  launcher icon/splash, deep-link intent filter, Capacitor App/Browser plugins, and a
  GitHub Actions workflow (`.github/workflows/android.yml`) building an installable debug
  APK artifact.
- **Tests**: 43 new unit tests for the sync engine, Drive provider and OAuth helpers
  (274 total); new `scripts/sync-test.mjs` E2E suite (27 checks) driving the real UI
  against a network-stubbed Google OAuth + Drive backend (upload, download, conflict
  copy, reload restore, disconnect), wired into the deploy workflow.

### Changed

- Knowledge graph drag physics: dragging a node pulls/pushes its local neighbourhood
  (two hops, capped for dense hubs) with a spring-damper simulation that settles after
  release (`src/ui/graphPhysics.ts`, 9 unit tests).
- Home page copy updated for optional Google Drive sync and mobile layout (no longer
  says “no account, no cloud” or points phones to a hidden left sidebar); inline `.md`
  code styling and responsive hint chips.

### Added (Milestone 2 — in progress)

- Editor live-preview styling: CodeMirror decorations for wikilinks
  (broken-link highlighting), embeds, per-level heading sizing and task-line
  emphasis; pure, frontmatter-aware descriptor computation is unit-tested.
- Markdown formatting shortcuts: Ctrl+B / Ctrl+I (bold/italic with toggle-off),
  Ctrl+Enter (checklist toggle), Ctrl+Shift+H (heading level cycle); Enter list
  continuation and checklist-marker preservation via @codemirror/lang-markdown.
- File explorer drag & drop: move notes/folders onto a folder or to the vault
  root, with collision-safe vault renames; covered by a CDP-driven E2E test.
- Right-click context menus: reusable component; explorer rows (open / new note
  / rename / delete / export) and tabs (close / close others / close to the right).
- Unlinked mentions: word-boundary, case-insensitive detector with a
  right-sidebar panel (click to open the mentioned note).
- Import: markdown files and whole folders (file input + `webkitdirectory`),
  preserving sub-path structure; palette command + sidebar buttons.
- Export: the active note downloads as a `.md` file (palette command + explorer
  context menu).
- Version history / file recovery: capped per-note snapshots persisted in
  adapter metadata, a restore dialog, undoable restores, and history carried
  over on rename / dropped on delete.
- Attachments: attach files (sidebar button or palette command) stored under
  `attachments/` with an embed inserted at the cursor; `![[image.png]]` renders
  as an image (or a download link for other types) via object URLs.
- Context menus everywhere: editor (bold / italic / strikethrough / code /
  heading / checklist / wikilink actions) and preview links (open / create /
  open-in-new-tab / copy link text), on top of the explorer and tab menus.
- Knowledge graph (Milestone 3, core): Cytoscape.js full-screen view (lazy
  loaded) of notes as nodes and resolved wikilinks as edges; node size by
  connection count, click-to-open, active-note neighborhood highlight,
  note-search + hide-orphans filters, auto-rebuild on vault changes.
- Mobile version: below 1024px the layout switches to a phone UI — slide-in
  drawer sidebars under a mobile top bar (explorer, new note, note title,
  search/commands, details panel), touch-visible row actions and tab close
  buttons, 16px touch inputs (prevents iOS zoom-on-focus), dynamic viewport
  height (100dvh), notch safe areas, compact status bar, and viewport-fitted
  dialogs/palette. Verified by a dedicated phone-emulation E2E test
  (scripts/mobile-test.mjs) wired into the deploy workflow.

### Fixed

- Empty folders rendered as files (buildTree marked only intermediate path
  segments as folders), which broke drag & drop targets, folder context menus
  and folder clicks. buildTree now accepts a folders set.
- Command palette dialogs (new note / rename / delete / version history) never
  appeared: `onClose()` unmounted the palette before `setPending` could render
  them. The palette is now always mounted and controlled by an `open` prop, with
  dialogs and an error toast rendering independently of the search overlay.

## [0.1.0] - 2026-12-16

### Added

- Project foundation: Vite + React 19 + TypeScript (strict) + Tailwind CSS v4 +
  Zustand + Vitest + ESLint/Prettier; single self-contained web build.
- Domain core (`src/core/`) with full unit-test coverage:
  - Wikilink/embed parser (`[[Note]]`, `[[Note|Alias]]`, `[[Note#Heading]]`,
    `![[embed]]`; code-aware scanning).
  - Obsidian-style link resolution (exact path → folder-relative → basename →
    shortest path) with backlink, broken-link and tag indexes.
  - Vault service: load/create/write/delete/rename/move notes and folders,
    collision-safe naming, rename propagation through wikilinks, incremental
    re-indexing, change events.
  - Full-text search index (terms, phrases, `tag:`/`file:` filters, prefix
    matching, snippets).
  - YAML frontmatter subset parser/serializer with typed properties.
  - File-tree helpers, word/char statistics, outline extraction.
- Storage layer: `VaultAdapter` contract with IndexedDB implementation (web)
  and in-memory implementation (tests).
- UI shell: resizable sidebars, tabbed workspace, status bar, dark/light
  themes (persisted), command palette / quick switcher (`Ctrl+K`).
- File explorer with create/rename/delete (notes and folders), inline rename,
  confirmations, collision handling.
- CodeMirror 6 editor: markdown syntax highlighting, wikilink autocompletion,
  debounced autosave with flush on `Ctrl+S`, live stats.
- Preview/reading modes with sanitized HTML rendering, wikilink click
  handling (open or create), block transclusion with depth limit and cycle
  guard, GFM support.
- Right sidebar: backlinks (with link context), outline, properties,
  broken-links list.
- Left sidebar: vault header, full-text search panel.
- Keyboard shortcuts: `Ctrl+K` palette, `Ctrl+E` view mode cycle,
  `Ctrl+B`/`Ctrl+Shift+B` sidebars, `Ctrl+F` search, `Ctrl+S` save.
- Tests: 146 unit tests (vitest) + headless-Chrome E2E smoke test
  (`scripts/smoke-test.mjs`).
- CI/CD: GitHub Actions workflows for lint/test/build and GitHub Pages
  deployment.
- Documentation: README, architecture docs, this changelog, TODO plan.
