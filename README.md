# SecondBrain

A local-first, markdown-native knowledge base with bidirectional links — inspired by
Obsidian, built with its own identity. Your notes are plain `.md` files; the app is an
index and a view over them, never the source of truth.

**Status:** early development (v0.1.0). See [TODO.md](./TODO.md) for the full plan and
progress, and [CHANGELOG.md](./CHANGELOG.md) for release history.

## Features (implemented)

- **Markdown editor** — CodeMirror 6 with syntax highlighting, wikilink autocomplete
  (`[[`), live-preview decorations, formatting shortcuts, autosave (debounced, flushed on
  `Ctrl+S` / tab switch), word/char/cursor stats.
- **Views** — edit, preview (rendered), and split modes; GFM support (tables, task
  lists, strikethrough).
- **Wikilinks & backlinks** — `[[Note]]`, `[[Note|Alias]]`, `[[Note#Heading]]`,
  `![[embed]]` with Obsidian-style resolution (exact path → folder-relative → basename →
  shortest path), broken-link detection, backlinks panel, unlinked mentions,
  transclusion with cycle guard.
- **Rename propagation** — renaming/moving a note rewrites wikilinks pointing at it;
  folder rename is pre-validated and atomic.
- **File explorer** — implicit and empty folders, create/rename/delete notes and folders,
  drag & drop moves, right-click context menus, collision-safe naming, recursive folder
  delete with confirmation.
- **Full-text search** — inverted-index engine with terms, `"phrases"`, `tag:` and
  `file:` filters, snippets, prefix matching.
- **Tags & properties** — inline `#tags`, nested tags, YAML frontmatter (typed values:
  text/number/boolean/date/list), properties panel, outline navigation.
- **Command palette / quick switcher** — `Ctrl+K`, fuzzy note search + commands.
- **Tabs** — multiple open notes, middle-click / context menu close.
- **Attachments, import/export, version history** — attach files under `attachments/`,
  import markdown files/folders, export `.md`, restore previous note snapshots.
- **Knowledge graph** — lazy-loaded Cytoscape.js view with node-size by degree, search
  and hide-orphans filters, neighborhood highlight, click-to-open, and animated
  spring-damper drag physics (connected notes follow the dragged node).
- **Google Drive sync** — optional two-way sync of notes and attachments to Google
  Drive's private `appDataFolder` (OAuth, content-hash change detection, conflict copies,
  sync journal, status-bar indicator, manual + auto sync). No server, no hardcoded
  secrets.
- **Android app** — Capacitor wrapper around the same build (system-browser Google
  sign-in with PKCE, deep-link return, branded icon/splash); APKs are built in CI.
- **Local-first storage** — notes persist in IndexedDB; works fully offline; sync is
  optional.
- **UI** — resizable sidebars, dark/light themes (persisted), status bar, keyboard
  shortcuts (`Ctrl+K` palette, `Ctrl+E` view mode, `Ctrl+B`/`Ctrl+Shift+B` sidebars,
  `Ctrl+F` search, `Ctrl+S` save), phone layout with drawer sidebars.

## Quick start

```bash
npm install
npm run dev        # dev server (vite)
```

### Scripts

| Command                | Purpose                                                                  |
| ---------------------- | ------------------------------------------------------------------------ |
| `npm run dev`          | Vite dev server                                                          |
| `npm run build`        | Typecheck + production build → `dist/`                                   |
| `npm run preview`      | Serve the production build locally                                       |
| `npm test`             | Unit tests (vitest)                                                      |
| `npm run lint`         | ESLint                                                                   |
| `npm run format`       | Prettier write                                                           |
| `npm run typecheck`    | `tsc --noEmit`                                                           |
| `npm run test:e2e`     | Desktop E2E smoke test (needs `npm run build`; Chrome via `CHROME_PATH`) |
| `npm run test:sync`    | Google Drive sync E2E with stubbed OAuth/Drive (needs build)             |
| `npm run android:sync` | Build web assets and copy them into the Android project                  |
| `npm run android:open` | Open the Android project in Android Studio                               |

Additional E2E scripts: `node scripts/mobile-test.mjs` (390×844 phone emulation) and
`node scripts/sync-test.mjs`. Set `TARGET_URL=https://wzelek.github.io/secondbrain/` to
run the desktop/mobile suites against the live site.

## Google Drive sync setup

1. In [Google Cloud Console](https://console.cloud.google.com/) create a project, enable
   the **Google Drive API** and configure the OAuth consent screen with the
   `https://www.googleapis.com/auth/drive.appdata` scope.
2. Create an OAuth 2.0 **Web application** client ID:
   - Add your site origin (e.g. `https://wzelek.github.io`) to **Authorized JavaScript
     origins**.
   - For the Android app add `https://wzelek.github.io/secondbrain/oauth-callback.html`
     to **Authorized redirect URIs**.
3. Open SecondBrain → Settings (status-bar sync indicator or `Ctrl+K` → “Settings…”),
   paste the client ID and click **Connect with Google**.

Notes and attachments are stored as files in the app's private Drive folder
(`appDataFolder`); metadata (`sbPath`, `sha256`) lives in Drive `appProperties`. The sync
engine compares local, remote and last-synced hashes, propagates creations/edits/deletes
both ways, and on conflicting edits keeps the local version plus a
`Note (conflict YYYY-MM-DD HHMMSS).md` copy of the remote version (locally and in Drive).
Access tokens are kept in memory (mirrored to sessionStorage for reload continuity only)
— no client secret or refresh token is stored in the app.

## Android app

The Android app is a [Capacitor](https://capacitorjs.com/) shell (`android/`,
`capacitor.config.ts`) around the same web build. Google sign-in uses Authorization Code

- PKCE through Chrome Custom Tabs; `public/oauth-callback.html` (deployed with the site)
  forwards the callback to the `com.wzelek.secondbrain://oauth2redirect` deep link
  registered in `AndroidManifest.xml`.

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug     # needs Android SDK 35 + JDK 17/21
# → android/app/build/outputs/apk/debug/app-debug.apk
```

Pushing to `main` also runs `.github/workflows/android.yml`, which builds the debug APK
and uploads it as the `secondbrain-android-debug` workflow artifact.

## Architecture

Layers, strictly separated (details in [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)):

1. **`src/core/`** — pure domain logic (vault service, wikilink parsing, link index,
   search index, frontmatter, file tree, stats). No DOM, no storage — fully unit-tested.
2. **`src/storage/`** — `VaultAdapter` interface + implementations (IndexedDB for web,
   in-memory for tests).
3. **`src/sync/`** — provider-independent `SyncProvider` contract, 3-way sync engine,
   Google Drive provider and OAuth flows (web GIS + native PKCE).
4. **`src/state/`** — Zustand stores (tabs, view mode, layout, theme; sync config/status).
5. **`src/ui/`** — React components (shell, explorer, editor, preview, palette, settings).

## Deployment

The web build is published to GitHub Pages via GitHub Actions
(`.github/workflows/deploy.yml`): **https://wzelek.github.io/secondbrain/**

Every push to `main` runs lint, typecheck, unit tests, the production build and all E2E
suites (desktop, mobile, sync) in CI, then deploys. The Pages site is enabled with source
"GitHub Actions" (the deploy workflow enables it automatically if missing). The
`android.yml` workflow builds the debug APK in parallel. The Tauri desktop shell is a
later milestone; the adapter layer is designed for it.

## License

MIT — see [LICENSE](./LICENSE).
