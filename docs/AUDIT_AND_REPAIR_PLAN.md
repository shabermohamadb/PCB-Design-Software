# Audit and repair plan

The audit covers commit `ba698053` of PCB-Design-Software. The program installed, compiled and built without errors, and 382 of its 383 tests passed. The faults below were found by reading the source, running the program and calculating the same results independently.

Priorities: **P0** gives a wrong board or loses work, **P1** breaks a main workflow, **P2** is quality, speed or upkeep.

## P0: wrong boards and lost work

| Found | Cause | Repair |
| --- | --- | --- |
| Copper zones short every net inside them | The "filled" polygon was the zone outline itself, without gaps around other nets | Real fill: clearances, thermal spokes, minimum width, islands, priorities (`core/pcb/zoneEngine.ts`) |
| DRC misses most faults | Copper clearance was only checked between pads and tracks, with every pad treated as a circle. Tracks, vias, zones and pads were not checked against each other, nor were shorts | Exact distances between all copper shapes, 16 kinds of check (`features/drc/drcEngine.ts`) |
| Sample board has shorts | Checked again with exact geometry, it has 3 shorts, 4 clearance faults and 17 missing connections | New sample board, fully routed, without errors or warnings |
| Finished routes still count as missing | Only one straight track from pad to pad was recognised as a connection | Connectivity through tracks, vias, layers and zones (`core/pcb/copperConnectivity.ts`) |
| Footprints do not fit the parts | Invented from the name of the package, some of them mirrored | 234 original KiCad footprints, packed by a script |
| Symbol pins land on wrong pads | Pins were matched to pads by position in the list | Matching by number and name, checked before use |
| Gerber, drill and placement files describe another board than the screen | Separate geometry for each output, wrong pad rotation and sides | One plot source for screen, Gerber and 3D; compared with KiCad's own export |
| Work is lost when the browser storage is full | Errors while saving were swallowed by empty `catch` blocks and success was reported | Database storage with recovery; a save counts only once it is written |
| Simulation results are invented | Time curves for USB, 3.3 V, LED and I2C were formulas that ignored the drawn circuit | Circuit solver for operating point, DC sweep, AC and transient analysis |

## P1: main workflows

| Found | Repair |
| --- | --- |
| Moving a part tears off its wires or tracks | Editing operations that keep connections, with tests |
| Tracks could be drawn across other nets | Every leg is checked against the rules before it is accepted |
| Undo differed between editors and lost steps | One project session with one history |
| The 3D view drew generic blocks | Board from the same data as the Gerber files, 220 KiCad models |
| Library import ignored "replace" and "keep both"; "Refresh" was simulated with invented commit numbers | Real import; imported parts are saved with the project |
| Dialogs did not close with Escape, and shortcuts acted behind them | One shared dialog with keyboard handling |
| The desktop app could not be tested or built from the instructions | Separate desktop build, file access limited to files the user has chosen, tests of the running app |

## P2: quality, speed and upkeep

| Found | Repair |
| --- | --- |
| Rule check, export and moves take many seconds on large boards | Spatial indexes for copper and polygon edges |
| No linter, no tests of the running program | ESLint, Playwright tests in the browser and in the desktop app |
| Tests that expected the wrong results | Corrected, with the reason in the commit |
| Documents call everything verified | Moved to `docs/history` |

## Schematic wiring

| Found | Repair |
| --- | --- |
| Anything within 0.15 mm counted as connected | Exact contact (0.01 mm for rounding). Gaps in old projects are closed once when they are opened |
| Tidying overlapping wires removed the end that made a connection | Branches are found first, then wires are merged and cut there |
| Moving a part could lay a wire corner on another net | The new route is checked against every pin and wire of other nets |
| Dots and connections could disagree | Dots follow from the wires. Removing a dot from a crossing separates the nets |
| Library pins were off the 1.27 mm grid, and the default grid was 1 mm | Pins and default grid are both on 1.27 mm. Project format 2.1 |
| Snapping took a pin one grid step away | The nearest connection wins only when it is closer than the grid point |

The rules are in `src/core/schematic/wiring.ts`. `npm run check:kicad` compares the netlists with KiCad's.

## Not repaired

See "Known limits" in the [README](../README.md).
