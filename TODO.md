# SecondBrain — Implementation Plan & Progress

**This file is the single source of truth for the project**: what is built, what was
fixed, what remains, and how to implement the remainder. Product goal: a full-featured,
local-first, Obsidian-inspired knowledge platform with its own branding (see the
project brief for the full vision). Milestone structure follows the brief's
PHASE 1–12 organization.

Legend: `[x]` done · `[~]` partially done · `[ ]` not started

---

## 0. Current state (snapshot — 2026-12-17)

|                |                                                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Live app**   | https://wzelek.github.io/secondbrain/ (GitHub Pages, auto-deploy from `main`)                                               |
| **Repo**       | `github.com/wzelek/secondbrain`, branch `main`, head `fe19035` + sync/Android commit                                        |
| **Version**    | 0.1.0 released; milestones 2–3, Google Drive sync and Android app in `[Unreleased]`                                         |
| **Unit tests** | 286 passing (16 files, vitest, node env)                                                                                    |
| **E2E**        | 42 desktop checks (`smoke-test.mjs`) + 28 mobile (`mobile-test.mjs`) + 26 sync checks (`sync-test.mjs`) — all green locally |
| **CI/CD**      | GitHub Actions: CI (lint+typecheck+test), Pages deploy (build+3 E2E suites+deploy), Android APK (debug APK artifact)        |
| **Android**    | Capacitor 7 project in `android/` (PKCE Google sign-in via system browser, deep link, branded icon/splash), APK in CI       |
| **Code**       | 55 TS/TSX files, ~11k lines; strict TypeScript, ESLint clean, Prettier                                                      |
| **Build**      | main chunk ~349 KB gz + lazy `GraphView` chunk (~146 KB gz); Android wrapper reuses the same `dist/`                        |

**Run it:**

```bash
npm install
npm run dev            # dev server
npm run build          # typecheck + production build → dist/
npm test               # unit tests
node scripts/smoke-test.mjs    # desktop E2E (needs build; CHROME_PATH optional)
node scripts/mobile-test.mjs   # phone-emulation E2E (needs build)
node scripts/sync-test.mjs     # Google Drive sync E2E (stubbed OAuth/Drive; needs build)
npm run android:sync           # build web assets + copy into android/
cd android && ./gradlew assembleDebug   # needs Android SDK 35 + JDK 17/21
```

---

## 1. Implemented — complete inventory

### 1.1 Domain core (`src/core/`) — pure, no DOM, fully unit-tested

- **Wikilinks** (`wikilinks.ts`): `[[Note]]`, `[[Note|Alias]]`, `[[Note#Heading]]`,
  `[[Note#Heading|Alias]]`, `![[embed]]`; code-fence/inline-code-aware scanning,
  escapes; tags (`#tag`, nested `a/b`), ATX+setext headings, frontmatter splitting.
- **Link index** (`linkindex.ts`): Obsidian-style resolution (exact path →
  folder-relative → basename → shortest path), backlinks, broken links, tag map,
  heading-resolution checks.
- **Vault service** (`vault.ts`): note/folder CRUD, collision-safe creation,
  recursive folder delete, **rename propagation** (rewrites wikilinks across the
  vault incl. embeds/headings/aliases, preserves frontmatter), **folder rename with
  full pre-validation** (no partial moves), incremental per-note re-indexing,
  change events, empty-folder tracking.
- **Attachments**: `readFileBytes`, `resolveAsset` (non-md targets by path/basename),
  `writeAttachment` (sanitized, collision-safe, under `attachments/`).
- **Search** (`search.ts`): inverted index; terms, `"phrases"`, `tag:`/`file:`
  filters, prefix matching, AND-combination, scoring with title boost, snippets.
- **Frontmatter** (`frontmatter.ts`): YAML subset — scalars (string/number/boolean/
  null/date), quoted strings, inline + block lists; round-trip serialization; type
  inference for the properties panel.
- **Unlinked mentions** (`mentions.ts`): word-boundary, case-insensitive detection
  with snippets and ranking.
- **Graph model** (`graph.ts`): `buildGraphData` (nodes/edges, undirected degree,
  orphan detection, edge dedup) + `filterGraphData` (search/hide-orphans/tags).
- **File tree** (`filetree.ts`): path validation, tree building (incl. explicit
  empty folders), natural sort, collision-safe naming, move helpers.
- **Stats** (`stats.ts`): CJK-aware word/char counts, reading time, outline extraction.
- **Version history**: capped per-note snapshots (10) persisted in adapter meta,
  restore (undoable), carried over on rename, dropped on delete.

### 1.2 Storage (`src/storage/`)

- `VaultAdapter` contract (files + meta records) — the platform seam.
- `IndexedDbAdapter` (web vault, one DB per vault name) and `MemoryAdapter` (tests).
- Markdown files remain the source of truth; indexes are rebuildable.

### 1.3 Editor & rendering

- **CodeMirror 6 editor** (`EditorPane.tsx`): markdown highlighting, live-preview
  decorations (wikilink/embed classes with broken-link styling, per-level heading
  sizing, task-line emphasis — `livePreview.ts`), `[[` autocomplete, debounced
  autosave + flush (Ctrl+S / tab switch / unmount), external-change sync when clean.
- **Formatting** (`editorTransforms.ts`, unit-tested): bold/italic/code/strikethrough
  wrap+toggle, heading cycle, checklist toggle, wikilink wrap, list continuation.
- **Shortcuts**: Ctrl+B, Ctrl+I, Ctrl+Enter, Ctrl+Shift+H; Enter list continuation
  and checklist-marker preservation via `@codemirror/lang-markdown`.
- **View modes**: edit / preview / split (Ctrl+E).
- **Preview pipeline** (`markdown.ts`, unit-tested): frontmatter strip → attachment
  embeds → block-embed lifting → source-level wikilink rewriting → remark-parse+GFM
  → rehype → **sanitize** → HTML; transclusion with depth limit + shared cycle
  guard; attachment media via object URLs (`<img>` for images, download links
  otherwise); escaped output.
- **Preview interactions**: wikilink click (open or create-from-broken), external
  links in new tab, right-click context menu on links.

### 1.4 UI & navigation

- **Shell** (`App.tsx`): resizable sidebars (desktop), mobile drawers (<1024px),
  status bar, theme handling, global shortcuts (Ctrl+K/E/B/S/F).
- **Command palette** (Ctrl+K): fuzzy note search + commands (new note, rename,
  delete, export, import, attach, version history, graph, view modes, theme,
  sidebars); dialogs render independently of the palette overlay.
- **File explorer**: implicit+empty folders, open, inline rename, delete with
  confirmation, new note (root/in-folder), new folder, **drag & drop** (move onto
  folder or to root), hover+touch row actions, right-click context menu.
- **Tabs**: open/close (button, middle-click, context menu: close/close others/
  close-to-right), overflow scroll.
- **Right sidebar**: backlinks (with via-link context), unlinked mentions, outline
  (click-to-scroll editor), properties (typed display), broken links.
- **Left sidebar**: vault header (+graph button), search panel (results+snippets),
  explorer, import/attach buttons.
- **Context menus** (reusable `ContextMenu.tsx`): explorer, tabs, editor (formatting
  actions), preview links; viewport-clamped, Escape/outside close.
- **Status bar**: note count, words/chars, cursor position, save state; compact on
  mobile, safe-area aware.
- **Graph view** (Milestone 3 core, `GraphView.tsx`/`GraphModal.tsx`, lazy-loaded):
  cytoscape cose layout, node size by degree, click-to-open, neighborhood highlight,
  search + hide-orphans filters, theme-aware palette, auto-rebuild on vault changes;
  spring-damper drag physics (`graphPhysics.ts`) so connected nodes follow and settle
  smoothly when a node is dragged.
- **Version history dialog**, **import** (files + folders, sub-path preserving),
  **export** (note → .md download).
- **Mobile** (<1024px): top bar (explorer/new-note/title/search/details), slide-in
  drawer sidebars over the content area (top bar stays reachable), touch-visible
  actions, 16px inputs (no iOS zoom), `100dvh`, `viewport-fit=cover` + safe areas,
  viewport-fitted dialogs/palette. Empty-state copy adapts to phone layout; home copy
  reflects optional Google Drive sync.
- **Settings modal** (`SettingsModal.tsx`, opened from status-bar sync indicator or
  command palette): Google OAuth client ID input with setup help, connect/disconnect,
  sync now, auto-sync toggle, connection status, last run summary, recent sync journal.

### 1.5 Synchronization & Android

- **Sync engine** (`src/sync/engine.ts`): provider-independent 3-way merge over
  `VaultAdapter` + `SyncProvider`; SHA-256 hashing; attachments; one-sided edits and
  deletions propagate; edit-vs-delete resurrects; both-edits create
  `Note (conflict YYYY-MM-DD HHMMSS).md` copy (local + remote) with local kept as main;
  base state/journal persisted in adapter meta.
- **Google Drive provider** (`src/sync/googleDrive.ts`): flat files in private
  `appDataFolder` with `sbPath`/`sha256` appProperties, pagination, multipart upload
  (POST new / PATCH existing), 404-tolerant delete, single 401 token-refresh retry;
  `GoogleTokenManager` with expiry and coalesced refresh.
- **OAuth** (`src/sync/oauth.ts`): web GIS token client; native Android Authorization
  Code + PKCE through system browser + hosted `public/oauth-callback.html` →
  `com.wzelek.secondbrain://oauth2redirect` deep link; memory/sessionStorage token.
- **Sync orchestration** (`src/state/syncStore.ts`): persisted client ID/auto-sync,
  debounced sync after vault edits, online/visibility triggers, periodic sync, vault
  reload on remote changes, session token restore across reload, revoke on disconnect.
- **Android app** (Capacitor 7): `capacitor.config.ts`, generated `android/` project
  with `@capacitor/app`, `@capacitor/browser`, deep-link intent filter, branded
  launcher icons/splash, `android.yml` workflow uploading `secondbrain-android-debug`
  APK artifact.

### 1.6 Testing, CI/CD, docs

- 283 unit tests across 16 files (core, transforms, live-preview descriptors,
  markdown pipeline, graph model + drag physics, vault incl.
  rename/folders/history/attachments, sync engine, Google Drive provider, OAuth/PKCE).
- E2E: desktop (38 checks), mobile (24 checks), sync (26 checks with network-stubbed
  Google OAuth + Drive: connect, auto-upload, download, conflict copy, reload restore,
  disconnect) against local build or `TARGET_URL` (desktop/mobile).
- GitHub Actions: `ci.yml` (lint+typecheck+test), `deploy.yml` (build + 3 E2E suites +
  Pages deploy, auto-enables Pages if missing), `android.yml` (debug APK artifact).
- Docs: README (features, scripts, Google OAuth + Android build instructions),
  `docs/ARCHITECTURE.md` (layers, data flow, indexing, sync, Android),
  CHANGELOG.md, this TODO.md.

---

## 2. Bug-fix log (real bugs found & fixed during development)

Kept here so regressions are understood, not re-discovered:

1. **SHA-256 CI checkout** — repo uses the SHA-256 git object format;
   `actions/checkout` (SHA-1 `git init`) could not fetch. Fix: workflows set
   `init.defaultObjectFormat=sha256` before checkout. **Do not remove that step.**
2. **Pages was not actually enabled** (brief said it was). Fix: deploy workflow
   enables it via the API with the workflow token's `pages:write`.
3. **Palette dialogs never rendered** — `onClose()` unmounted the palette before
   `setPending` applied. Fix: palette always mounted, controlled by `open` prop;
   dialogs + error toast render independently.
4. **Empty folders rendered as files** — `buildTree` only marked intermediate
   segments as folders; broke drag-drop targets, folder menus, folder clicks.
   Fix: `buildTree(paths, folders?)` + `vault.fileTree()` passes the folder set.
5. **Status bar clipped on phones** — fixed `h-7` + safe-area padding under
   border-box collapsed the content box (inset ~34px > 28px height; headless
   reports inset 0, so E2E missed it). Fix: `min-h-7` + simulated-inset regression
   check in the mobile test.
6. **RangeSetBuilder crash in live preview** — decorations must be added in
   ascending position order; marks-then-lines ordering threw. Fix: merged sorted
   entry list.
7. **Rename-before-propagate** — `renameNote` removed the old path before
   rewriting links, so resolution failed. Fix: propagate first, then move.
8. **Wikilink content off-by-one** and **fence-scan infinite loop** — caught by
   unit tests during Milestone 1.
9. **Drawer covered the top bar** (mobile) — taps hit the backdrop instead of
   top-bar buttons. Fix: drawers confined to the content area.
10. **Invalid Tailwind `calc(100vw-2rem)`** (no spaces around `-`) — palette
    width utility never generated. Fix: `inset-x-4 + mx-auto`.
11. **Stale/mobile home copy** — empty state claimed “no account, no cloud” (now
    optional Google Drive sync) and told phone users to use “New note” in the left
    sidebar, which is a hidden drawer on mobile; inline `.md` spacing was tight. Fix:
    updated copy, mobile-specific hints, styled inline code.
12. **Generated Android assets entered lint/format scope** — `cap sync` copies the
    minified web bundle into `android/app/src/main/assets/public` (gitignored); ESLint
    and Prettier tried to parse it. Fix: ignore `android` in `eslint.config.js` and
    `.prettierignore`.

---

## 3. Remaining implementation plan

Each task lists **what**, **where** (files), and **acceptance** (how to verify).
Work top-to-bottom; keep tests green and commit per task with conventional messages.

### Milestone 3 (finish) — Knowledge graph polish

- [x] **Graph filters by tag & folder** — done 2026-12-17
  - `filterGraphData` in `src/core/graph.ts`: new `folders?: string[]` dimension
    (prefix match incl. subfolders; empty/trailing-slash entries ignored); the existing
    `tags` dimension is now exposed in the UI.
  - `src/ui/GraphModal.tsx`: tag multi-select (checklist built from
    `vault.linkIndexData.tags` with per-tag note counts, prefix-aware `#parent`
    matching), folder dropdown from `vault.folders()`, "Clear (n)" button, Escape closes
    the tag panel before the modal.
  - Acceptance met: 3 new unit tests (folder prefix match, multi-folder + empty-entry
    handling, combination with search/tags/hide-orphans); E2E: smoke suite verifies
    tag filtering + clear-filters, mobile suite verifies the header fits a 390px viewport.
- [ ] **Local graph mode** (ego graph of the active note)
  - Where: `GraphModal` toggle "Global / Local"; local = BFS depth 2 around
    `activeTab` over the link index (add `localGraphData(path, depth)` to
    `src/core/graph.ts` or `vault.ts`).
  - Acceptance: unit test for BFS extraction; E2E: local mode shows the active
    note + neighbors only.
- [ ] **Broken-link & orphan coloring; configurable colors**
  - Where: `PALETTES`/style in `src/ui/GraphView.tsx`; expose via a small settings
    slice (Milestone 6) or graph-modal controls.
  - Acceptance: visual check in both themes; screenshot-diff optional.
- [ ] **Performance at scale**: generate 1k/10k notes (script or import fixture),
      measure layout time; tune cose options or switch to `fcose`/Web Worker layout.
  - Acceptance: documented timings; graph opens < 2s at 1k notes on a laptop.

### Milestone 4 — Search & indexing depth

- [ ] **Search operators**: explicit AND/OR/NOT + optional regex mode.
  - Where: `parseQuery`/`query` in `src/core/search.ts`; UI hint in the search panel.
  - Acceptance: unit tests per operator; existing 16 search tests stay green.
- [ ] **Search history & recent files**: persist last N queries + recently opened
      notes (adapter meta or localStorage); show in palette when query is empty.
  - Acceptance: unit tests for the history store; E2E: palette shows recents.
- [ ] **Large-vault performance**: benchmark load/index at 1k/10k/50k notes;
      optimize hot paths (basemap rebuilds per write are O(n) — cache and
      invalidate-on-change); consider a Web Worker for indexing.
  - Acceptance: documented benchmark script + timings; load < 1s at 10k notes.
- [ ] **Virtualized file explorer** for big vaults (windowed rendering of the
      flattened tree; e.g. simple manual virtualization — avoid new deps if possible).
  - Acceptance: 10k-row vault scrolls smoothly; E2E smoke stays green.
- [ ] **SQLite FTS5 adapter** for the Tauri build (web keeps the JS index).
  - Where: new `storage/sqlite-adapter` in the desktop phase; behind a facade so
    `VaultService.search` doesn't change. (Lands with Milestone 7.)

### Milestone 5 — Plugin architecture

- [ ] **Plugin API surface**: commands, shortcuts, sidebar panels, editor
      extensions, event subscriptions, metadata access, settings registration,
      context-menu actions. Design as a typed `PluginAPI` object passed to plugin
      init; registry in `src/plugins/`.
- [ ] **Security model**: plugins are user-installed JS; require explicit
      per-permission grants (storage, network, editor) shown at install time; run
      in an iframe/web-worker sandbox if feasible; document the trust model.
- [ ] **Example plugin + developer docs** (`docs/PLUGINS.md`, example in
      `examples/plugin-hello/`): e.g. a "random note" command + a stats panel.
- Acceptance: example plugin loads from a local folder, contributes a working
  command; docs build into the Pages site (Milestone 8).

### Milestone 6 — Settings, themes, customization

- [ ] **Settings panel** (modal): editor (font size, line wrap, spellcheck),
      appearance (theme, accent), files & links (use `[[wikilinks]]` vs markdown,
      attachment folder, daily-note folder), shortcuts reference. Persist via
      zustand+localStorage (extend `PersistedSlice`).
- [ ] **Property editing**: make the right-sidebar properties panel editable
      (text/number/bool/date/list per `inferPropertyType`); write back through a new
      `vault.setFrontmatterValue(path, key, value)` that preserves the rest of the
      YAML (use `parseYamlSubset`/`stringifyFrontmatter`).
- [ ] **Custom CSS snippets / theme editor**: user CSS injected into a scoped
      `<style>`; list/toggle in settings.
- [ ] **Bookmarks/favorites**: pin notes (adapter meta), explorer section + palette.
- [ ] **Daily notes & templates**: create/open today's note from a configurable
      template (folder, format `YYYY-MM-DD`, template variables).
- [ ] **Multiple vaults**: vault switcher (IndexedDB per vault already supports
      names — `IndexedDbAdapter(vaultName)`); store the active vault name in
      localStorage; migration path for the existing "default" vault.

### Milestone 7 — Desktop shell & synchronization

- [ ] **Tauri 2 shell**: Rust workspace (`src-tauri/`), `FileSystemAdapter`
      implementing `VaultAdapter` over real paths (atomic writes via temp+rename),
      native menu/shortcuts, bundling for macOS/Linux/Windows. NOTE: no Rust
      toolchain in the current dev container — needs `rustup` first.
- [ ] **Filesystem watching**: external-change detection (Tauri watcher events /
      web: File System Access API polling where available) → vault reload diffing.
- [x] **SyncProvider interface + engine** (per brief §20): provider-independent
      `SyncProvider` contract; 3-way hash-based merge, deletions, resurrection,
      conflict copies, persisted base state and journal; auto-sync scheduling and
      offline handling.
- [x] **Google Drive provider** (first cloud target): OAuth 2.0 (web GIS + Android
      PKCE, no hardcoded secrets/secrets in app), private `appDataFolder`, incremental
      hash sync, attachments, token refresh. (User-chosen Drive folder remains a
      future option — currently fixed to `appDataFolder`.)
- [~] **Conflict resolution UI**: never overwrite silently — conflict copies
  (`Note (conflict <date>).md`) local + remote, sync journal, status-bar sync
  indicator, manual + background sync are done; side-by-side compare/merge editor
  remains.
- [x] **Android app** (Capacitor 7): same web build wrapped natively, system-browser
      Google sign-in with PKCE + deep link callback, branded icon/splash, debug APK
      built by `.github/workflows/android.yml`. (Release signing / Play Store
      packaging remains.)
- [ ] **PWA/offline hardening** for the web build (service worker, installable).

### Milestone 8 — Release preparation

- [ ] **Performance pass**: startup time, bundle code-splitting (main chunk is
      ~330 KB gz — split remark/CM if needed), graph layout worker, memory.
- [ ] **Accessibility pass**: focus management for drawers/menus, ARIA audit,
      contrast in both themes, reduced-motion support for drawer animations.
- [ ] **User documentation site** on Pages (from `docs/`), plugin developer docs.
- [ ] **Example vault** shipped with the docs site (clearly-labeled sample content).
- [ ] **Releases**: semver tags + GitHub Releases for meaningful milestones
      (0.2.0 when Milestones 3–4 land is a reasonable next tag).

---

## 4. Known limitations & technical debt

- **Editor**: source-mode + decorations (markers stay visible); full WYSIWYG
  marker-hiding is not implemented. Inline embeds render as chips; whole-line
  embeds transclude.
- **Frontmatter**: parser covers the Obsidian property subset; nested maps are
  preserved in `raw` but not editable. Properties panel is read-only until
  Milestone 6.
- **Storage**: single "default" vault in IndexedDB under one origin; multi-vault
  and filesystem-backed vaults come with Milestones 2(done: import/export)/6/7.
- **Bundle**: two chunks (main ~330 KB gz + lazy graph ~140 KB gz); further
  splitting is a Milestone 8 task. Source maps are shipped (fine for a local
  tool; revisit if it matters).
- **Browser-reserved shortcuts**: Ctrl+W cannot be bound (tab close uses the ×
  button / middle-click / context menu).
- **Sync**: Google Drive sync uses the fixed private `appDataFolder` (no user-chosen
  folder picker), access tokens are memory/sessionStorage only (reconnect after a full
  browser/app restart), no side-by-side compare/merge editor yet (conflicts keep both
  files), and sync runs only while the app is open. The E2E suite runs against a
  network-stubbed Drive backend; live Google credentials are needed for a real-account
  check.
- **Android**: debug APK artifact only (no release signing configured); built with
  Capacitor WebView + system-browser OAuth; Tauri desktop still deferred (no Rust
  toolchain).
- **CI quirk**: SHA-256 object format requires the `init.defaultObjectFormat`
  step in all workflows (see bug log #1).
