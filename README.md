# Beam

**Cross-device AirDrop, Multi-GB Wi-Fi File Streaming, QR Browser Drop, and Universal Clipboard** across **Windows Desktop**, **Android Phone & Tablet**, and **Web**.

---

## What You Get

- **Multi-GB Direct Wi-Fi Streaming (`Downloads/Beam`)**: Send photos, PDFs, videos, and multi-gigabyte movies straight between your PC, Phone, and Tablet over local Wi-Fi using chunked binary streams (`128 KB` buffers) so large files never crash RAM.
- **Native Android Share Sheet (`Share -> Beam`)**: Share single or multiple files (`ACTION_SEND` / `ACTION_SEND_MULTIPLE`), images, movies, PDFs, or links directly from Gallery, Chrome, WhatsApp, or Files to your paired devices.
- **Windows Tray Companion (`apps/desktop`)**:
  - Live clipboard monitor + global **`Ctrl+Alt+V`** shortcut to beam clipboard links/OTPs/text immediately.
  - **`Ctrl+Alt+B`** toggles the Beam Desktop window from anywhere.
  - Built-in LAN HTTP stream server + UDP discovery (works even completely offline on the same Wi-Fi!).
- **QR Browser Drop (`apps/web` + LAN QR)**:
  - Paired devices auto-accept transfers (AirDrop feel).
  - Guest drops via QR always show an **Accept / Decline** prompt first.
- **Hybrid Discovery + 10-Min Expiring Clipboard**: Auto-discovers on local Wi-Fi via UDP broadcast, and optionally connects through Supabase Realtime for cross-network WebRTC P2P + 10-minute self-expiring clipboard history.

---

## Running & Building

### 1. Optional Cross-Network Cloud Signaling (Supabase)
Create `.env` in `beam/`:

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

Run [supabase/schema.sql](supabase/schema.sql) once in the Supabase SQL Editor.

### 2. Web & Windows Desktop

```powershell
npm install
npm run build
```

- Start Web UI: `npm run dev:web` (`http://localhost:5180`)
- Start Windows Desktop: `npm run dev:desktop` + `npx --workspace=@beam/desktop electron .`
- Build Windows `.exe` installer: `npm run package:win`

### 3. Android Phone & Tablet (`apps/android`)

```powershell
cd apps/android
npm install --workspaces=false
npm run apk:debug
```

APK output: `apps/android/release/Beam.apk` (after build). Install the exact same APK on both your **Android Phone** and **Android Tablet**—the layout adapts automatically!
