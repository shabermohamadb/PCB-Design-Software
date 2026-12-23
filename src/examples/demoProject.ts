/**
 * FLOZ ECA - Reference design and project templates
 */

import { ApexProject, NetGraph, PCBData } from '../core/types';
import { ZoneEngine } from '../core/pcb/zoneEngine';
import { createDemoSheet } from './demoSchematic';
import demoBoard from './demoBoard.json';

/** Rules and settings of a new two-layer project */
function projectDefaults(): Pick<ApexProject, 'designRules' | 'ercConfig' | 'drcConfig' | 'simConfig' | 'mfgConfig' | 'settings'> {
  return {
    designRules: {
      defaultNetClass: {
        name: 'Default',
        description: 'Standard Signal Traces',
        clearance: 0.2,
        trackWidth: 0.25,
        viaDiameter: 0.8,
        viaDrill: 0.4,
      },
      customNetClasses: {
        Power: {
          name: 'Power',
          description: 'High Current Power Traces',
          // 0.2 mm keeps power pins of 0.5 mm pitch packages routable
          clearance: 0.2,
          trackWidth: 0.5,
          viaDiameter: 0.9,
          viaDrill: 0.45,
        },
      },
      minClearance: 0.15,
      minTrackWidth: 0.15,
      minViaDiameter: 0.6,
      minDrillDiameter: 0.3,
      minAnnularRing: 0.15,
      boardEdgeClearance: 0.5,
      courtyardClearance: 0.25,
      silkscreenClearance: 0.15,
      maskClearance: 0.05,
    },
    ercConfig: {
      checkUnconnectedPins: true,
      checkDanglingWires: true,
      checkPinTypeConflicts: true,
      checkMissingPowerDrivers: true,
      checkDuplicateReferences: true,
      checkEmptyValues: true,
    },
    drcConfig: {
      checkClearances: true,
      checkTrackWidths: true,
      checkViaHoles: true,
      checkBoardEdge: true,
      checkCourtyardCollisions: true,
      checkUnconnectedNets: true,
      checkSilkscreenOverPads: true,
      checkKeepouts: true,
    },
    simConfig: {
      type: 'transient',
      stopTime: 0.01,
      timeStep: 1e-5,
      probes: [
        { id: 'prb_1', netName: 'VBUS', type: 'voltage', color: '#ef4444' },
        { id: 'prb_2', netName: '+3.3V', type: 'voltage', color: '#3b82f6' },
        { id: 'prb_3', netName: 'LED_STATUS', type: 'voltage', color: '#10b981' },
      ],
    },
    mfgConfig: {
      gerberFormat: '4.6',
      excellonUnits: 'mm',
      includeSilkscreen: true,
      includeMask: true,
      includePaste: true,
      includeEdgeCuts: true,
      includeFabDrawings: true,
      generatePickAndPlace: true,
      generateBOM: true,
      generateDrillMap: true,
      companyName: '',
      designer: '',
      revision: '1.0',
    },
    settings: {
      gridSpacingSchematic: 1,
      gridSpacingPCB: 0.5,
      snapToGrid: true,
      snapToObjects: true,
      theme: 'dark',
      highContrast: false,
      autoSaveIntervalSec: 30,
    },
  };
}

let demo: ApexProject | null = null;

/** The built-in reference design: a USB-C powered sensor node with a routed two-layer board */
export function createDemoProject(): ApexProject {
  if (!demo) {
    const defaults = projectDefaults();
    const netGraph = demoBoard.netGraph as NetGraph;
    demo = {
      metadata: {
        id: 'proj_floz_ref_design_demo',
        name: 'FloZ MCU Reference Board',
        version: '1.0.0',
        author: 'FLOZ',
        description: 'Reference design: USB-C power, 3.3 V regulator, STM32F401, I2C temperature and humidity sensor, status LED.',
        createdAt: '',
        updatedAt: '',
        units: 'mm',
      },
      schematic: { activeSheetId: 'sheet_main', sheets: [createDemoSheet()] },
      pcb: ZoneEngine.refillAllZones(demoBoard.pcb as PCBData, defaults.designRules, netGraph),
      netGraph,
      ...defaults,
    };
  }
  const now = new Date().toISOString();
  const project: ApexProject = JSON.parse(JSON.stringify(demo));
  return { ...project, metadata: { ...project.metadata, createdAt: now, updatedAt: now } };
}

export function createBlankProject(name = 'Untitled Board'): ApexProject {
  const now = new Date().toISOString();
  return {
    metadata: {
      id: `proj_floz_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name,
      version: '1.0.0',
      author: '',
      description: '',
      createdAt: now,
      updatedAt: now,
      units: 'mm',
    },
    schematic: {
      activeSheetId: 'sheet_main',
      sheets: [
        {
          id: 'sheet_main',
          title: 'Main Schematic',
          sheetNumber: 1,
          symbols: [],
          wires: [],
          junctions: [],
          labels: [],
          powerSymbols: [],
          noConnects: [],
          busEntries: [],
          buses: [],
          texts: [],
          hierarchicalSheets: [],
        },
      ],
    },
    pcb: {
      boardOutline: [
        { x: 0, y: 0 },
        { x: 80, y: 0 },
        { x: 80, y: 50 },
        { x: 0, y: 50 },
      ],
      stackup: [
        { id: 'l_fcu', name: 'F.Cu', type: 'copper', thicknessMm: 0.035, color: '#e05638' },
        { id: 'l_core', name: 'FR4 Core', type: 'core', thicknessMm: 1.5, dielectricConstant: 4.5 },
        { id: 'l_bcu', name: 'B.Cu', type: 'copper', thicknessMm: 0.035, color: '#3b82f6' },
      ],
      footprints: [],
      tracks: [],
      vias: [],
      zones: [],
      keepouts: [],
      graphics: [],
      texts: [],
      dimensions: [],
    },
    netGraph: { nets: {} },
    ...projectDefaults(),
  };
}

export function createEmptyProject(): ApexProject {
  return createBlankProject('New Circuit Project');
}
