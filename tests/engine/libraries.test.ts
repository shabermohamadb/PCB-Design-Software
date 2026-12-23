/** Imported parts: names that are taken, looking parts up, and projects that carry their parts along */
import { afterEach, describe, expect, it } from 'vitest';
import { syncBoard } from '../../src/core/pcb/boardSync';
import { ProjectSession } from '../../src/core/models/projectSession';
import { ProjectSerializer } from '../../src/core/serialization';
import { createBlankProject } from '../../src/examples/demoProject';
import { ImportItem, LibraryImportAnalyzer } from '../../src/services/libraries/importAnalyzer';
import { libraryRegistry } from '../../src/services/libraries/libraryRegistry';

const SYMBOL = (name: string) => `(kicad_symbol_lib (version 20211014)
  (symbol "${name}" (property "Reference" "U") (property "Value" "${name}") (property "Footprint" "My_Parts:TINY-2")
    (symbol "${name}_0_1" (rectangle (start -5 5) (end 5 -5) (stroke (width 0.254)) (fill (type background))))
    (symbol "${name}_1_1"
      (pin input line (at -7.62 0 0) (length 2.54) (name "IN") (number "1"))
      (pin output line (at 7.62 0 180) (length 2.54) (name "OUT") (number "2")))))`;
const FOOTPRINT = (name: string, pitch = 2) => `(footprint "${name}" (layer "F.Cu")
  (pad "1" smd rect (at ${-pitch / 2} 0) (size 1 1) (layers "F.Cu" "F.Mask"))
  (pad "2" smd rect (at ${pitch / 2} 0) (size 1 1) (layers "F.Cu" "F.Mask")))`;

function file(text: string, name: string, folder?: string): File {
  const f = new File([text], name);
  if (folder) Object.defineProperty(f, 'webkitRelativePath', { value: `${folder}/${name}` });
  return f;
}
async function importFiles(files: File[], choose: (i: ImportItem) => ImportItem = (i) => i) {
  const { items } = await LibraryImportAnalyzer.analyzeFiles(files);
  return LibraryImportAnalyzer.importItems(items.map(choose));
}

afterEach(() => {
  new ProjectSession(createBlankProject('empty'));
  libraryRegistry.getAllLibraries().filter((l) => l.category !== 'System').forEach((l) => libraryRegistry.removeLibrary(l.id));
});

describe('library import', () => {
  it('names the library after the .pretty folder of a footprint', async () => {
    const result = await importFiles([file(FOOTPRINT('TINY-2'), 'TINY-2.kicad_mod', 'libs/My_Parts.pretty'), file(FOOTPRINT('LOOSE'), 'LOOSE.kicad_mod')]);
    expect(result).toMatchObject({ importedCount: 2, skippedCount: 0, libNames: ['My_Parts', 'Imported_Footprints'] });
    expect(libraryRegistry.getFootprintById('My_Parts:TINY-2')?.pads).toHaveLength(2);
    expect(libraryRegistry.searchFootprints('tiny-2').map((f) => f.id)).toEqual(['My_Parts:TINY-2']);
  });

  it('says that 3D models and other files were not imported', async () => {
    const { items } = await LibraryImportAnalyzer.analyzeFiles([file('x', 'part.step'), file('x', 'notes.txt'), file('garbage', 'broken.kicad_mod')]);
    expect(items.map((i) => [i.status, i.selected])).toEqual([['error', false], ['error', false], ['error', false]]);
    expect(await LibraryImportAnalyzer.importItems(items)).toMatchObject({ importedCount: 0 });
  });

  it('keeps, replaces or skips a part whose name is taken', async () => {
    const resistor = () => file(FOOTPRINT('R_0805_2012Metric', 9), 'R_0805_2012Metric.kicad_mod', 'Mine.pretty');
    const packed = 'Resistor_SMD:R_0805_2012Metric';
    const pitch = (id: string) => { const p = libraryRegistry.getFootprintById(id)!.pads; return p[1].x - p[0].x; };
    const original = pitch(packed);

    const { items } = await LibraryImportAnalyzer.analyzeFiles([resistor()]);
    expect(items[0]).toMatchObject({ isDuplicate: true, existingId: packed, duplicateLocation: 'Resistor_SMD' });

    expect(await importFiles([resistor()], (i) => ({ ...i, conflictAction: 'skip' }))).toMatchObject({ importedCount: 0, skippedCount: 1 });

    await importFiles([resistor()]);
    await importFiles([resistor()]);
    expect(pitch(packed)).toBe(original);
    expect(pitch('Mine:R_0805_2012Metric_imported')).toBe(9);
    expect(pitch('Mine:R_0805_2012Metric_imported_2')).toBe(9);

    await importFiles([resistor()], (i) => ({ ...i, conflictAction: 'replace' }));
    expect(pitch(packed)).toBe(9);
    expect(libraryRegistry.getAllFootprints().filter((f) => f.id === packed)).toHaveLength(1);
    libraryRegistry.removeLibrary('imported_mine');
    expect(libraryRegistry.getAllFootprints().find((f) => f.id === packed)!.pads[1].x).toBeLessThan(2);
  });
});

describe('imported parts in a project', () => {
  async function projectWithImportedPart() {
    await importFiles([file(SYMBOL('WIDGET'), 'My_Symbols.kicad_sym'), file(FOOTPRINT('TINY-2'), 'TINY-2.kicad_mod', 'My_Parts.pretty')]);
    const def = libraryRegistry.getSymbolById('My_Symbols:WIDGET')!;
    const project = createBlankProject('Portable');
    project.schematic.sheets[0].symbols.push({
      id: 's1', symbolDefId: def.id, reference: 'U1', value: 'WIDGET', footprint: 'My_Parts:TINY-2', x: 50, y: 50, rotation: 0, mirrorX: false, unit: 1, fields: {}, pins: def.pins,
    });
    return project;
  }

  it('reach the board', async () => {
    const { project } = syncBoard(await projectWithImportedPart());
    expect(project.pcb.footprints[0]).toMatchObject({ reference: 'U1', footprintDefId: 'My_Parts:TINY-2' });
    expect(project.pcb.footprints[0].pads).toHaveLength(2);
  });

  it('are saved with it and work on a device without the library', async () => {
    const text = ProjectSerializer.serialize(await projectWithImportedPart());
    libraryRegistry.getAllLibraries().filter((l) => l.category === 'Imported').forEach((l) => libraryRegistry.removeLibrary(l.id));
    expect(libraryRegistry.getAllSymbols().some((s) => s.name === 'WIDGET')).toBe(false);

    const { project, warnings } = ProjectSerializer.read(text);
    expect(warnings).toEqual([]);
    new ProjectSession(project);
    expect(libraryRegistry.getSymbolById('My_Symbols:WIDGET')?.shapes.length).toBeGreaterThan(0);
    expect(syncBoard(project).project.pcb.footprints[0].pads).toHaveLength(2);
    expect(JSON.parse(ProjectSerializer.serialize(project)).library).toEqual(JSON.parse(text).library);
  });

  it('do not end up in projects that do not use them', async () => {
    await projectWithImportedPart();
    expect(JSON.parse(ProjectSerializer.serialize(createBlankProject('Other'))).library).toBeUndefined();
  });

  it('stay usable in the open project after their library is removed', async () => {
    const project = await projectWithImportedPart();
    libraryRegistry.removeLibrary('imported_my_symbols');
    libraryRegistry.removeLibrary('imported_my_parts');
    expect(JSON.parse(ProjectSerializer.serialize(project)).library).toMatchObject({ symbols: [{ name: 'WIDGET' }], footprints: [{ name: 'TINY-2' }] });
  });
});
