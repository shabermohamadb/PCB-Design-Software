/**
 * FLOZ ECA - Default content of a project
 */

import { ApexProject, SchematicSheet } from '../types';

/** Version of the project format. 2.1: wires connect only where they touch exactly. */
export const PROJECT_FORMAT = '2.1';

export function emptySheet(id: string, title: string, sheetNumber: number): SchematicSheet {
  return {
    id,
    title,
    sheetNumber,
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
  };
}

/** Rules and settings of a new two-layer project */
export function projectDefaults(): Pick<ApexProject, 'designRules' | 'ercConfig' | 'drcConfig' | 'simConfig' | 'mfgConfig' | 'settings'> {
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
      // 50 mil, the spacing of the pins of every symbol
      gridSpacingSchematic: 1.27,
      gridSpacingPCB: 0.5,
      snapToGrid: true,
      snapToObjects: true,
      theme: 'dark',
      highContrast: false,
      autoSaveIntervalSec: 30,
    },
  };
}
