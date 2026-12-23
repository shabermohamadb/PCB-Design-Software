/**
 * FLOZ ECA - Board shapes to start a project from
 * Each one gives a new project the outline, mounting holes and connectors of a common form factor.
 */

import { ApexProject, Point2D, PCBFootprintInstance } from '../../core/types';
import { createBlankProject } from '../../examples/demoProject';
import { syncBoard } from '../../core/pcb/boardSync';
import { footprintLibrary } from '../libraries/footprintLibrary';
import { CONNECTOR_SYMBOLS } from '../libraries/connectorSymbols';
import { kicadEcosystemManager } from './kicadEcosystemManager';

export interface KiCadProjectTemplate {
  id: string;
  name: string;
  category: 'Arduino' | 'Raspberry Pi' | 'STMicroelectronics' | 'Espressif' | 'BeagleBoard' | 'Industrial' | 'Generic';
  description: string;
  boardWidth: number; // in mm
  boardHeight: number; // in mm
  layers: number;
  mountingHoles: Point2D[];
  boardOutline: Point2D[];
  /** Diameter of the mounting holes in mm */
  holeDiameter: number;
  /** Pin headers; x and y are the position of pin 1 */
  headers: Array<{ value: string; rows: 1 | 2; columns: number; x: number; y: number; rotation: number }>;
  notes: string;
}

const rectangle = (width: number, height: number): Point2D[] => [
  { x: 0, y: 0 },
  { x: width, y: 0 },
  { x: width, y: height },
  { x: 0, y: height },
];

/** Board shapes, in mm from the top left corner with Y down */
export const BOARD_TEMPLATES: Record<string, KiCadProjectTemplate> = {
  arduino_uno_shield: {
    id: 'arduino_uno_shield',
    name: 'Arduino Uno Shield',
    category: 'Arduino',
    description: 'Shield for the Arduino Uno R3 with its four headers and mounting holes.',
    boardWidth: 68.58,
    boardHeight: 53.34,
    layers: 2,
    holeDiameter: 3.2,
    mountingHoles: [{ x: 13.97, y: 50.8 }, { x: 15.24, y: 2.54 }, { x: 66.04, y: 45.72 }, { x: 66.04, y: 17.78 }],
    boardOutline: rectangle(68.58, 53.34),
    headers: [
      { value: 'POWER', rows: 1, columns: 8, x: 27.94, y: 50.8, rotation: 270 },
      { value: 'ANALOG', rows: 1, columns: 6, x: 50.8, y: 50.8, rotation: 270 },
      { value: 'DIGITAL_8_13', rows: 1, columns: 10, x: 41.656, y: 2.54, rotation: 90 },
      { value: 'DIGITAL_0_7', rows: 1, columns: 8, x: 63.5, y: 2.54, rotation: 90 },
    ],
    notes: 'Pin 1 of the two digital headers is on the right: D8 and D0.',
  },
  raspberry_pi_hat: {
    id: 'raspberry_pi_hat',
    name: 'Raspberry Pi HAT',
    category: 'Raspberry Pi',
    description: 'Add-on board for the Raspberry Pi with the 40-pin GPIO header and M2.5 mounting holes.',
    boardWidth: 65,
    boardHeight: 56.5,
    layers: 2,
    holeDiameter: 2.7,
    mountingHoles: [{ x: 3.5, y: 3.5 }, { x: 61.5, y: 3.5 }, { x: 3.5, y: 52.5 }, { x: 61.5, y: 52.5 }],
    boardOutline: rectangle(65, 56.5),
    headers: [
      { value: 'GPIO', rows: 2, columns: 20, x: 8.37, y: 4.77, rotation: 270 },
    ],
    notes: 'A HAT also needs an ID EEPROM and a GPIO socket on the underside; see the HAT specification.',
  },
  raspberry_pi_pico: {
    id: 'raspberry_pi_pico',
    name: 'Raspberry Pi Pico',
    category: 'Raspberry Pi',
    description: 'Board in the shape of a Raspberry Pi Pico with its two 20-pin headers.',
    boardWidth: 51,
    boardHeight: 21,
    layers: 2,
    holeDiameter: 2.2,
    mountingHoles: [{ x: 2, y: 4.8 }, { x: 49, y: 4.8 }, { x: 2, y: 16.2 }, { x: 49, y: 16.2 }],
    boardOutline: rectangle(51, 21),
    headers: [
      { value: 'PINS_1_20', rows: 1, columns: 20, x: 1.37, y: 19.39, rotation: 270 },
      { value: 'PINS_21_40', rows: 1, columns: 20, x: 49.63, y: 1.61, rotation: 90 },
    ],
    notes: 'The USB connector is on the left edge.',
  },
  stm32_nucleo_64: {
    id: 'stm32_nucleo_64',
    name: 'STM32 Nucleo-64 Shield',
    category: 'STMicroelectronics',
    description: 'Outline for a board on top of an STM32 Nucleo-64. Add the headers your board uses.',
    boardWidth: 70,
    boardHeight: 64,
    layers: 2,
    holeDiameter: 3.2,
    mountingHoles: [{ x: 5, y: 5 }, { x: 65, y: 5 }, { x: 5, y: 59 }, { x: 65, y: 59 }],
    boardOutline: rectangle(70, 64),
    headers: [],
    notes: 'Mounting holes are in the corners; the Nucleo-64 itself has none.',
  },
  esp32_devkitc: {
    id: 'esp32_devkitc',
    name: 'ESP32 Carrier',
    category: 'Espressif',
    description: 'Small carrier outline with room for an ESP32-WROOM module.',
    boardWidth: 55,
    boardHeight: 28,
    layers: 2,
    holeDiameter: 3.2,
    mountingHoles: [{ x: 3.5, y: 3.5 }, { x: 51.5, y: 3.5 }, { x: 3.5, y: 24.5 }, { x: 51.5, y: 24.5 }],
    boardOutline: rectangle(55, 28),
    headers: [],
    notes: 'Keep copper away from the antenna end of the module.',
  },
  eurocard_3u: {
    id: 'eurocard_3u',
    name: 'Eurocard 3U',
    category: 'Industrial',
    description: 'Eurocard of 100 x 160 mm for a 3U rack.',
    boardWidth: 160,
    boardHeight: 100,
    layers: 2,
    holeDiameter: 2.7,
    mountingHoles: [{ x: 5, y: 5 }, { x: 155, y: 5 }, { x: 5, y: 95 }, { x: 155, y: 95 }],
    boardOutline: rectangle(160, 100),
    headers: [],
    notes: 'Outline of IEC 60297-3. Leave the board edges that slide in the guides free of copper.',
  },
  iot_sensor_50x50: {
    id: 'iot_sensor_50x50',
    name: 'Sensor Node 50x50 mm',
    category: 'Generic',
    description: 'Square board of 50 x 50 mm with M3 holes in the corners.',
    boardWidth: 50,
    boardHeight: 50,
    layers: 2,
    holeDiameter: 3.2,
    mountingHoles: [{ x: 4, y: 4 }, { x: 46, y: 4 }, { x: 4, y: 46 }, { x: 46, y: 46 }],
    boardOutline: rectangle(50, 50),
    headers: [],
    notes: 'Generic compact enclosure format.',
  },
  beaglebone_black_cape: {
    id: 'beaglebone_black_cape',
    name: 'BeagleBone Black Cape',
    category: 'BeagleBoard',
    description: 'Outline and mounting holes of a BeagleBone Black cape. Add the P8 and P9 headers your cape uses.',
    boardWidth: 86.36,
    boardHeight: 54.61,
    layers: 2,
    holeDiameter: 3.2,
    mountingHoles: [{ x: 14.605, y: 3.175 }, { x: 14.605, y: 51.435 }, { x: 80.645, y: 6.35 }, { x: 80.645, y: 48.26 }],
    boardOutline: rectangle(86.36, 54.61),
    headers: [],
    notes: 'P8 and P9 are 2x23 headers.',
  },
};

export class KiCadTemplateRegistry {
  private static instance: KiCadTemplateRegistry | null = null;
  private templates: Map<string, KiCadProjectTemplate> = new Map();

  constructor() {
    for (const [id, t] of Object.entries(BOARD_TEMPLATES)) {
      this.templates.set(id, { ...t });
    }
  }

  public static getInstance(): KiCadTemplateRegistry {
    if (!KiCadTemplateRegistry.instance) {
      KiCadTemplateRegistry.instance = new KiCadTemplateRegistry();
    }
    return KiCadTemplateRegistry.instance;
  }

  public getAllTemplates(): KiCadProjectTemplate[] {
    return Array.from(this.templates.values());
  }

  public getTemplate(id: string): KiCadProjectTemplate | undefined {
    if (!id) return undefined;
    const cleanId = id.toLowerCase().trim();
    return (
      this.templates.get(cleanId) ||
      this.templates.get(cleanId.replace(/-/g, '_')) ||
      this.templates.get(cleanId.replace(/_/g, '-'))
    );
  }

  /** Creates a new project from a template, which itself stays unchanged */
  public instantiateProjectFromTemplate(templateOrId: string | KiCadProjectTemplate, projectName: string, author = ''): ApexProject {
    const template = typeof templateOrId === 'string' ? this.getTemplate(templateOrId) : templateOrId;
    if (!template) throw new Error(`There is no board shape named "${templateOrId}".`);

    const project = createBlankProject(projectName.trim() || template.name);
    project.metadata.author = author;
    project.metadata.description = template.description;
    project.pcb.boardOutline = template.boardOutline.map((p) => ({ ...p }));

    const holeName = Object.entries({ 2.2: 'M2', 2.7: 'M2.5', 3.2: 'M3', 4.3: 'M4' }).find(([d]) => Number(d) === template.holeDiameter)?.[1];
    const holeId = `MountingHole:MountingHole_${template.holeDiameter}mm_${holeName}`;
    const hole = footprintLibrary.getFootprint(holeId);
    if (!hole) throw new Error(`Footprint '${holeId}' is missing from the library.`);
    project.pcb.footprints = template.mountingHoles.map((at, i) => ({
      ...(JSON.parse(JSON.stringify({ pads: hole.pads, shapes: hole.shapes, courtyard: hole.courtyard })) as Pick<PCBFootprintInstance, 'pads' | 'shapes' | 'courtyard'>),
      id: `fp_hole_${i + 1}`,
      footprintDefId: hole.id,
      reference: `H${i + 1}`,
      value: hole.name,
      layer: 'F.Cu',
      ...at,
      rotation: 0,
      locked: true,
      boardOnly: true,
    }));

    // Headers are parts of the circuit, so they go into the schematic and reach the board from there
    const sheet = project.schematic.sheets[0];
    let x = 40;
    template.headers.forEach((h, i) => {
      const def = CONNECTOR_SYMBOLS.find((s) => s.id === `conn_header_${h.rows}x${h.columns}`);
      if (!def) throw new Error(`There is no symbol for a ${h.rows}x${h.columns} header.`);
      sheet.symbols.push({
        id: `sym_header_${i + 1}`,
        symbolDefId: def.id,
        reference: `J${i + 1}`,
        value: h.value,
        footprint: def.defaultFootprint,
        x,
        y: 30 + Math.ceil(h.columns / 2) * 4,
        rotation: 0,
        mirrorX: false,
        unit: 1,
        fields: { Description: def.description },
        pins: JSON.parse(JSON.stringify(def.pins)),
      });
      x += 50;
    });
    const synced = syncBoard(project).project;
    synced.pcb.footprints = synced.pcb.footprints.map((fp) => {
      const header = template.headers[Number(/^J(\d+)$/.exec(fp.reference)?.[1]) - 1];
      return header ? { ...fp, x: header.x, y: header.y, rotation: header.rotation, locked: true } : fp;
    });

    kicadEcosystemManager.tagProjectWithLibraryVersions(synced);
    return synced;
  }
}

export const kicadTemplateRegistry = KiCadTemplateRegistry.getInstance();
