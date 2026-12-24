# FLOZ ECA

FLOZ ECA (Electronic Circuit Architect) is a program for designing circuit boards: draw the schematic, lay out the board, check it, look at it in 3D and export the files for manufacturing. It runs in the browser and as a desktop app.

**Owner / Maintainer:** Shaber Mohamad B, FLOZ Tech

## What it does

- **Schematic:** parts with several units, wires, buses, labels, power symbols, several and nested sheets. Wires snap to pins, wires and the grid, and stay attached when parts move, turn or are mirrored. The netlist is calculated from exact contact, not from closeness.
- **Board:** up to eight copper layers, interactive routing with 45°, 90° and free angles, differential pairs, vias, copper zones with thermal spokes, and an automatic router.
- **Checks:** electrical rules (ERC) and design rules (DRC): shorts, clearances, track widths, vias, holes, board edge, missing connections, courtyards, keepouts and silkscreen. All distances are calculated on the exact copper shapes.
- **3D view:** the real copper, mask and holes, with 220 KiCad models.
- **Simulation:** operating point, DC sweep, AC and transient analysis of the drawn circuit.
- **Export:** Gerber X2, Excellon drill files, parts list, pick and place, KiCad schematic and board.
- **Libraries:** 234 KiCad footprints are included. KiCad symbols and footprints can be imported.
- **Projects:** saved on the device while you work, and in `.floz` files.

The assistant panel comes from the earlier version. It works with built-in rules, or with OpenRouter or Ollama if you set them up.

## Start

```bash
npm ci
npm run dev
```

Open `http://localhost:5173`. Node.js 22 or later is needed. More in [Setup](docs/development/LOCAL_SETUP.md).

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build`, `npm run preview` | Website in `dist/`, and a look at it |
| `npm run desktop:dev` | Desktop app |
| `npm run dist:linux`, `npm run dist:win` | Packaged desktop app in `release/` |
| `npm run typecheck`, `npm run lint` | Static checks |
| `npm test` | Engine and integration tests |
| `npm run test:e2e`, `npm run test:desktop` | Tests of the running program |
| `npm run check:kicad` | Compares netlists with KiCad 7 (needs `kicad-cli`) |

## Known limits

- Only the Linux desktop package has been run. The Windows package is set up, but has never been started. See [Desktop app](docs/development/DESKTOP_BUILD.md).
- A clean ERC and DRC does not prove that a circuit works. Look at the Gerber files with your manufacturer's viewer before you order.
- The simulator has models for passive parts, diodes, LEDs, transistors, op-amps and regulators. Microcontrollers, timers and other complex parts are not simulated and are named in the results.
- The automatic router works for boards of moderate size. It says which connections are still open.
- Accounts and cloud storage need your own Supabase project and were not tested against a real one.
- `src-tauri` is unfinished and not supported.

## Wiring a schematic

| To do this | Do this |
| --- | --- |
| Draw a wire | Click a free pin or wire end, or press W. Click for each corner. Click a pin or wire to finish, double-click to finish in free space |
| Join two crossing wires | Press J and click the crossing. Without a dot, crossing wires are not connected |
| Move, turn or mirror a part | Drag it. R turns it, X or M mirrors it left to right, and Y mirrors it top to bottom, also during the drag |
| Move the end of a wire | Select the wire and drag its end |
| Stop drawing | Escape |

Diamonds mark pins that are not connected and squares mark loose wire ends. A wire end on a wire, and a pin on a wire, always connect and get a dot.

## Structure

```text
electron/     Desktop app: window, menu, file access
Kicad/        KiCad libraries, source of the packed footprints
public/       Static files, 3D models, licences
scripts/      Build scripts
src/core/     Data model, geometry, connectivity, board and simulation engines
src/features/ Editors, checks, 3D view, exports, libraries
src/services/ Storage, KiCad files, libraries, accounts
src/ui/       Main window, dialogs, properties
tests/        Unit, integration, browser and desktop tests
```

The [audit and repair plan](docs/AUDIT_AND_REPAIR_PLAN.md) lists what was wrong in the earlier version.

## Attribution & Licensing

- **Original Source Repository:** Migrated from [`nrnnaveen/PCP-Design-Software`](https://github.com/nrnnaveen/PCP-Design-Software) with full git commit history preserved.
- **Contributors:** Naveen M (`nrnnaveen`), Shaber Mohamad B (`FLOZ Tech`), and the FLOZ ECA Engineering Team.
- **Project License:** No root `LICENSE` file was present in the original upstream repository. All original author attributions and commit histories are preserved. Contact the maintainer before redistributing under a specific license.
- **Third-party parts:** the licences of all included libraries, fonts and models are in [`public/THIRD_PARTY_NOTICES.txt`](public/THIRD_PARTY_NOTICES.txt), and in the program under Settings.
- **KiCad Libraries (`Kicad/`):** Bundled KiCad footprint and symbol libraries are licensed under the **Creative Commons CC-BY-SA 4.0 License** with the KiCad library exception. See:
  - [`Kicad/kicad-footprints-master/LICENSE.md`](Kicad/kicad-footprints-master/LICENSE.md)
  - [`Kicad/kicad-symbols-master (2)/LICENSE.md`](Kicad/kicad-symbols-master%20(2)/LICENSE.md)
