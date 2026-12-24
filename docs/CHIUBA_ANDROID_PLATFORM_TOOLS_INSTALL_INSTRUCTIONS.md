# Android platform-tools installation and USB connection instructions (NOT performed; 2026-11-29)

State today: `adb` is not installed, no Java, no `ANDROID_HOME`. The phone model is not known to me; I need it to confirm the driver step. The Expo SDK 58 dev client is built by EAS (cloud) from profile `development-device`, so no Android Studio, no Java and no emulator are needed on this laptop.

## What I would install
Only Google's **SDK Platform-Tools** (contains `adb.exe`, about 7 MB zipped, about 30 MB unpacked). Nothing else.
- Source: `https://dl.google.com/android/repository/platform-tools-latest-windows.zip` (Google's official download host). I would record the zip's SHA-256 and compare it with the checksum Google publishes on the SDK Platform-Tools release-notes page, and the signature status of `adb.exe`, before using it.
- Destination: `C:\Users\DELL\chiuba-tools\android-platform-tools\` (a folder I already own and use for tools; no installer, no registry entry, no PATH change; I call `adb.exe` by its full path).

## Exact permissions this needs
| Item | Permission | Notes |
|---|---|---|
| Download | outbound HTTPS to `dl.google.com` | one file; no credentials sent |
| Write | create one new folder under `C:\Users\DELL\chiuba-tools` and extract into it | no administrator rights, no UAC prompt |
| Run | start `adb.exe` (it starts a background `adb server` on `127.0.0.1:5037`) | listens on loopback only; I stop it with `adb kill-server` when finished |
| Windows Firewall | none expected (loopback only) | if Windows asks to allow `adb.exe` on a network, answer no and tell me |
| USB driver | normally none on Windows 11 (built-in); some phone makers need their own USB driver, which would be a second, separate approval | I will not install a driver without asking |
| Phone | you turn on Developer options, USB debugging, plug the cable in and tap "Allow USB debugging" for this computer's RSA fingerprint | I cannot do these steps; set the USB mode to "File transfer" or "No data transfer" is not required |
| Repo / hosted | none | no repository change, no Chiuba-dev access |

## Connection design (agreed constraints)
1. Backend runs only through `run_integration_backend.js`, bound to `127.0.0.1:3100`, scheduler off, mock providers; mock OTP 000000 therefore never leaves the laptop.
2. `adb reverse tcp:3100 tcp:3100` makes the phone's `localhost:3100` reach the laptop's `127.0.0.1:3100` through the USB cable only. No LAN address, no tunnel, no public URL.
3. The dev build is built with `EXPO_PUBLIC_API_BASE_URL=http://localhost:3100` (read by `src/lib/apiConfig.ts`). Android blocks plain `http` by default for release builds; a dev-client build allows it (`usesCleartextTraffic` is set for development clients). I will verify this in the app configuration before asking you to build, and will not change app config without approval.
4. I verify: `adb devices` lists the phone as `device` (not `unauthorized`), `adb reverse --list` shows the one mapping, `netstat` shows the backend listening only on 127.0.0.1, and a request made from the phone's browser to `http://localhost:3100/health` returns the health response.
5. `adb reverse` mappings vanish when the cable is unplugged; I remove it explicitly at the end (`adb reverse --remove-all`, `adb kill-server`).

## Steps I would run once you approve (in order)
1. Download the zip, compute SHA-256, extract to the folder above, run `adb version`.
2. You enable USB debugging and connect; I run `adb devices` and report the device state.
3. Start the integration backend (localhost), then `adb reverse tcp:3100 tcp:3100`, then the health check from the phone.
4. Stop here. **Building or installing the app is a separate step that needs your Expo account action first** (log in to Expo/EAS, accept any prompts; I will not enter credentials for you). Nothing is built or installed until you say so.

## Proposed approval wording
"I approve installing only Google's SDK Platform-Tools into C:\Users\DELL\chiuba-tools\android-platform-tools (download from dl.google.com over HTTPS, checksum recorded, no administrator rights, no PATH change, no drivers) and using adb reverse on port 3100 with the backend bound to 127.0.0.1. No app build or install, no tunnel, no LAN exposure."
