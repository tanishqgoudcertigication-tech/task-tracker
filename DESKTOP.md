# Task Tracker — Windows Desktop App (Tauri 2)

This guide covers developing, building, signing, updating, and releasing the native Windows desktop version of **Task Tracker** using **Tauri 2 + Rust + WebView2**.

The desktop app uses a **hybrid architecture**:

- **Desktop shell**: Tauri 2 + Rust + Windows WebView2 (`src-tauri/`)
- **Development UI**: Loads the live Next.js dev server (`http://localhost:3000`) via `beforeDevCommand: "npm run dev"`
- **Production UI**: Loads the deployed HTTPS app (`https://task-tracker-phi-self.vercel.app`) directly — **no Next.js static export**, preserving all `/api/**` routes, Nodemailer, server-side Supabase verification, and existing security headers
- **Offline fallback**: If the server is unreachable, `src-tauri/fallback/index.html` renders a branded reconnect screen

---

## 1. Prerequisites on Windows 10/11 (64-bit)

1. **Node.js** 20+ (already installed)
2. **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 11; installer bundles `embedBootstrapper` for Windows 10)
3. **Rust toolchain (MSVC)** — install via `winget` or https://rustup.rs:
   ```powershell
   winget install Rustlang.Rustup
   rustup default stable-x86_64-pc-windows-msvc
   ```
4. **Visual Studio Build Tools 2022** with the **"Desktop development with C++"** workload:
   ```powershell
   winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```
5. Verify both toolchains in a new terminal:
   ```powershell
   rustc --version
   cargo --version
   ```

---

## 2. Developer Commands

All existing Next.js commands remain unchanged:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run Next.js web app locally (`http://localhost:3000`) |
| `npm run build` | Build Next.js production web app |
| `npm run test` | Run Vitest unit tests |
| `npm run lint` | Run ESLint |
| `npm run desktop:dev` | Launch Tauri 2 Windows desktop app connected to local Next.js dev server |
| `npm run desktop:build` | Compile Rust binary + build signed-ready NSIS (`.exe`) and WiX (`.msi`) installers |

---

## 3. Native Windows Features

- **Native notifications**: `@tauri-apps/plugin-notification` wired into `src/lib/task-notifications.ts` (task assignments & alerts) and `src/context/chat-context.tsx` (team & DM messages when unfocused/hidden).
- **System tray**: Built in `src-tauri/src/lib.rs` with **Open Task Tracker**, **My Tasks**, **Team Chat**, **Calendar**, **Check for Updates**, **Launch at Startup** (synced checkbox), and **Quit**. Closing the window hides it to the tray while keeping Supabase Realtime alive.
- **Native file dialogs**:
  - Task attachments (`PhotoPicker`): Rust `pick_and_read_attachments` validates extension allowlist (`.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`, `.pdf`) and 5 MB max size, then passes standard `File` objects through the existing client validation and server magic-byte verification (`/api/photos/upload`).
  - CSV exports (`Admin → Reports → Export CSV`): Rust `save_csv_dialog` sanitizes the filename, enforces `.csv` extension and 20 MB cap, and saves UTF-8 RFC-4180 CSV with formula-injection neutralization.
- **Windows startup**: Opt-in only via **Launch at Startup** in the tray menu or user dropdown (**Desktop** section). Never enabled automatically.
- **Automatic updates**: Official `tauri-plugin-updater` + `tauri-plugin-process` with update confirmation modal, download progress bar, error handling, and one-click restart.
- **External links & navigation guard**: `on_navigation` and `open_external_url` allow only the exact production origin (`https://task-tracker-phi-self.vercel.app`) inside the WebView (plus `http://localhost:3000` in debug builds). All other `http(s)` links open in the default OS browser; `javascript:`, `file:`, and `data:` navigation is blocked.

---

## 4. Security Configuration

- `src-tauri/capabilities/default.json` grants least-privilege permissions strictly to `https://task-tracker-phi-self.vercel.app` and `https://task-tracker-phi-self.vercel.app/*`.
- Broad filesystem permissions (`fs:allow-read-file` / `fs:allow-write-file`) are **not** granted to the WebView — file access happens solely through dialog-driven Rust commands.
- Every custom Rust command calls `ensure_trusted_caller(&window)` to reject calls from untrusted origins.
- Never place Supabase service-role keys, SMTP credentials, admin secrets, or updater private signing keys in `src-tauri/` or commit them to Git. `*.key` is ignored in `.gitignore`.

---

## 5. Signing Keys & Automatic Updates Setup

1. Generate a Tauri updater keypair **outside this repository** (e.g., in `%USERPROFILE%\.tauri\`):
   ```powershell
   npx tauri signer generate -w "$env:USERPROFILE\.tauri\task-tracker.key"
   ```
2. Copy the generated **public key** (`task-tracker.key.pub`) into `src-tauri/tauri.conf.json`:
   ```json
   "plugins": {
     "updater": {
       "pubkey": "<YOUR_PUBLIC_KEY>",
       "endpoints": [
         "https://task-tracker-phi-self.vercel.app/desktop/latest.json"
       ]
     }
   }
   ```
3. Store the **private key** and password as CI/local environment variables when building releases (never commit them):
   ```powershell
   $env:TAURI_SIGNING_PRIVATE_KEY = Get-Content "$env:USERPROFILE\.tauri\task-tracker.key" -Raw
   $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<YOUR_KEY_PASSWORD>"
   npm run desktop:build
   ```
4. Built installers and updater artifacts appear in:
   - `src-tauri/target/release/bundle/nsis/Task Tracker_0.1.0_x64-setup.exe`
   - `src-tauri/target/release/bundle/msi/Task Tracker_0.1.0_x64_en-US.msi`
   - Corresponding `.sig` signature files for `latest.json`.
5. Host `latest.json` at the configured HTTPS endpoint (for example, GitHub Releases `https://github.com/<OWNER>/<REPO>/releases/latest/download/latest.json` or `public/desktop/latest.json` on your deployment).

### Optional Windows Authenticode Code Signing

To eliminate Windows SmartScreen warnings for end users, obtain an Authenticode certificate and set `bundle.windows.certificateThumbprint` and `bundle.windows.timestampUrl` (e.g. `http://timestamp.digicert.com`) in `src-tauri/tauri.conf.json`, or sign the `.exe` and `.msi` files via `signtool.exe` in CI.

---

## 6. Release Checklist

1. Bump version in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`.
2. Verify web & desktop bridge tests: `npm test && npm run lint && npm run build`.
3. Verify Rust security unit tests: `cargo test --manifest-path src-tauri/Cargo.toml`.
4. Build signed Windows installers: `npm run desktop:build`.
5. Upload `.exe`, `.msi`, `.sig` files, and updated `latest.json` to your HTTPS release host.
6. Test upgrade from previous version to confirm signature verification, download progress, restart, and tray/notification/auth behavior.
