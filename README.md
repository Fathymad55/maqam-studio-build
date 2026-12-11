# Maqam Studio

Arabic maqam studio for Windows: the maqam is the frame, the pads and the keyboard
are its degrees, and every maqam carries 67 examples with their own edits.

- `src/` the app (React + Vite). Tuning table, ajnas, examples generator, SoundFont import.
- `src-tauri/` the desktop shell (Tauri v2, system WebView2).
- `.github/workflows/build-windows.yml` builds the installer on `windows-latest` and
  attaches it to a release.

## Build

    npm ci
    npm run tauri build

The installer lands in `src-tauri/target/release/bundle/nsis/`.
