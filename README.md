# FloZ ECA — PCB Design Software

**Electronic Circuit Architect (FloZ ECA)** is a cross-platform, AI-integrated Electronic Design Automation (EDA) suite for schematic capture, footprint assignment, multi-layer PCB layout, electrical/design rule checks (ERC/DRC), circuit simulation, 3D WebGL board visualization, and Gerber/manufacturing output.

**Owner / Maintainer:** Shaber Mohamad B  
**Organization:** FLOZ Tech  
**Repository:** [https://github.com/shabermohamadb/PCB-Design-Software](https://github.com/shabermohamadb/PCB-Design-Software)

---

## Features

- **Schematic Editor** — Multi-unit symbol placement, dynamic connected wire anchoring and rubber-band routing, pin resolution, annotation, and KiCad symbol library parsing.
- **PCB Layout Editor** — Multi-layer board design, footprint synthesis and assignment, ratsnest generation, copper zone filling, differential pair routing, length tuning, and interactive routing.
- **Electrical & Design Rule Checks (ERC / DRC)** — Automated validation for connectivity, clearances, design constraints, and project health with auto-fix support.
- **3D Board Viewer** — Interactive Three.js WebGL 3D PCB visualization with silkscreen rendering and KiCad 3D model resolution/caching.
- **FloZ AI Assistant** — Built-in local circuit synthesis engine with optional OpenRouter and Ollama provider support, connection planning, and action safety validation.
- **Circuit Simulation & Calculators** — MNA solver simulation panel, live circuit lab, and engineering calculators.
- **KiCad Ecosystem Integration** — Bundled KiCad footprint (`Kicad/kicad-footprints-master`) and symbol (`Kicad/kicad-symbols-master (2)`) libraries with indexing and parsing.
- **Project Persistence & Cloud Sync** — Native `.floz` project save/load serialization with optional Supabase cloud workspace sync.
- **Cross-Platform Delivery** — Web (Vite + React 19 + TypeScript), Desktop (Electron & Tauri configurations).

---

## Tech Stack

- **Frontend:** React 19, TypeScript 5.7, Vite 6, Tailwind CSS 3, Lucide Icons
- **3D Rendering:** Three.js
- **Desktop:** Electron 43 (`electron-builder`) & Tauri 1.5
- **Data / Archive / Cloud:** JSZip, Supabase JS (optional)
- **Testing:** Vitest 3

---

## Project Structure

```text
├── assets/          # App icons and media assets
├── docs/            # Architecture, setup, desktop build, and KiCad parity docs
├── electron/        # Electron main process, preload, and IPC handlers
├── Kicad/           # Bundled KiCad footprint & symbol libraries (CC-BY-SA 4.0)
├── public/          # Static web assets, manifest, SEO metadata
├── scripts/         # Build and icon generation scripts
├── src/             # Application source code (ai, core, erc, drc, features, pcb,
│                    #   schematic, services, simulation, three3d, ui, etc.)
├── src-tauri/       # Tauri desktop shell configuration
├── supabase/        # Optional Supabase database schema and docs
└── tests/           # Unit, schematic, PCB, 3D, and integration tests (Vitest)
```

---

## Quick Start

### Prerequisites

- **Node.js** `>= 18` (v20/v22 LTS recommended)
- **npm** `>= 9`
- Modern browser with WebGL support (for 3D Board Viewer)

### Local Setup

```bash
git clone https://github.com/shabermohamadb/PCB-Design-Software.git
cd PCB-Design-Software
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

For full setup details and optional environment variables, see [`.env.example`](.env.example) and [`docs/development/LOCAL_SETUP.md`](docs/development/LOCAL_SETUP.md).

---

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Vite development server on port `5173` |
| `npm run build` | Type-check (`tsc`) and build production web bundle (`dist/`) |
| `npm run preview` | Preview the production build locally |
| `npm test` | Run the Vitest test suite |
| `npm run desktop:build:electron` | Bundle Electron main & preload scripts into `dist-electron/` |
| `npm run desktop:build` | Build both web assets and Electron bundles |
| `npm run desktop:dev` | Run the Electron desktop app locally |
| `npm run dist:win` / `dist:linux` / `dist:all` | Package desktop installers with `electron-builder` |

---

## Attribution & Licensing

- **Original Source Repository:** Migrated from [`nrnnaveen/PCP-Design-Software`](https://github.com/nrnnaveen/PCP-Design-Software) with full git commit history preserved.
- **Contributors:** Naveen M (`nrnnaveen`), Shaber Mohamad B (`FLOZ Tech`), and the FloZ EDA Engineering Team.
- **Project License:** No root `LICENSE` file was present in the original upstream repository. All original author attributions and commit histories are preserved. Contact the maintainer before redistributing under a specific license.
- **KiCad Libraries (`Kicad/`):** Bundled KiCad footprint and symbol libraries are licensed under the **Creative Commons CC-BY-SA 4.0 License** with the KiCad library exception. See:
  - [`Kicad/kicad-footprints-master/LICENSE.md`](Kicad/kicad-footprints-master/LICENSE.md)
  - [`Kicad/kicad-symbols-master (2)/LICENSE.md`](Kicad/kicad-symbols-master%20(2)/LICENSE.md)
