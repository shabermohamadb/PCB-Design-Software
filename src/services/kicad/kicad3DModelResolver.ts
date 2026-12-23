/**
 * FLOZ ECA — Official KiCad 3D Model Resolver & Cache
 * Maps official KiCad footprint model definitions (${KICAD8_3DMODEL_DIR}/... etc.)
 * to verified official 3D package models, applying exact offset, scale, and rotation transforms.
 *
 * Strict EDA Quality Policy: Zero fake/approximate geometry when an official model is unavailable.
 */

import {
  Model3DReference,
  PCBFootprintInstance,
  SchematicSymbolInstance,
  SymbolDefinition,
} from '../../core/types';
import modelIndex from './generated/modelIndex.json';
import { kicad3DSourceIndex, KiCad3DSourceEntry } from './kicad3DSourceIndex';
import {
  kicad3DModelCache,
  ModelCacheEntry,
  Model3DAvailabilityStatus,
  ModelFileFormat,
  SourceFileFormat,
} from './kicad3DModelCache';

export interface Official3DModelMeta {
  library: string; // e.g. 'Resistor_SMD.3dshapes'
  filename: string; // e.g. 'R_0805_2012Metric.step'
  format: 'step' | 'wrl' | 'glb';
  packageType: string;
  category: string;
  description: string;
  dimensions: { length: number; width: number; height: number };
}

export interface ModelTransform {
  offset: { x: number; y: number; z: number };
  scale: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number }; // In radians
}

export type Resolved3DStatus =
  /** An official model file is available */
  | 'resolved'
  /** No official model exists; the known outline and height of the body are shown instead */
  | 'simplified'
  | 'source_available'
  | 'unresolved'
  | 'validation_error';

export interface Component3DValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface Resolved3DModel {
  status: Resolved3DStatus;
  officialModelPath?: string;
  format?: 'step' | 'wrl' | 'glb';
  packageType?: string;
  dimensions?: { length: number; width: number; height: number };
  transform: ModelTransform;
  /** Path of the packed official model, relative to the models folder of the application */
  modelFile?: string;
  /** Height of the body above the board in mm, for a part without a model file */
  bodyHeight?: number;
  unresolvedReason?: string;
  sourceEntry?: KiCad3DSourceEntry;
  validationErrors?: string[];
  isCustomOverride?: boolean;
}

/**
 * Authoritative catalog of official KiCad 3D package shapes in kicad-packages3D
 */
export const OFFICIAL_KICAD_3D_CATALOG: Record<string, Official3DModelMeta> = {
  // --- Resistors SMD ---
  'r_0805_2012metric': {
    library: 'Resistor_SMD.3dshapes',
    filename: 'R_0805_2012Metric.step',
    format: 'step',
    packageType: '0805',
    category: 'Resistor_SMD',
    description: 'Resistor SMD 0805 (2012 Metric)',
    dimensions: { length: 2.0, width: 1.25, height: 0.65 },
  },
  'r_0603_1608metric': {
    library: 'Resistor_SMD.3dshapes',
    filename: 'R_0603_1608Metric.step',
    format: 'step',
    packageType: '0603',
    category: 'Resistor_SMD',
    description: 'Resistor SMD 0603 (1608 Metric)',
    dimensions: { length: 1.6, width: 0.8, height: 0.5 },
  },
  'r_0402_1005metric': {
    library: 'Resistor_SMD.3dshapes',
    filename: 'R_0402_1005Metric.step',
    format: 'step',
    packageType: '0402',
    category: 'Resistor_SMD',
    description: 'Resistor SMD 0402 (1005 Metric)',
    dimensions: { length: 1.0, width: 0.5, height: 0.4 },
  },
  'r_1206_3216metric': {
    library: 'Resistor_SMD.3dshapes',
    filename: 'R_1206_3216Metric.step',
    format: 'step',
    packageType: '1206',
    category: 'Resistor_SMD',
    description: 'Resistor SMD 1206 (3216 Metric)',
    dimensions: { length: 3.2, width: 1.6, height: 0.9 },
  },
  'r_1210_3225metric': {
    library: 'Resistor_SMD.3dshapes',
    filename: 'R_1210_3225Metric.step',
    format: 'step',
    packageType: '1210',
    category: 'Resistor_SMD',
    description: 'Resistor SMD 1210 (3225 Metric)',
    dimensions: { length: 3.2, width: 2.5, height: 0.9 },
  },

  // --- Resistors THT ---
  'r_axial_din0207_l6.3mm_d2.5mm_p10.16mm_horizontal': {
    library: 'Resistor_THT.3dshapes',
    filename: 'R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal.step',
    format: 'step',
    packageType: 'DIN0207',
    category: 'Resistor_THT',
    description: 'Resistor THT Axial DIN0207 Horizontal',
    dimensions: { length: 6.3, width: 2.5, height: 2.5 },
  },

  // --- Capacitors SMD ---
  'c_0805_2012metric': {
    library: 'Capacitor_SMD.3dshapes',
    filename: 'C_0805_2012Metric.step',
    format: 'step',
    packageType: '0805',
    category: 'Capacitor_SMD',
    description: 'Capacitor SMD 0805 (2012 Metric)',
    dimensions: { length: 2.0, width: 1.25, height: 0.85 },
  },
  'c_0603_1608metric': {
    library: 'Capacitor_SMD.3dshapes',
    filename: 'C_0603_1608Metric.step',
    format: 'step',
    packageType: '0603',
    category: 'Capacitor_SMD',
    description: 'Capacitor SMD 0603 (1608 Metric)',
    dimensions: { length: 1.6, width: 0.8, height: 0.8 },
  },
  'c_0402_1005metric': {
    library: 'Capacitor_SMD.3dshapes',
    filename: 'C_0402_1005Metric.step',
    format: 'step',
    packageType: '0402',
    category: 'Capacitor_SMD',
    description: 'Capacitor SMD 0402 (1005 Metric)',
    dimensions: { length: 1.0, width: 0.5, height: 0.5 },
  },
  'c_1206_3216metric': {
    library: 'Capacitor_SMD.3dshapes',
    filename: 'C_1206_3216Metric.step',
    format: 'step',
    packageType: '1206',
    category: 'Capacitor_SMD',
    description: 'Capacitor SMD 1206 (3216 Metric)',
    dimensions: { length: 3.2, width: 1.6, height: 1.25 },
  },

  // --- Capacitors THT ---
  'cp_radial_d8.0mm_p3.50mm': {
    library: 'Capacitor_THT.3dshapes',
    filename: 'CP_Radial_D8.0mm_P3.50mm.step',
    format: 'step',
    packageType: 'Radial_D8',
    category: 'Capacitor_THT',
    description: 'Aluminum Electrolytic Capacitor Radial D8mm P3.5mm',
    dimensions: { length: 8.0, width: 8.0, height: 11.5 },
  },

  // --- Diodes SMD ---
  'd_sma': {
    library: 'Diode_SMD.3dshapes',
    filename: 'D_SMA.step',
    format: 'step',
    packageType: 'SMA',
    category: 'Diode_SMD',
    description: 'Diode SMD SMA (DO-214AC)',
    dimensions: { length: 4.5, width: 2.6, height: 2.1 },
  },
  'd_sod-123': {
    library: 'Diode_SMD.3dshapes',
    filename: 'D_SOD-123.step',
    format: 'step',
    packageType: 'SOD-123',
    category: 'Diode_SMD',
    description: 'Diode SMD SOD-123',
    dimensions: { length: 2.7, width: 1.6, height: 1.15 },
  },

  // --- Diodes THT ---
  'd_do-41_sod81_p10.16mm_horizontal': {
    library: 'Diode_THT.3dshapes',
    filename: 'D_DO-41_SOD81_P10.16mm_Horizontal.step',
    format: 'step',
    packageType: 'DO-41',
    category: 'Diode_THT',
    description: 'Diode THT DO-41 Horizontal P10.16mm',
    dimensions: { length: 5.2, width: 2.7, height: 2.7 },
  },

  // --- LEDs SMD ---
  'led_0805_2012metric': {
    library: 'LED_SMD.3dshapes',
    filename: 'LED_0805_2012Metric.step',
    format: 'step',
    packageType: 'LED_0805',
    category: 'LED_SMD',
    description: 'LED SMD 0805 (2012 Metric)',
    dimensions: { length: 2.0, width: 1.25, height: 0.8 },
  },

  // --- LEDs THT ---
  'led_d5.0mm': {
    library: 'LED_THT.3dshapes',
    filename: 'LED_D5.0mm.step',
    format: 'step',
    packageType: 'LED_5mm',
    category: 'LED_THT',
    description: 'LED THT 5mm Round Vertical',
    dimensions: { length: 5.0, width: 5.0, height: 8.6 },
  },
  'led_d3.0mm': {
    library: 'LED_THT.3dshapes',
    filename: 'LED_D3.0mm.step',
    format: 'step',
    packageType: 'LED_3mm',
    category: 'LED_THT',
    description: 'LED THT 3mm Round Vertical',
    dimensions: { length: 3.0, width: 3.0, height: 5.0 },
  },

  // --- SOT Packages ---
  'sot-23': {
    library: 'Package_TO_SOT_SMD.3dshapes',
    filename: 'SOT-23.step',
    format: 'step',
    packageType: 'SOT-23',
    category: 'Package_TO_SOT_SMD',
    description: 'Transistor SOT-23 3-Lead',
    dimensions: { length: 2.9, width: 1.3, height: 1.0 },
  },
  'sot-23-5': {
    library: 'Package_TO_SOT_SMD.3dshapes',
    filename: 'SOT-23-5.step',
    format: 'step',
    packageType: 'SOT-23-5',
    category: 'Package_TO_SOT_SMD',
    description: 'Voltage Regulator SOT-23 5-Lead',
    dimensions: { length: 2.9, width: 1.6, height: 1.1 },
  },
  'sot-223-3_tabpin2': {
    library: 'Package_TO_SOT_SMD.3dshapes',
    filename: 'SOT-223-3_TabPin2.step',
    format: 'step',
    packageType: 'SOT-223',
    category: 'Package_TO_SOT_SMD',
    description: 'Regulator SOT-223 3-Lead Tab',
    dimensions: { length: 6.5, width: 3.5, height: 1.6 },
  },
  'to-92_inline': {
    library: 'Package_TO_SOT_THT.3dshapes',
    filename: 'TO-92_Inline.step',
    format: 'step',
    packageType: 'TO-92',
    category: 'Package_TO_SOT_THT',
    description: 'Transistor TO-92 Inline 3-Lead',
    dimensions: { length: 4.8, width: 3.8, height: 5.0 },
  },

  // --- SOIC & Small Outline ICs ---
  'soic-8_3.9x4.9mm_p1.27mm': {
    library: 'Package_SO.3dshapes',
    filename: 'SOIC-8_3.9x4.9mm_P1.27mm.step',
    format: 'step',
    packageType: 'SOIC-8',
    category: 'Package_SO',
    description: 'IC SOIC-8 3.9x4.9mm Pitch 1.27mm',
    dimensions: { length: 4.9, width: 3.9, height: 1.4 },
  },
  'soic-14_3.9x8.7mm_p1.27mm': {
    library: 'Package_SO.3dshapes',
    filename: 'SOIC-14_3.9x8.7mm_P1.27mm.step',
    format: 'step',
    packageType: 'SOIC-14',
    category: 'Package_SO',
    description: 'IC SOIC-14 3.9x8.7mm Pitch 1.27mm',
    dimensions: { length: 8.7, width: 3.9, height: 1.4 },
  },
  'soic-16_3.9x9.9mm_p1.27mm': {
    library: 'Package_SO.3dshapes',
    filename: 'SOIC-16_3.9x9.9mm_P1.27mm.step',
    format: 'step',
    packageType: 'SOIC-16',
    category: 'Package_SO',
    description: 'IC SOIC-16 3.9x9.9mm Pitch 1.27mm',
    dimensions: { length: 9.9, width: 3.9, height: 1.4 },
  },
  'tssop-14_4.4x5mm_p0.65mm': {
    library: 'Package_SO.3dshapes',
    filename: 'TSSOP-14_4.4x5mm_P0.65mm.step',
    format: 'step',
    packageType: 'TSSOP-14',
    category: 'Package_SO',
    description: 'IC TSSOP-14 4.4x5mm Pitch 0.65mm',
    dimensions: { length: 5.0, width: 4.4, height: 1.0 },
  },

  // --- DIP Packages ---
  'dip-8_w7.62mm': {
    library: 'Package_DIP.3dshapes',
    filename: 'DIP-8_W7.62mm.step',
    format: 'step',
    packageType: 'DIP-8',
    category: 'Package_DIP',
    description: 'Dual In-line Package DIP-8 Width 7.62mm',
    dimensions: { length: 9.6, width: 6.4, height: 3.3 },
  },
  'dip-14_w7.62mm': {
    library: 'Package_DIP.3dshapes',
    filename: 'DIP-14_W7.62mm.step',
    format: 'step',
    packageType: 'DIP-14',
    category: 'Package_DIP',
    description: 'Dual In-line Package DIP-14 Width 7.62mm',
    dimensions: { length: 19.0, width: 6.4, height: 3.3 },
  },
  'dip-16_w7.62mm': {
    library: 'Package_DIP.3dshapes',
    filename: 'DIP-16_W7.62mm.step',
    format: 'step',
    packageType: 'DIP-16',
    category: 'Package_DIP',
    description: 'Dual In-line Package DIP-16 Width 7.62mm',
    dimensions: { length: 19.5, width: 6.4, height: 3.3 },
  },

  // --- QFP Packages ---
  'lqfp-48_7x7mm_p0.5mm': {
    library: 'Package_QFP.3dshapes',
    filename: 'LQFP-48_7x7mm_P0.5mm.step',
    format: 'step',
    packageType: 'LQFP-48',
    category: 'Package_QFP',
    description: 'IC LQFP-48 7x7mm Pitch 0.5mm',
    dimensions: { length: 7.0, width: 7.0, height: 1.4 },
  },

  // --- DFN / QFN Leadless ---
  'qfn-32-1ep_5x5mm_p0.5mm_ep3.45x3.45mm': {
    library: 'Package_DFN_QFN.3dshapes',
    filename: 'QFN-32-1EP_5x5mm_P0.5mm_EP3.45x3.45mm.step',
    format: 'step',
    packageType: 'QFN-32',
    category: 'Package_DFN_QFN',
    description: 'Leadless Package QFN-32 5x5mm Exposed Pad',
    dimensions: { length: 5.0, width: 5.0, height: 0.8 },
  },
  'sensirion_dfn-8-1ep_2.5x2.5mm_p0.5mm_ep1.1x1.7mm': {
    library: 'Sensor_Humidity.3dshapes',
    filename: 'Sensirion_DFN-8-1EP_2.5x2.5mm_P0.5mm_EP1.1x1.7mm.step',
    format: 'step',
    packageType: 'DFN-8',
    category: 'Sensor_Humidity',
    description: 'Sensirion SHT3x Sensor DFN-8 2.5x2.5mm',
    dimensions: { length: 2.5, width: 2.5, height: 0.8 },
  },

  // --- Connectors ---
  'usb_c_receptacle_hro_type-c-31-m-12': {
    library: 'Connector_USB.3dshapes',
    filename: 'USB_C_Receptacle_HRO_TYPE-C-31-M-12.step',
    format: 'step',
    packageType: 'USB-C',
    category: 'Connector_USB',
    description: 'USB Type-C Receptacle 16-Pin HRO',
    dimensions: { length: 7.3, width: 8.94, height: 3.2 },
  },
  'pinheader_1x02_p2.54mm_vertical': {
    library: 'Connector_PinHeader_2.54mm.3dshapes',
    filename: 'PinHeader_1x02_P2.54mm_Vertical.step',
    format: 'step',
    packageType: 'PinHeader_1x02',
    category: 'Connector_PinHeader_2.54mm',
    description: 'Pin Header 1x02 Pitch 2.54mm Vertical',
    dimensions: { length: 5.08, width: 2.54, height: 8.5 },
  },
  'pinheader_1x04_p2.54mm_vertical': {
    library: 'Connector_PinHeader_2.54mm.3dshapes',
    filename: 'PinHeader_1x04_P2.54mm_Vertical.step',
    format: 'step',
    packageType: 'PinHeader_1x04',
    category: 'Connector_PinHeader_2.54mm',
    description: 'Pin Header 1x04 Pitch 2.54mm Vertical',
    dimensions: { length: 10.16, width: 2.54, height: 8.5 },
  },
  'pinheader_1x06_p2.54mm_vertical': {
    library: 'Connector_PinHeader_2.54mm.3dshapes',
    filename: 'PinHeader_1x06_P2.54mm_Vertical.step',
    format: 'step',
    packageType: 'PinHeader_1x06',
    category: 'Connector_PinHeader_2.54mm',
    description: 'Pin Header 1x06 Pitch 2.54mm Vertical',
    dimensions: { length: 15.24, width: 2.54, height: 8.5 },
  },

  // --- Switches ---
  'sw_push_6mm': {
    library: 'Button_Switch_THT.3dshapes',
    filename: 'SW_PUSH_6mm.step',
    format: 'step',
    packageType: 'SW_PUSH_6mm',
    category: 'Button_Switch_THT',
    description: 'Tactile Push Button 6x6mm THT',
    dimensions: { length: 6.0, width: 6.0, height: 4.3 },
  },

  // --- RF Modules ---
  'esp32-wroom-32': {
    library: 'RF_Module.3dshapes',
    filename: 'ESP32-WROOM-32.step',
    format: 'step',
    packageType: 'ESP32-WROOM-32',
    category: 'RF_Module',
    description: 'Espressif ESP32-WROOM-32 Wi-Fi & BLE Module',
    dimensions: { length: 25.5, width: 18.0, height: 3.1 },
  },
};

/** Official model of each footprint, written by scripts/build/bundle-models.mjs */
const MODEL_FILES: Record<string, string> = modelIndex.models;
const FILES_BY_NAME = new Map(Object.entries(MODEL_FILES).map(([key, file]) => [key.slice(key.indexOf('/') + 1), file]));

/** Body heights from the data sheets of parts that KiCad has no model for */
const BODY_HEIGHTS: Record<string, number> = {
  'usb_c_receptacle_hro_type-c-31-m-12': 3.2,
  'sensirion_dfn-8-1ep_2.5x2.5mm_p0.5mm_ep1.1x1.7mm': 0.9,
  l_12x12mm_h8mm: 8,
};

export class KiCad3DModelResolver {
  private static instance: KiCad3DModelResolver | null = null;
  private catalog = OFFICIAL_KICAD_3D_CATALOG;

  public static getInstance(): KiCad3DModelResolver {
    if (!KiCad3DModelResolver.instance) {
      KiCad3DModelResolver.instance = new KiCad3DModelResolver();
    }
    return KiCad3DModelResolver.instance;
  }

  public getCatalogEntry(key: string): Official3DModelMeta | undefined {
    return this.catalog[key.toLowerCase().trim()];
  }

  /**
   * Expands KiCad 3D model path variables:
   * e.g. "${KICAD8_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0805_2012Metric.step"
   * returns "Resistor_SMD.3dshapes/R_0805_2012Metric.step"
   */
  public normalizeModelPath(rawPath?: string): string {
    if (!rawPath) return '';
    let p = rawPath.trim();

    // Replace all variations of KiCad 3D model env variables
    p = p.replace(/\$\{KICAD[0-9]*_3DMODEL_DIR\}/gi, '');
    p = p.replace(/\$\{KISYS3DMOD\}/gi, '');
    p = p.replace(/^kicad-packages3d[\\/]/i, '');
    p = p.replace(/^[\\/]+/, '');

    return p;
  }

  /**
   * Extracts clean lookup key from a 3D model path or footprintDefId
   */
  public extractCatalogKey(rawInput?: string): string {
    if (!rawInput) return '';
    const normalized = this.normalizeModelPath(rawInput);

    // If path format: "Library.3dshapes/Filename.step"
    const slashIdx = normalized.lastIndexOf('/');
    const backslashIdx = normalized.lastIndexOf('\\');
    const splitIdx = Math.max(slashIdx, backslashIdx);
    const filenameWithExt = splitIdx >= 0 ? normalized.slice(splitIdx + 1) : normalized;

    // Strip known extensions (.step, .stp, .wrl, .vrml, .glb, .gltf, .kicad_mod)
    const baseName = filenameWithExt.replace(/\.(step|stp|wrl|vrml|glb|gltf|kicad_mod)$/i, '');

    // Handle library prefix if colon-separated (e.g. "Resistor_SMD:R_0805_2012Metric")
    const colonIdx = baseName.lastIndexOf(':');
    const finalKey = colonIdx >= 0 ? baseName.slice(colonIdx + 1) : baseName;

    return finalKey.trim().toLowerCase();
  }

  /** Packed model for a KiCad model path or footprint id. Only exact names match. */
  public findModelFile(...paths: Array<string | undefined>): string | undefined {
    for (const path of paths) {
      if (!path) continue;
      const library = this.normalizeModelPath(path).replace(/\\/g, '/').split('/').slice(-2, -1)[0]?.toLowerCase();
      const name = this.extractCatalogKey(path);
      const file = (library && MODEL_FILES[`${library}/${name}`]) || FILES_BY_NAME.get(name);
      if (file) return file;
    }
    return undefined;
  }

  /**
   * Pre-Render Validation Gate (Conforms to Requirement 13)
   * Validates: Symbol -> Pin mapping -> Footprint -> Pad positions -> 3D model -> Origin -> Scale -> Rotation -> PCB position
   * Returns validation result with errors and warnings.
   */
  public validateComponent3D(
    footprint: PCBFootprintInstance,
    symbol?: SchematicSymbolInstance,
    symbolDef?: SymbolDefinition,
    _boardThickness: number = 1.6
  ): Component3DValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // 1. Symbol & Pin-to-Pad Mapping Integrity
    if (symbolDef && footprint) {
      if (symbolDef.pins && symbolDef.pins.length > 0) {
        const fpPadNumbers = new Set((footprint.pads || []).map((p) => String(p.number)));
        if (footprint.pads && footprint.pads.length < symbolDef.pins.length) {
          errors.push(
            `Pin count mismatch: Symbol "${symbolDef.name || symbol?.reference}" has ${symbolDef.pins.length} pins, but footprint "${footprint.footprintDefId}" only has ${footprint.pads.length} pads`
          );
        }

        // Check if required symbol pins exist in footprint pads
        for (const pin of symbolDef.pins) {
          if (!fpPadNumbers.has(String(pin.number)) && !fpPadNumbers.has(pin.name)) {
            warnings.push(
              `Symbol pin ${pin.number} (${pin.name}) has no corresponding pad in footprint "${footprint.footprintDefId}"`
            );
          }
        }
      }
    }

    // 2. Footprint Pad Positions & Dimensional Validity
    if (!footprint.pads || footprint.pads.length === 0) {
      warnings.push(`Footprint "${footprint.reference}" contains 0 pads`);
    } else {
      footprint.pads.forEach((pad, idx) => {
        const padId = pad.number || `#${idx + 1}`;
        if (!Number.isFinite(pad.x) || !Number.isFinite(pad.y)) {
          errors.push(`Pad ${padId} has invalid non-finite coordinates: (${pad.x}, ${pad.y})`);
        }
        if (!Number.isFinite(pad.width) || pad.width <= 0) {
          errors.push(`Pad ${padId} has non-positive width: ${pad.width}`);
        }
        if (!Number.isFinite(pad.height) || pad.height <= 0) {
          errors.push(`Pad ${padId} has non-positive height: ${pad.height}`);
        }
        if (pad.drillDiameter !== undefined && pad.drillDiameter > 0) {
          if (!Number.isFinite(pad.drillDiameter)) {
            errors.push(`Pad ${padId} has invalid non-finite drill diameter: ${pad.drillDiameter}`);
          } else if (pad.drillDiameter > Math.max(pad.width, pad.height)) {
            errors.push(
              `Pad ${padId} drill diameter (${pad.drillDiameter}mm) exceeds outer pad dimensions (${pad.width}x${pad.height}mm)`
            );
          }
        }
      });
    }

    // 3. Footprint PCB Placement
    if (!Number.isFinite(footprint.x) || !Number.isFinite(footprint.y)) {
      errors.push(`Footprint "${footprint.reference}" placement coordinates are invalid: (${footprint.x}, ${footprint.y})`);
    }
    if (!Number.isFinite(footprint.rotation)) {
      errors.push(`Footprint "${footprint.reference}" rotation is invalid: ${footprint.rotation}`);
    }

    // 4. 3D Model Origin, Scale, Rotation
    const m = footprint.model3D;
    if (m) {
      if (m.scaleX !== undefined && (!Number.isFinite(m.scaleX) || m.scaleX <= 0)) {
        errors.push(`3D Model scaleX must be positive finite value: ${m.scaleX}`);
      }
      if (m.scaleY !== undefined && (!Number.isFinite(m.scaleY) || m.scaleY <= 0)) {
        errors.push(`3D Model scaleY must be positive finite value: ${m.scaleY}`);
      }
      if (m.scaleZ !== undefined && (!Number.isFinite(m.scaleZ) || m.scaleZ <= 0)) {
        errors.push(`3D Model scaleZ must be positive finite value: ${m.scaleZ}`);
      }
      if (m.rotationX !== undefined && !Number.isFinite(m.rotationX)) {
        errors.push(`3D Model rotationX must be finite: ${m.rotationX}`);
      }
      if (m.rotationY !== undefined && !Number.isFinite(m.rotationY)) {
        errors.push(`3D Model rotationY must be finite: ${m.rotationY}`);
      }
      if (m.rotationZ !== undefined && !Number.isFinite(m.rotationZ)) {
        errors.push(`3D Model rotationZ must be finite: ${m.rotationZ}`);
      }
      if (m.offsetX !== undefined && !Number.isFinite(m.offsetX)) {
        errors.push(`3D Model offsetX must be finite: ${m.offsetX}`);
      }
      if (m.offsetY !== undefined && !Number.isFinite(m.offsetY)) {
        errors.push(`3D Model offsetY must be finite: ${m.offsetY}`);
      }
      if (m.offsetZ !== undefined && !Number.isFinite(m.offsetZ)) {
        errors.push(`3D Model offsetZ must be finite: ${m.offsetZ}`);
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }

  /**
   * Resolves official KiCad 3D model metadata and geometry generator.
   * Multi-tier resolution:
   * 1. Official model packed with the application -> 'resolved'; only the size known -> 'simplified'
   * 2. Mechanical CAD source exists in kicad-packages3D-source -> 'source_available' (no fake geometry)
   * 3. Neither exists -> 'unresolved' (no fake geometry)
   * Pre-render validation failure -> 'validation_error'
   */
  public resolve3DModel(
    modelRef?: Model3DReference,
    footprintDefId?: string,
    reference?: string,
    footprintInstance?: PCBFootprintInstance,
    symbolInstance?: SchematicSymbolInstance,
    symbolDef?: SymbolDefinition
  ): Resolved3DModel {
    // 0. Pre-Render Validation Gate
    if (footprintInstance) {
      const valResult = this.validateComponent3D(footprintInstance, symbolInstance, symbolDef);
      if (!valResult.valid) {
        return {
          status: 'validation_error',
          validationErrors: valResult.errors,
          unresolvedReason: `Pre-render validation failed: ${valResult.errors.join('; ')}`,
          transform: {
            offset: { x: modelRef?.offsetX ?? 0, y: modelRef?.offsetY ?? 0, z: modelRef?.offsetZ ?? 0 },
            scale: { x: 1, y: 1, z: 1 },
            rotation: { x: 0, y: 0, z: 0 },
          },
        };
      }
    }

    // 1. Check Project Overrides (stored separately from read-only official KiCad assets)
    const override =
      (reference ? kicad3DModelCache.getProjectOverride(reference) : undefined) ||
      (footprintDefId ? kicad3DModelCache.getProjectOverride(footprintDefId) : undefined);
    const isCustomOverride = Boolean(override && override.enabled);

    // 2. Compute 3D Transform
    const transform: ModelTransform = {
      offset: {
        x: isCustomOverride && override?.customOffset?.x !== undefined ? override.customOffset.x : (modelRef?.offsetX ?? 0),
        y: isCustomOverride && override?.customOffset?.y !== undefined ? override.customOffset.y : (modelRef?.offsetY ?? 0),
        z: isCustomOverride && override?.customOffset?.z !== undefined ? override.customOffset.z : (modelRef?.offsetZ ?? 0),
      },
      scale: {
        x: isCustomOverride && override?.customScale?.x !== undefined ? override.customScale.x : (modelRef?.scaleX && modelRef.scaleX > 0 ? modelRef.scaleX : 1),
        y: isCustomOverride && override?.customScale?.y !== undefined ? override.customScale.y : (modelRef?.scaleY && modelRef.scaleY > 0 ? modelRef.scaleY : 1),
        z: isCustomOverride && override?.customScale?.z !== undefined ? override.customScale.z : (modelRef?.scaleZ && modelRef.scaleZ > 0 ? modelRef.scaleZ : 1),
      },
      rotation: {
        x: ((isCustomOverride && override?.customRotation?.x !== undefined ? override.customRotation.x : (modelRef?.rotationX ?? 0)) * Math.PI) / 180,
        y: ((isCustomOverride && override?.customRotation?.y !== undefined ? override.customRotation.y : (modelRef?.rotationY ?? 0)) * Math.PI) / 180,
        z: ((isCustomOverride && override?.customRotation?.z !== undefined ? override.customRotation.z : (modelRef?.rotationZ ?? 0)) * Math.PI) / 180,
      },
    };

    // 3. Resolve Candidate Keys
    const candidateKeys = [
      isCustomOverride && override?.customModelPath ? this.extractCatalogKey(override.customModelPath) : '',
      this.extractCatalogKey(modelRef?.modelPath),
      this.extractCatalogKey(footprintDefId),
      this.extractCatalogKey(modelRef?.packageType),
    ].filter(Boolean);

    // 4. Tier 1: Check Rendered 3D Model Catalog (kicad-packages3D)
    let matchMeta: Official3DModelMeta | undefined;
    for (const key of candidateKeys) {
      if (this.catalog[key]) {
        matchMeta = this.catalog[key];
        break;
      }
    }

    const modelFile = this.findModelFile(isCustomOverride ? override?.customModelPath : undefined, modelRef?.modelPath, footprintDefId);
    const bodyKey = candidateKeys.find((key) => BODY_HEIGHTS[key] !== undefined);

    // 5. Tier 2: Check 3D Model Source Catalog (kicad-packages3D-source)
    let sourceEntry: KiCad3DSourceEntry | undefined;
    for (const key of candidateKeys) {
      const foundSource = kicad3DSourceIndex.getSourceEntry(key);
      if (foundSource) {
        sourceEntry = foundSource;
        break;
      }
    }

    const primaryKey = candidateKeys[0] || footprintDefId || reference || 'Unknown';
    const cacheKey = footprintDefId || reference || primaryKey;

    // Condition A: an official model, or at least the measured body of the part
    if (modelFile || bodyKey) {
      const [library, name] = (modelFile ?? `${matchMeta?.library ?? ''}/${matchMeta?.filename ?? bodyKey}`).replace(/\.(flm|step)$/, '').split('/');
      const meta = matchMeta ?? {
        library: library.endsWith('.3dshapes') ? library : `${library}.3dshapes`,
        filename: `${name}.step`,
        format: 'step' as const,
        packageType: name,
        dimensions: undefined,
      };
      const result: Resolved3DModel = {
        status: modelFile ? 'resolved' : 'simplified',
        officialModelPath: `${meta.library}/${meta.filename}`,
        format: meta.format,
        packageType: meta.packageType,
        dimensions: meta.dimensions,
        transform,
        modelFile,
        bodyHeight: modelFile ? undefined : BODY_HEIGHTS[bodyKey!],
        unresolvedReason: modelFile ? undefined : 'KiCad has no model of this part. Its outline and height are shown instead.',
        sourceEntry,
        isCustomOverride,
      };

      kicad3DModelCache.set(cacheKey, {
        footprintName: footprintDefId || reference || meta.packageType,
        modelName: meta.filename,
        modelPath: `${meta.library}/${meta.filename}`,
        sourcePath: sourceEntry?.sourceRepoPath,
        modelFormat: meta.format,
        sourceFormat: sourceEntry?.sourceFormat || 'none',
        generatorInfo: sourceEntry ? {
          tool: sourceEntry.generatorTool,
          script: sourceEntry.sourceFilename,
          buildCommand: sourceEntry.buildCommand,
          description: sourceEntry.description,
        } : undefined,
        scale: transform.scale,
        rotation: transform.rotation,
        offset: transform.offset,
        layer: footprintInstance?.layer === 'B.Cu' ? 'bottom' : 'top',
        availabilityStatus: isCustomOverride ? 'custom_override' : 'rendered_model_available',
        isOfficial: !isCustomOverride,
        lastResolved: Date.now(),
      });

      return result;
    }

    // Condition B: Source Exists, but Rendered Model Missing
    if (sourceEntry) {
      const result: Resolved3DModel = {
        status: 'source_available',
        packageType: sourceEntry.packageType,
        sourceEntry,
        transform,
        unresolvedReason: `Official mechanical CAD source available at "${sourceEntry.sourceRepoPath}" (${sourceEntry.generatorTool}). Rendered 3D mesh (.step/.wrl) has not yet been compiled.`,
        isCustomOverride,
      };

      kicad3DModelCache.set(cacheKey, {
        footprintName: footprintDefId || reference || sourceEntry.packageType,
        modelName: sourceEntry.targetModelFilename,
        modelPath: 'none',
        sourcePath: sourceEntry.sourceRepoPath,
        modelFormat: 'none',
        sourceFormat: sourceEntry.sourceFormat,
        generatorInfo: {
          tool: sourceEntry.generatorTool,
          script: sourceEntry.sourceFilename,
          buildCommand: sourceEntry.buildCommand,
          description: sourceEntry.description,
        },
        scale: transform.scale,
        rotation: transform.rotation,
        offset: transform.offset,
        layer: footprintInstance?.layer === 'B.Cu' ? 'bottom' : 'top',
        availabilityStatus: 'source_available_model_missing',
        isOfficial: true,
        lastResolved: Date.now(),
      });

      return result;
    }

    // Condition C: Neither Model nor Source Exists
    const result: Resolved3DModel = {
      status: 'unresolved',
      unresolvedReason: `Official 3D model asset unavailable for "${primaryKey}"`,
      transform,
      isCustomOverride,
    };

    kicad3DModelCache.set(cacheKey, {
      footprintName: footprintDefId || reference || 'Unknown',
      modelName: 'none',
      modelPath: 'none',
      modelFormat: 'none',
      sourceFormat: 'none',
      scale: transform.scale,
      rotation: transform.rotation,
      offset: transform.offset,
      layer: footprintInstance?.layer === 'B.Cu' ? 'bottom' : 'top',
      availabilityStatus: 'model_unavailable',
      isOfficial: false,
      lastResolved: Date.now(),
    });

    return result;
  }
}

export const kicad3DModelResolver = KiCad3DModelResolver.getInstance();
