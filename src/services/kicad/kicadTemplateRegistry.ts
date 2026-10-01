/**
 * FloZ EDA — Official KiCad Project & Worksheet Template Registry
 * Conforms to Requirement 8:
 * - Catalogs official KiCad hardware templates (Arduino, Raspberry Pi, STM32, ESP32, etc.)
 * - Allows creating independent projects cloned from official templates:
 *     Create Project -> Official Templates -> Select Template -> Create Independent Project
 * - Strictly preserves original templates as immutable read-only assets.
 */

import { ApexProject, Point2D, PCBFootprintInstance } from '../../core/types';
import { createBlankProject } from '../../examples/demoProject';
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
  predefinedFootprints: PCBFootprintInstance[];
  defaultNets: string[];
  notes: string;
}

export const OFFICIAL_KICAD_TEMPLATES: Record<string, KiCadProjectTemplate> = {
  arduino_uno_shield: {
    id: 'arduino_uno_shield',
    name: 'Arduino Uno Shield',
    category: 'Arduino',
    description: 'Official Arduino Uno R3 Shield Form Factor with standard 28-pin header positions and 4x M3 mounting holes.',
    boardWidth: 68.6,
    boardHeight: 53.3,
    layers: 2,
    mountingHoles: [
      { x: 14.0, y: 2.5 },
      { x: 15.2, y: 50.8 },
      { x: 66.0, y: 7.6 },
      { x: 66.0, y: 35.6 },
    ],
    boardOutline: [
      { x: 0, y: 0 },
      { x: 68.6, y: 0 },
      { x: 68.6, y: 53.3 },
      { x: 0, y: 53.3 },
    ],
    predefinedFootprints: [
      {
        id: 'fp_hdr_pwr',
        footprintDefId: 'Connector_PinHeader_2.54mm:PinHeader_1x08_P2.54mm_Vertical',
        reference: 'J1',
        value: 'POWER',
        layer: 'F.Cu',
        x: 27.9,
        y: 2.54,
        rotation: 0,
        pads: Array.from({ length: 8 }, (_, i) => ({
          id: `pwr_p${i + 1}`,
          number: String(i + 1),
          name: `P${i + 1}`,
          type: 'through_hole',
          shape: 'circle',
          x: (i - 3.5) * 2.54,
          y: 0,
          width: 1.7,
          height: 1.7,
          drillDiameter: 1.0,
          layers: ['F.Cu', 'B.Cu'],
        })),
        shapes: [],
        courtyard: { minX: -11, minY: -1.5, maxX: 11, maxY: 1.5 },
      },
      {
        id: 'fp_hdr_analog',
        footprintDefId: 'Connector_PinHeader_2.54mm:PinHeader_1x06_P2.54mm_Vertical',
        reference: 'J2',
        value: 'ANALOG',
        layer: 'F.Cu',
        x: 50.8,
        y: 2.54,
        rotation: 0,
        pads: Array.from({ length: 6 }, (_, i) => ({
          id: `ana_p${i + 1}`,
          number: String(i + 1),
          name: `A${i}`,
          type: 'through_hole',
          shape: 'circle',
          x: (i - 2.5) * 2.54,
          y: 0,
          width: 1.7,
          height: 1.7,
          drillDiameter: 1.0,
          layers: ['F.Cu', 'B.Cu'],
        })),
        shapes: [],
        courtyard: { minX: -8, minY: -1.5, maxX: 8, maxY: 1.5 },
      },
    ],
    defaultNets: ['+5V', '+3V3', 'GND', 'VIN', 'RESET'],
    notes: 'IPC-7351 Class 2 compliant Arduino Uno R3 template.',
  },

  raspberry_pi_hat: {
    id: 'raspberry_pi_hat',
    name: 'Raspberry Pi HAT',
    category: 'Raspberry Pi',
    description: 'Official Raspberry Pi Foundation HAT Specification with 40-pin GPIO header and 4x M2.5 mounting holes.',
    boardWidth: 65.0,
    boardHeight: 56.0,
    layers: 2,
    mountingHoles: [
      { x: 3.5, y: 3.5 },
      { x: 61.5, y: 3.5 },
      { x: 3.5, y: 52.5 },
      { x: 61.5, y: 52.5 },
    ],
    boardOutline: [
      { x: 0, y: 0 },
      { x: 65.0, y: 0 },
      { x: 65.0, y: 56.0 },
      { x: 0, y: 56.0 },
    ],
    predefinedFootprints: [
      {
        id: 'fp_rpi_gpio',
        footprintDefId: 'Connector_PinHeader_2.54mm:PinHeader_2x20_P2.54mm_Vertical',
        reference: 'J1',
        value: 'GPIO_40PIN',
        layer: 'F.Cu',
        x: 32.5,
        y: 7.0,
        rotation: 0,
        pads: Array.from({ length: 40 }, (_, i) => ({
          id: `gpio_p${i + 1}`,
          number: String(i + 1),
          name: `Pin${i + 1}`,
          type: 'through_hole',
          shape: 'circle',
          x: ((i % 20) - 9.5) * 2.54,
          y: Math.floor(i / 20) === 0 ? -1.27 : 1.27,
          width: 1.7,
          height: 1.7,
          drillDiameter: 1.0,
          layers: ['F.Cu', 'B.Cu'],
        })),
        shapes: [],
        courtyard: { minX: -26, minY: -2.8, maxX: 26, maxY: 2.8 },
      },
    ],
    defaultNets: ['+3V3', '+5V', 'GND', 'SDA', 'SCL', 'TXD', 'RXD'],
    notes: 'Adheres to official Raspberry Pi HAT Mechanical Specification v1.1.',
  },

  raspberry_pi_pico: {
    id: 'raspberry_pi_pico',
    name: 'Raspberry Pi Pico Carrier',
    category: 'Raspberry Pi',
    description: 'Official Raspberry Pi Pico RP2040 Microcontroller carrier module with dual 20-pin headers.',
    boardWidth: 51.0,
    boardHeight: 21.0,
    layers: 2,
    mountingHoles: [
      { x: 2.0, y: 2.0 },
      { x: 49.0, y: 2.0 },
      { x: 2.0, y: 19.0 },
      { x: 49.0, y: 19.0 },
    ],
    boardOutline: [
      { x: 0, y: 0 },
      { x: 51.0, y: 0 },
      { x: 51.0, y: 21.0 },
      { x: 0, y: 21.0 },
    ],
    predefinedFootprints: [],
    defaultNets: ['3V3', 'VSYS', 'VBUS', 'GND', 'RUN'],
    notes: 'Official Raspberry Pi Pico carrier outline.',
  },

  stm32_nucleo_64: {
    id: 'stm32_nucleo_64',
    name: 'STM32 Nucleo-64 Shield',
    category: 'STMicroelectronics',
    description: 'STMicroelectronics STM32 Nucleo-64 expansion shield with Morpho and Arduino-compatible headers.',
    boardWidth: 70.0,
    boardHeight: 64.0,
    layers: 2,
    mountingHoles: [
      { x: 5.0, y: 5.0 },
      { x: 65.0, y: 5.0 },
      { x: 5.0, y: 59.0 },
      { x: 65.0, y: 59.0 },
    ],
    boardOutline: [
      { x: 0, y: 0 },
      { x: 70.0, y: 0 },
      { x: 70.0, y: 64.0 },
      { x: 0, y: 64.0 },
    ],
    predefinedFootprints: [],
    defaultNets: ['+3V3', '+5V', 'GND', 'NRST'],
    notes: 'ST Nucleo-64 form factor extension.',
  },

  esp32_devkitc: {
    id: 'esp32_devkitc',
    name: 'ESP32 DevKitC Carrier',
    category: 'Espressif',
    description: 'Official ESP32-WROOM-32 38-Pin DevKitC Carrier Board form factor template.',
    boardWidth: 55.0,
    boardHeight: 28.0,
    layers: 2,
    mountingHoles: [
      { x: 3.0, y: 3.0 },
      { x: 52.0, y: 3.0 },
      { x: 3.0, y: 25.0 },
      { x: 52.0, y: 25.0 },
    ],
    boardOutline: [
      { x: 0, y: 0 },
      { x: 55.0, y: 0 },
      { x: 55.0, y: 28.0 },
      { x: 0, y: 28.0 },
    ],
    predefinedFootprints: [],
    defaultNets: ['3V3', '5V', 'GND', 'EN'],
    notes: 'ESP32-DevKitC v4 compatible.',
  },

  eurocard_3u: {
    id: 'eurocard_3u',
    name: 'Eurocard 3U Standard',
    category: 'Industrial',
    description: 'Standard 3U Eurocard 100x160mm Industrial Rack Card Template with DIN 41612 connector outline.',
    boardWidth: 100.0,
    boardHeight: 160.0,
    layers: 2,
    mountingHoles: [
      { x: 5.0, y: 5.0 },
      { x: 95.0, y: 5.0 },
      { x: 5.0, y: 155.0 },
      { x: 95.0, y: 155.0 },
    ],
    boardOutline: [
      { x: 0, y: 0 },
      { x: 100.0, y: 0 },
      { x: 100.0, y: 160.0 },
      { x: 0, y: 160.0 },
    ],
    predefinedFootprints: [],
    defaultNets: ['GND', '+12V', '-12V', '+5V'],
    notes: 'IEC 60297-3 / IEEE 1101.1 Eurocard 3U standard.',
  },

  iot_sensor_50x50: {
    id: 'iot_sensor_50x50',
    name: 'IoT Sensor Node 50x50mm',
    category: 'Generic',
    description: 'Compact 50x50mm 2-layer IoT sensor node outline with 4x M3 corner mounting holes.',
    boardWidth: 50.0,
    boardHeight: 50.0,
    layers: 2,
    mountingHoles: [
      { x: 4.0, y: 4.0 },
      { x: 46.0, y: 4.0 },
      { x: 4.0, y: 46.0 },
      { x: 46.0, y: 46.0 },
    ],
    boardOutline: [
      { x: 0, y: 0 },
      { x: 50.0, y: 0 },
      { x: 50.0, y: 50.0 },
      { x: 0, y: 50.0 },
    ],
    predefinedFootprints: [],
    defaultNets: ['VCC', 'GND'],
    notes: 'Generic compact enclosure format.',
  },

  beaglebone_black_cape: {
    id: 'beaglebone_black_cape',
    name: 'BeagleBone Black Cape',
    category: 'BeagleBoard',
    description: 'Official BeagleBone Black Expansion Cape Standard Form Factor with 2x46-pin headers.',
    boardWidth: 86.4,
    boardHeight: 54.6,
    layers: 2,
    mountingHoles: [
      { x: 14.6, y: 3.2 },
      { x: 14.6, y: 51.4 },
      { x: 80.6, y: 3.2 },
      { x: 80.6, y: 51.4 },
    ],
    boardOutline: [
      { x: 0, y: 0 },
      { x: 86.4, y: 0 },
      { x: 86.4, y: 54.6 },
      { x: 0, y: 54.6 },
    ],
    predefinedFootprints: [],
    defaultNets: ['SYS_5V', 'VDD_3V3B', 'DGND'],
    notes: 'BeagleBone Black Cape Specification Rev C.',
  },
};

export class KiCadTemplateRegistry {
  private static instance: KiCadTemplateRegistry | null = null;
  private templates: Map<string, KiCadProjectTemplate> = new Map();

  constructor() {
    for (const [id, t] of Object.entries(OFFICIAL_KICAD_TEMPLATES)) {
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

  /**
   * Conforms to Requirement 8:
   * Select Template -> Create Independent Project
   * Deep-clones the template geometry into a brand-new ApexProject.
   * Never modifies the original template.
   */
  public instantiateProjectFromTemplate(
    templateOrId: string | KiCadProjectTemplate,
    projectName: string,
    author: string = 'FloZ Engineer'
  ): ApexProject {
    const template = typeof templateOrId === 'string' ? this.getTemplate(templateOrId) : templateOrId;
    if (!template) {
      throw new Error(`Official KiCad template not found: "${templateOrId}"`);
    }

    // 1. Create a clean blank project foundation
    const newProject = createBlankProject(projectName.trim() || template.name);
    newProject.metadata.author = author;
    newProject.metadata.description = `${template.name} — ${template.description}`;

    // 2. Clone board outline
    newProject.pcb.boardOutline = template.boardOutline.map((p) => ({ x: p.x, y: p.y }));

    // 3. Clone predefined connector footprints and mounting holes
    const instantiatedFootprints: PCBFootprintInstance[] = template.predefinedFootprints.map((fp) => ({
      ...fp,
      pads: fp.pads.map((p) => ({ ...p, layers: [...p.layers] })),
      shapes: [...fp.shapes],
      courtyard: { ...fp.courtyard },
    }));

    template.mountingHoles.forEach((hole, idx) => {
      instantiatedFootprints.push({
        id: `fp_hole_${idx + 1}`,
        footprintDefId: 'MountingHole:MountingHole_3.2mm_M3',
        reference: `H${idx + 1}`,
        value: 'MountingHole_M3',
        layer: 'F.Cu',
        x: hole.x,
        y: hole.y,
        rotation: 0,
        pads: [
          {
            id: `pad_hole_${idx + 1}`,
            number: '1',
            name: '1',
            type: 'npth',
            shape: 'circle',
            x: 0,
            y: 0,
            width: 3.2,
            height: 3.2,
            drillDiameter: 3.2,
            layers: ['Edge.Cuts'],
          },
        ],
        shapes: [],
        courtyard: { minX: -2, minY: -2, maxX: 2, maxY: 2 },
      });
    });

    newProject.pcb.footprints = instantiatedFootprints;

    // 4. Set board thickness
    newProject.pcb.boardThickness = 1.6;

    // 5. Add default nets
    template.defaultNets.forEach((netName) => {
      const netId = `net_${netName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      if (!newProject.netGraph.nets[netId]) {
        newProject.netGraph.nets[netId] = {
          id: netId,
          name: netName,
          isPower: netName.includes('V') || netName.includes('GND'),
          pins: [],
          pads: [],
          netClass: netName.includes('V') || netName.includes('GND') ? 'Power' : 'Default',
        };
      }
    });

    // 6. Conforms to Requirement 10: Tag project with official KiCad library versions
    kicadEcosystemManager.tagProjectWithLibraryVersions(newProject);

    return newProject;
  }
}

export const kicadTemplateRegistry = KiCadTemplateRegistry.getInstance();
