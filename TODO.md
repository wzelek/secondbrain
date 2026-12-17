# TODO — SecondBrain implementation plan & progress

This file is the source of truth for project planning and implementation progress.
Product vision and full requirements: see the task description in the project brief
(build a full-featured Obsidian-inspired, local-first knowledge platform with its own
branding). Milestones below follow the brief's PHASE 1–12 structure.

Legend: `[x]` done · `[~]` partially done · `[ ]` not started

---

## Milestone 1 — Foundation & working app shell (PHASE 1+2) — COMPLETE (v0.1.0)

### Phase 1 — Repository inspection & architecture

- [x] Inspect repository (was empty: LICENSE + README only)
- [x] Choose stack: React + TypeScript (strict), Vite, Tailwind v4, Zustand,
      CodeMirror 6, unified/remark/rehype, Vitest, ESLint/Prettier
- [x] Architecture: layered core / storage / state / ui (docs/ARCHITECTURE.md)
- [x] Platform-adapter design (web now; Tauri filesystem adapter later)

### Phase 2 — Application foundation

- [x] Project scaffold (Vite + React + TS strict + Tailwind + Vitest + lint/format)
- [x] App shell: left sidebar, tabbed workspace, right sidebar, status bar
- [x] Resizable sidebars (drag handles, persisted widths)
- [x] Collapsible sidebars + panels
- [x] Dark/light themes (persisted)
- [x] Command palette / quick switcher (Ctrl+K): fuzzy note search + commands
- [x] Keyboard shortcuts (Ctrl+K/E/B/S/F)
- [x] Error states (vault load failure, operation errors surfaced in UI)

### Domain core (pulled forward from Phases 3–6 where needed for a working shell)

- [x] Wikilink parsing: `[[Note]]`, `[[Note|Alias]]`, `[[Note#Heading]]`,
      `[[Note#Heading|Alias]]`, `![[embed]]`, code-aware scanning, escapes
- [x] Link resolution (exact path → folder-relative → basename → shortest path)
- [x] Backlinks index, broken-link detection, tag index
- [x] Rename propagation (wikilink rewriting across the vault, incl. embeds,
      headings, aliases, frontmatter preservation)
- [x] File tree ops: validate, collision-safe names, move/rename, folder ops
- [x] Vault service: CRUD, folders (incl. empty), recursive delete, events
- [x] Full-text search index: terms, phrases, tag:/file: filters, prefix, snippets
- [x] YAML frontmatter subset (typed props: text/number/boolean/date/list)
- [x] Stats: words/chars (CJK-aware), outline extraction
- [x] IndexedDB storage adapter + in-memory adapter for tests

### Editor & rendering

- [x] CodeMirror 6 editor: markdown highlighting, wikilink autocomplete
- [x] Autosave (debounced) + flush on Ctrl+S / tab switch / unmount
- [x] View modes: edit / preview / split (Ctrl+E)
- [x] Sanitized HTML preview (remark GFM + rehype-sanitize)
- [x] Wikilink clicks in preview: open note or create from broken link
- [x] Block transclusion with depth limit + circular-embed guard
- [x] Inline embed chips

### UI features

- [x] File explorer: tree, open, inline rename, delete w/ confirmation,
      new note (root + in-folder), new folder, per-row actions
- [x] Tabs: open/close (button + middle-click), active highlight
- [x] Right sidebar: backlinks (with via-link context), outline (click-to-scroll),
      properties, broken links
- [x] Left sidebar: vault header, search panel with results + snippets
- [x] Status bar: note count, word/char counts, cursor position, save state
- [x] Empty state for empty vault (no demo data)

### Testing & quality

- [x] 146 unit tests (core modules, frontmatter, filetree, search, stats,
      wikilinks, linkindex, vault incl. rename propagation, markdown pipeline)
- [x] E2E smoke test (headless Chrome): boot → create → edit → autosave →
      wikilinks → backlinks → preview → palette → theme → reload persistence
- [x] ESLint (0 errors/warnings), tsc strict clean, Prettier
- [x] Production build verified (dist/, relative base for Pages)

### CI/CD & docs

- [x] GitHub Actions: CI (lint + typecheck + test) and Pages deployment
      (live: https://wzelek.github.io/secondbrain/, verified by E2E smoke test
      against the production URL)
- [x] README, CHANGELOG, docs/ARCHITECTURE.md, this TODO.md

---

## Milestone 2 — Editor depth & vault management (PHASE 3+4 remainder) — COMPLETE

- [x] Live Preview styling in editor (wikilink/embed/heading/task decorations
      inside CodeMirror). Note: enhances the source in place (markers stay
      visible, Obsidian-style); full WYSIWYG marker-hiding not implemented.
- [x] Markdown formatting shortcuts (Ctrl+B bold, Ctrl+I italic, Ctrl+Enter
      checklist toggle, Ctrl+Shift+H heading cycle; Enter list continuation &
      checklist-marker preservation via @codemirror/lang-markdown; wikilink
      wrap helper)
- [x] Drag & drop organization in file explorer (move notes/folders onto a
      folder, or to root; CDP-driven E2E coverage)
- [x] Right-click context menus (explorer rows: open/new note/rename/delete;
      tabs: close/close others/close to the right). Editor & preview-link menus
      still pending.
- [x] Import: markdown files and whole folders (file input + webkitdirectory,
      sub-path preserving). File System Access API not used (broader browser
      support); folder *watching* still deferred to Milestone 7.
- [x] Export: active note downloads as .md (palette command + explorer menu).
      Whole-vault export (zip) not implemented.
- [x] File recovery / version history: capped per-note snapshots persisted in
      adapter metadata, restore dialog, undoable restores, carried over on
      rename.
- [x] Unlinked mentions: word-boundary detector + right-sidebar panel.
- [x] Attachment management: attach files (button + palette command) stored
      under `attachments/`, embed inserted at the cursor; `![[image.png]]`
      renders as <img> (images) or a download link (other files) via object
      URLs. Inline vs block image sizing is basic.
- [x] Context menus: explorer rows, tabs, editor (markdown formatting actions)
      and preview links (open / create / open-in-new-tab / copy text).
- [x] Mobile/responsive layout: below 1024px the sidebars become slide-in
      drawers under a mobile top bar (explorer / new note / title / search /
      details), touch-visible row actions, 16px touch inputs (no iOS zoom),
      dynamic viewport height, notch safe areas, compact status bar.
      Covered by scripts/mobile-test.mjs (phone emulation, taps, overflow).
- [ ] External filesystem change detection (File System Access API polling) —
      deferred to Milestone 7 (desktop/filesystem adapter)

## Milestone 3 — Knowledge graph (PHASE 7) — IN PROGRESS (core done)

- [x] Graph view (Cytoscape.js, lazy-loaded/code-split): full-screen overlay
      opened from the sidebar button or the palette ("Open knowledge graph").
- [x] Zoom / pan / drag (cytoscape built-ins), node size by connection count,
      click-to-open, active-note highlighting with neighborhood fade.
- [x] Auto-update from the link index (rebuilds on vault changes).
- [x] Basic filtering: note-name search + hide-orphans toggle.
- [ ] Advanced filtering: by tag, by folder, broken links; configurable colors.
- [ ] "Local graph" mode (ego graph of the current note) as a distinct view.
- [ ] Performance validation at 1k / 10k / 50k nodes (cose layout tuning).

## Milestone 4 — Search & indexing depth (PHASE 6 remainder)

- [ ] Search operators refinement (AND/OR/NOT, regex option)
- [ ] Search history, recent files
- [ ] Incremental indexing hardening + large-vault performance (1k/10k/50k notes)
- [ ] Virtualized file explorer for large vaults
- [ ] SQLite FTS5 adapter for the desktop build (web keeps the JS inverted index)

## Milestone 5 — Plugin architecture (PHASE 9)

- [ ] Plugin API surface (commands, shortcuts, sidebar panels, editor extensions,
      events, metadata access, settings, context menu actions)
- [ ] Security model (explicit trust/permissions for untrusted plugins)
- [ ] Example plugin + developer documentation

## Milestone 6 — Settings, themes, customization (PHASE 10)

- [ ] Settings panel (editor, appearance, files & links, shortcuts)
- [ ] Custom CSS snippets / theme editor
- [ ] Per-note stats view, bookmarks/favorites
- [ ] Daily notes & templates
- [ ] Multiple vaults + vault switcher

## Milestone 7 — Desktop shell & synchronization (PHASE 2 desktop + §20)

- [ ] Tauri 2 desktop shell (Rust workspace, filesystem adapter implementation)
- [ ] SyncProvider interface + sync engine (queues, hashes, revisions, retries)
- [ ] Google Drive provider (OAuth 2.0, incremental sync, conflict files)
- [ ] Conflict resolution UI (compare & merge), sync journal, status-bar indicator
- [ ] PWA / offline hardening for the web build

## Milestone 8 — Release preparation (PHASE 11+12)

- [ ] Performance profiling & optimization pass (startup, indexing, graph)
- [ ] Accessibility pass (keyboard nav, ARIA, contrast)
- [ ] User documentation site (Pages), plugin developer docs
- [ ] Example vault, versioned releases (semver + GitHub Releases)

---

## Known limitations (documented, not silent)

- **CI quirk (solved):** this repository uses the SHA-256 git object format.
  `actions/checkout` runs `git init` internally (SHA-1 default), which cannot
  fetch from a SHA-256 server. Both workflows therefore set
  `init.defaultObjectFormat=sha256` before checkout. Do not remove that step.
- Editor is source-mode + separate preview panes; in-editor live preview
  decorations are Milestone 2.
- Inline embeds (`![[Note]]` mid-line) render as clickable chips; whole-line
  embeds transclude fully.
- Frontmatter parser covers the Obsidian property subset (scalars, inline & block
  lists); nested maps are preserved in `raw` but not editable yet.
- Properties panel is read-only in v0.1.0 (editing planned with Milestone 2).
- Web build stores the vault in IndexedDB under one origin; multi-vault and
  filesystem-backed vaults come with Milestones 2/7.
- Bundle is a single chunk (~330 KB gz, CodeMirror + remark dominate); code
  splitting is a Milestone 8 performance task.
- `Ctrl+W` (close tab) is reserved by browsers; use the tab's × button or
  middle-click instead.
