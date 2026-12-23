# Desktop app

The desktop app is the same program in an Electron window, with real files, a native menu and a question before closing with unsaved work.

| Command | Result |
| --- | --- |
| `npm run desktop:dev` | Builds and starts the app |
| `npm run dist:linux` | `release/FLOZ ECA-<version>.AppImage` |
| `npm run dist:win` | Windows ZIP and portable program |

`npm run test:desktop` tests the build in this folder. To test a packaged app:

```bash
APP_PATH="$PWD/release/linux-unpacked/floz-eca" npx playwright test --project desktop
```

## What was tested

Only the Linux x64 package has been built and run. The Windows settings are complete, but the Windows program has never been started, so test it on Windows before giving it to anyone. It is not signed, so Windows will warn about it.

An AppImage needs FUSE. Without it, start it with `--appimage-extract-and-run`.

## Security

- The page has no access to Node.js. It talks to the system through a few functions in `electron/preload`.
- It can only write to files that the user has picked in a dialog or opened.
- A content security policy only allows scripts that belong to the app.

## Tauri

`src-tauri` is an unfinished second shell. It has no file access, was never built in this project and is not supported.
