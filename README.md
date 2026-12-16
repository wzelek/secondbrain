# SecondBrain

A local-first, markdown-native knowledge base with bidirectional links — inspired by
Obsidian, built with its own identity. Your notes are plain `.md` files; the app is an
index and a view over them, never the source of truth.

**Status:** early development (v0.1.0). See [TODO.md](./TODO.md) for the full plan and
progress, and [CHANGELOG.md](./CHANGELOG.md) for release history.

## Features (implemented)

- **Markdown editor** — CodeMirror 6 with syntax highlighting, wikilink autocomplete
  (`[[`), autosave (debounced, flushed on `Ctrl+S` / tab switch), word/char/cursor stats.
- **Views** — edit, preview (rendered), and split modes; GFM support (tables, task
  lists, strikethrough).
- **Wikilinks & backlinks** — `[[Note]]`, `[[Note|Alias]]`, `[[Note#Heading]]`,
  `![[embed]]` with Obsidian-style resolution (exact path → folder-relative → basename →
  shortest path), broken-link detection, backlinks panel, transclusion with cycle guard.
- **Rename propagation** — renaming/moving a note rewrites wikilinks pointing at it.
- **File explorer** — implicit folders, create/rename/delete notes and folders,
  collision-safe naming, recursive folder delete with confirmation.
- **Full-text search** — inverted-index engine with terms, `"phrases"`, `tag:` and
  `file:` filters, snippets, prefix matching.
- **Tags & properties** — inline `#tags`, nested tags, YAML frontmatter (typed values:
  text/number/boolean/date/list), properties panel, outline navigation.
- **Command palette / quick switcher** — `Ctrl+K`, fuzzy note search + commands.
- **Tabs** — multiple open notes, middle-click to close.
- **UI** — resizable sidebars, dark/light themes (persisted), status bar, keyboard
  shortcuts (`Ctrl+K` palette, `Ctrl+E` view mode, `Ctrl+B`/`Ctrl+Shift+B` sidebars,
  `Ctrl+F` search, `Ctrl+S` save).
- **Local-first storage** — notes persist in IndexedDB; works fully offline; no
  account, no cloud.

## Deferred (planned, see TODO.md)

Knowledge graph visualization, plugin system, daily notes/templates, drag & drop,
right-click context menus, live-preview (in-editor) wikilink decorations, multiple
vaults, File System Access API / Tauri desktop shell, synchronization providers.

## Quick start

```bash
npm install
npm run dev        # dev server (vite)
```

### Scripts

| Command             | Purpose                                                          |
| ------------------- | ---------------------------------------------------------------- |
| `npm run dev`       | Vite dev server                                                  |
| `npm run build`     | Typecheck + production build → `dist/`                           |
| `npm run preview`   | Serve the production build locally                               |
| `npm test`          | Unit tests (vitest)                                              |
| `npm run lint`      | ESLint                                                           |
| `npm run format`    | Prettier write                                                   |
| `npm run typecheck` | `tsc --noEmit`                                                   |
| `npm run test:e2e`  | E2E smoke test (needs `npm run build`; Chrome via `CHROME_PATH`) |

## Architecture

Four layers, strictly separated (details in [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)):

1. **`src/core/`** — pure domain logic (vault service, wikilink parsing, link index,
   search index, frontmatter, file tree, stats). No DOM, no storage — fully unit-tested.
2. **`src/storage/`** — `VaultAdapter` interface + implementations (IndexedDB for web,
   in-memory for tests; filesystem adapter planned for the Tauri desktop shell).
3. **`src/state/`** — Zustand store (tabs, view mode, layout, theme).
4. **`src/ui/`** — React components (shell, explorer, editor, preview, palette).

## Deployment

The web build is published to GitHub Pages via GitHub Actions
(`.github/workflows/deploy.yml`): **https://wzelek.github.io/secondbrain/**

Every push to `main` runs lint, typecheck, unit tests, the production build and the
E2E smoke test in CI, then deploys. The Pages site is enabled with source
"GitHub Actions" (the deploy workflow enables it automatically if missing).
The Tauri desktop shell is a later milestone; the adapter layer is designed for it.

## License

MIT — see [LICENSE](./LICENSE).
