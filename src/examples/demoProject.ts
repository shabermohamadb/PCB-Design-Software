/**
 * FLOZ ECA - Reference design and project templates
 */

import { ApexProject, NetGraph, PCBData } from '../core/types';
import { PROJECT_FORMAT, projectDefaults, emptySheet } from '../core/models/projectDefaults';
import { ZoneEngine } from '../core/pcb/zoneEngine';
import { createDemoSheet } from './demoSchematic';
import demoBoard from './demoBoard.json';

let demo: ApexProject | null = null;

/** The built-in reference design: a USB-C powered sensor node with a routed two-layer board */
export function createDemoProject(): ApexProject {
  if (!demo) {
    const defaults = projectDefaults();
    const netGraph = demoBoard.netGraph as NetGraph;
    demo = {
      metadata: {
        id: 'proj_floz_ref_design_demo',
        name: 'FLOZ MCU Reference Board',
        version: '1.0.0',
        author: 'FLOZ',
        description: 'Reference design: USB-C power, 3.3 V regulator, STM32F401, I2C temperature and humidity sensor, status LED.',
        createdAt: '',
        updatedAt: '',
        units: 'mm',
        schemaVersion: PROJECT_FORMAT,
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
      schemaVersion: PROJECT_FORMAT,
    },
    schematic: {
      activeSheetId: 'sheet_main',
      sheets: [emptySheet('sheet_main', 'Main Schematic', 1)],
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
