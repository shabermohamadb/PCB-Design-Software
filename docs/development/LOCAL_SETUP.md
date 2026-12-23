# Setup

## You need

- Node.js 22 or later, with npm
- A current browser with WebGL. The program is tested in Chrome.

## Start

```bash
npm ci
npm run dev
```

Open `http://localhost:5173`. The server only answers this computer. `npm run dev -- --host` opens it to your network, and `npm run dev -- --port 3000` uses another port.

No database, account or key is needed. The optional settings are explained in [`.env.example`](../../.env.example). Every value that begins with `VITE_` ends up in the built files, where anyone can read it: never build a public website with a private key in it.

## Where projects are kept

- The program saves the open project on the device while you work (IndexedDB of the browser or of the desktop app).
- **Save** (Ctrl+S) writes a `.floz` file. Clearing the browser data deletes the copies on the device, but not your files.
- Imported libraries are kept on the device, and the imported parts of a project are also in its file.

## Tests

| Command | Tests |
| --- | --- |
| `npm run typecheck` | Types |
| `npm run lint` | Static checks |
| `npm test` | Engines, file formats and integration |
| `npm run test:e2e` | The built website in a real browser |
| `npm run test:desktop` | The desktop app |

The browser tests need a browser: run `npx playwright install chromium` once, or set `BROWSER_PATH=/usr/bin/google-chrome`. On Linux without a screen, start the desktop tests with `xvfb-run -a`.

## Data that is made by scripts

| Command | Makes |
| --- | --- |
| `npm run build:footprints` | `footprintBundle.json` from the files in `Kicad/` |
| `node scripts/build/bundle-models.mjs` | The 3D models in `public/models` |
| `npm run build:demo` | The reference design |
| `npm run build:notices` | `public/THIRD_PARTY_NOTICES.txt` |

## If something does not work

- **The 3D view stays empty:** turn on hardware acceleration in the browser.
- **Port 5173 is in use:** choose another one with `--port`.
