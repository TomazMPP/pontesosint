# Desktop stack evaluation, late 2026 (checked 2026-12-02)

Versions below come from live crates.io and npm registry queries and from official docs. Anything I could not confirm is marked UNVERIFIED.

## 1. Tauri 2: status and maturity

- **Current stable:** `tauri` 2.13.0, released 2026-11-28 ([crates.io](https://crates.io/crates/tauri)). `@tauri-apps/api` and `@tauri-apps/cli` are also 2.13.0. Tauri 2.13 needs Rust 1.92 or newer. The plugins workspace needs Rust 1.94 ([README](https://github.com/tauri-apps/plugins-workspace)).
- **Tauri 2.12** came out 2026-09-26 ([blog](https://v2.tauri.app/blog/tauri-2.12)). It dropped Windows 7 and set the minimum Rust version policy to "stable minus 3". It also added `on_permission_request` and `limitNavigationsToAppBoundDomains`, and fixed event listeners leaking when a window closed.
- **Tauri 3 is in alpha** (3.0.0-alpha.6, 2026-11-06). Its main change is that the webview runtime becomes a choice: either Wry or CEF (`tauri-runtime-cef` 3.0.0-alpha.7, with no stable release yet). It also has many API breaks ([alpha.0 notes](https://newreleases.io/project/github/tauri-apps/tauri/release/tauri-v3.0.0-alpha.0)). Don't build on it yet.
- **Platform maturity:**
  - Windows uses WebView2, an evergreen Chromium, and is the strongest platform.
  - macOS uses WKWebView, so CSS support follows the OS's Safari version. Tailwind v4 needs Safari 16.4 or newer.
  - Linux uses WebKitGTK and is the weakest. NVIDIA and DMABUF setups can show blank windows; the documented workaround is `WEBKIT_DISABLE_DMABUF_RENDERER=1` ([docs](https://v2.tauri.app/develop/debug/linux-graphics/)).
- **Capabilities** ([docs](https://v2.tauri.app/security/capabilities/)):
  - They are granted per window label and can be limited per platform. Remote origins get access only through an explicit `remote.urls` entry.
  - Two caveats matter here:
    - All registered commands are available to every window by default. To restrict that, list them with `AppManifest::commands` in `build.rs`.
    - On Linux and Android, Tauri cannot tell an `<iframe>` apart from the window that contains it.
  - Capabilities do not protect against bugs in your own Rust code or against scopes that are too permissive.
- **Channels** (`tauri::ipc::Channel<T>`) are ordered and fast. Tauri itself uses them for download progress and child-process output. Events serialize to JSON and evaluate JavaScript, so they are a poor fit for high-throughput data ([docs](https://v2.tauri.app/develop/calling-frontend/)). Use Channels for streaming LLM tokens, job progress and search results.
- **Sidecars** are declared in `bundle.externalBin`, with one binary per platform named `name-<target-triple>`. The frontend needs `shell:allow-execute` or `shell:allow-spawn` with `"sidecar": true` and argument validators. From Rust, call `app.shell().sidecar()` ([docs](https://v2.tauri.app/develop/sidecar/)).
- **Plugin versions** (crate and npm match):

| Plugin | Version |
|---|---|
| sql | 2.7.0 |
| fs | 2.8.0 |
| dialog | 2.9.0 |
| shell | 2.6.0 |
| http | 2.10.0 |
| store | 2.5.1 |
| window-state | 2.5.1 |
| global-shortcut | 2.4.1 |
| updater | 2.14.1 |
| single-instance | 2.5.5 (crate only) |

- **Stronghold vs keyring:**
  - Stronghold is formally deprecated. Issue [#3494](https://github.com/tauri-apps/plugins-workspace/issues/3494), opened 2026-07-16, says the upstream crate "has been unmaintained for a long time" and that "the plugin will not be available in Tauri v3".
  - The `keyring` crate (4.2.0, 2026-08-29) is now just a wrapper. The recommended setup is `keyring-core` 1.1.0 plus one store crate per OS:
    - Windows Credential Manager: `windows-native-keyring-store` 1.1.0
    - macOS Keychain: `apple-native-keyring-store` 1.0.3
    - Linux Secret Service: `zbus-secret-service-keyring-store` 1.0.1 or `dbus-secret-service-keyring-store` 1.1.0
  - The community `tauri-plugin-keyring` (0.1.0, 2024) is stale. Call keyring from Rust directly instead.

## 2. SQLite in Rust

- **rusqlite** 0.43.0 (2026-11-15) uses `libsqlite3-sys` 0.40.0, which bundles SQLite 3.54.1 (source date 2026-10-16).
  - The `bundled` build always compiles in `SQLITE_ENABLE_FTS5`, `FTS3`, `JSON1`, `RTREE`, `STAT4`, `DBSTAT_VTAB`, `COLUMN_METADATA` and `LOAD_EXTENSION`.
  - It also sets **`SQLITE_DEFAULT_FOREIGN_KEYS=1`**, so foreign keys are on by default ([build.rs](https://github.com/rusqlite/rusqlite/blob/master/libsqlite3-sys/build.rs)).
  - So yes, FTS5 and JSON are both included.
- **rusqlite_migration** 2.9.0 (2026-11-23) targets rusqlite 0.43, needs Rust 1.89, and has a `from-directory` feature for loading migration files.
- **SQLCipher** (`bundled-sqlcipher` uses the pinned `sqlcipher-src =421.0.0`; the same FTS5 and JSON flags apply):
  - On Windows, the build stops with "Missing environment variable OPENSSL_DIR" unless you set `OPENSSL_DIR` or use `-vendored-openssl`.
  - The vendored OpenSSL build (`openssl-src`) **always runs Perl** (from `OPENSSL_SRC_PERL`, `PERL` or `perl`) and uses `nmake` from MSVC.
  - **NASM is optional.** The build looks for it with `where nasm` and falls back to `no-asm` if it's missing. `OPENSSL_RUST_USE_NASM` forces it on or off ([src](https://github.com/alexcrichton/openssl-src-rs/blob/main/src/lib.rs)).
  - Use Strawberry Perl. That Git-for-Windows' MSYS Perl breaks MSVC builds is UNVERIFIED.
  - macOS uses CommonCrypto, so it needs no OpenSSL.
- **tauri-plugin-sql** 2.7.0 runs on sqlx 0.9.1.
  - Its default permissions are `load`, `select` and `close`. Running `execute` has to be granted explicitly.
  - It does not support SQLCipher. Migrations are Rust structs.
  - Mixing it with rusqlite is fragile. `libsqlite3-sys` declares `links="sqlite3"`, so only one version can be in the build. `sqlx-sqlite` currently accepts versions >=0.30.1 and <0.41, so the two only work together by chance.
- **Thin SQL bridge vs typed commands:**
  - A bridge is quick to prototype. But any XSS, or prompt-injection output that reaches the DOM, could then run arbitrary SQL, including `DROP` or `ATTACH`, which can create files. It also spreads the schema across the UI and cannot enforce provenance invariants.
  - Typed commands can enforce provenance on writes, wrap work in transactions, write an audit log, sanitize FTS5 query syntax, and stream results over Channels.
  - Code-generation options:
    - `tauri-specta` 2.0.0-rc.29 (still a release candidate; Tauri 2.13 added Specta support for `Request`/`Response`)
    - `ts-rs` 12.0.1 (stable)
    - `taurpc` 0.8.2
  - Connection pools: `r2d2_sqlite` 0.38.0, `deadpool-sqlite` 0.15.0, `tokio-rusqlite` 0.10.0.

## 3. Exporting HTML to PDF

- **Windows:** `ICoreWebView2_7::PrintToPdf`, available since WebView2 1.0.1020.30 ([ref](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2_7)). `PrintToPdfStream` also exists.
  - Only one print job can run at a time.
  - The defaults are Letter size (8.5×11 in), 1 cm margins, **backgrounds FALSE** and headers/footers FALSE ([settings](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2printsettings)). Create settings explicitly with `ICoreWebView2Environment6::CreatePrintSettings`.
  - Reach it through `webview.with_webview(|p| p.controller()…)`. Whether an `environment()` accessor exists in 2.13 is UNVERIFIED.
  - Pin `webview2-com` 0.39 and `windows` 0.62 to match wry 0.58.2. Otherwise the COM types won't line up.
- **macOS:** `WKWebView.createPDF` (macOS 11 and later) produces one tall, unpaginated page. Paginated output means using `NSPrintOperation` and saving to a file; how reliable that is remains UNVERIFIED.
- **Linux:** WebKitGTK has no export API ([WebKit bug 212814](https://bugs.webkit.org/show_bug.cgi?id=212814)). The workaround is `webkit_print_operation_print` with an output-URI setting, and it can fail without an error.
- **Alternatives:**
  - **Typst** 0.15.1 (2026-07-17), embedded with `typst-as-lib` 0.18.0. Output is deterministic and identical on every OS, and it handles footnotes and bibliographies.
  - **Playwright** 1.65.2: `page.pdf()` from the Python helper gives full Chromium fidelity.
  - **Tauri 3 with CEF**, later.

## 4. Electron: an honest comparison

Electron 45.6.0 (2026-12-01) ships Chromium 156 and Node 24.23 ([release](https://releases.electronjs.org/release/v45.6.0)).

**Real advantages:**
- The same Chromium on every OS, which helps canvas performance and CSS consistency.
- Built-in `webContents.printToPDF`.
- Playwright and the Node ecosystem in the same process.
- Chrome DevTools Protocol access through `webContents.debugger`, for MHTML and HAR capture.
- `WebContentsView` with session partitions, which suits an embedded browser for evidence capture.
- `better-sqlite3` 13.2.0.

**safeStorage** ([docs](https://www.electronjs.org/docs/latest/api/safe-storage)):
- Backends are Keychain, DPAPI, and libsecret or kwallet.
- On Linux without a secret store it falls back to `basic_text`, which uses a hardcoded password.
- The synchronous API is deprecated and will be removed in Electron 46.
- DPAPI does not protect data from other apps running as the same user.

**Costs:** bundles of roughly 100 MB or more, rebuilding native modules for each Electron version, and a larger Node attack surface in an app where agents act. Its main strengths, PDF output and high-fidelity page capture, are already covered by Typst and the Playwright helper. **That is not a strong enough reason to switch.**

## 5. Frontend baseline (npm, 2026-12-02)

| Package | Version | Notes |
|---|---|---|
| react / react-dom | 19.3.1 | Released 2026-10-14 |
| vite | 8.4.1 | Vite 8 (2026-03-12) uses Rolldown as its only bundler; needs Node 20.19+ or 22.12+ ([blog](https://vite.dev/blog/announcing-vite8)) |
| @vitejs/plugin-react | 6.3.1 | No Babel dependency; uses Oxc for React Refresh |
| tailwindcss, @tailwindcss/vite | 4.3.5 | Released 2026-11-06 |
| shadcn CLI | 4.23.1 | CLI v4 since March 2026. **Base UI became the default in July 2026**; Radix and React Aria remain supported ([changelog](https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default)) |
| @base-ui/react / radix-ui | 1.9.0 / 1.8.1 | |
| react-resizable-panels | 4.27.0 | v4 (2025-12-16) changed the API from v3 |
| cmdk | 1.1.1 | Last published 2025-03-14, 57 open issues, depends on Radix internally. Still what shadcn's Command component uses |
| @tanstack/react-query | 5.108.4 | |
| @tanstack/react-table | 9.3.1 | v9 (2026-08-04): `useReactTable` became `useTable`; features must be declared explicitly |
| @tanstack/react-virtual | 3.14.31 | |
| zustand | 5.1.0 | |
| react-router | 8.5.3 | v8 (2026-06-17): needs React 19.2.7+, ESM only, `react-router-dom` removed |
| @tanstack/react-router | 1.170.46 | |
| typescript | 7.0.2 | Native Go port (2026-07-08). Settings deprecated in 6.0 (e.g. `baseUrl`) are now hard errors, and it ships no compiler API ([blog](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)) |
| @xyflow/react | 13.0.3 | 13.0.0 is only from 2026-11-16 |

## Recommendation for this project

1. **Runtime:** Use Tauri `~2.13` with Wry. Don't use the 3.0 alphas. Keep platform-specific code (PDF, page capture) behind Rust traits so a later move to the CEF runtime stays cheap. Windows is the main target, macOS second, Linux best-effort with a DMABUF fallback switch.
2. **Database:** Use `rusqlite` 0.43 with `bundled-sqlcipher-vendored-openssl` and `rusqlite_migration` 2.9 (migrations embedded from SQL files).
   - Turn on WAL. Use one writer actor and a separate read pool.
   - Build FTS5 external-content tables kept in sync by triggers.
   - **Turn on encryption from day one**, because the data is personal information and migrating later is painful.
   - On Windows CI, install Strawberry Perl, NASM and the VS Build Tools.
   - **Don't use tauri-plugin-sql**: no raw SQL bridge, and no second SQLite stack.
3. **Secrets:** Use `keyring-core` with the native store crates to hold the database key, a random 256-bit value, and the LLM API keys. On Linux without Secret Service, fall back to a key derived from a passphrase. No Stronghold.
4. **IPC:** Use typed commands only, with TypeScript bindings generated by `tauri-specta` pinned to an exact version (fall back to `ts-rs` if the release-candidate churn causes problems). Use Channels for agent tokens, job progress and result streams, and events only for small notifications. Put TanStack Query in front of `invoke` as the cache layer.
5. **Capabilities and security:**
   - The main window gets only core, dialog, window-state and global-shortcut. **No fs, shell, http or sql** access from the frontend.
   - All network traffic goes through Rust (`reqwest`) with per-domain rate limits and provenance logging. This also makes the "no bypassing" constraint enforceable in one place.
   - List allowed commands with `AppManifest::commands`, and set a strict CSP.
   - Never put scraped HTML in an iframe in the main window, because of the Linux iframe IPC caveat. Show sanitized text or a screenshot, or open it in a separate window with no capabilities.
6. **Plugins:** single-instance (registered first), window-state, dialog, global-shortcut, store (UI preferences only), log, opener. Add the updater once signing is in place. Use the shell plugin only from Rust, to start the Python sidecar.
7. **Reports:** Use Typst as the main PDF engine. Its output is deterministic, so you can hash it into the evidence vault, and citations become footnotes. Generate the HTML and Markdown exports from the same report data. WebView2 `PrintToPdf` can serve as a "print this view" option on Windows, and Playwright `page.pdf()` when the helper is installed.
8. **Frontend:** React 19.3, Vite 8, Tailwind 4.3, and shadcn CLI 4 with Base UI (the default). Choose Radix instead only if you want to reuse a lot of existing Radix-based blocks.
   - Also: react-resizable-panels 4, cmdk through shadcn's Command component, TanStack Table 9 and Virtual 3, and Zustand for UI and canvas state.
   - **Use TanStack Router rather than React Router 8.** Its type-safe search parameters suit filter and workspace state, and it works with memory or hash history.
   - Use TypeScript 7 for type-checking. Check that your linter supports it, since TS 7 has no compiler API (typescript-eslint compatibility is UNVERIFIED).
   - Pin `@xyflow/react` to 12.12.1 until v13 has been out longer.