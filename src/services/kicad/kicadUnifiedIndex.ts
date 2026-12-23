/**
 * FLOZ ECA — Central Unified KiCad Library Index
 * Conforms to Requirement 4 & Requirement 11:
 * - Single indexed database/cache containing metadata for all asset types:
 *     Symbols, Footprints, 3D Models, 3D Sources, Project Templates, Worksheet Templates
 * - Fast multi-term search with asset-type filtering (e.g. "resistor 10k", "stm32", "usb-c")
 * - Source of truth tracking (Official KiCad > Project > User > Fallback)
 * - Availability status and offline inspection
 */

import { OFFICIAL_KICAD_LIBRARIES, KICAD_FOOTPRINT_INDEX } from './kicadFootprintIndex';
import { OFFICIAL_KICAD_3D_CATALOG } from './kicad3DModelResolver';
import { OFFICIAL_KICAD_3D_SOURCE_CATALOG } from './kicad3DSourceIndex';
import { KiCadRepositoryType } from './kicadEcosystemManager';

export type UnifiedAssetType = 'symbol' | 'footprint' | 'model3d' | 'source3d' | 'template' | 'worksheet';

export type SourceOfTruth = 'official' | 'project' | 'user' | 'fallback';

export type AssetAvailability = 'available' | 'cached' | 'offline_available' | 'remote_only' | 'unavailable';

export interface UnifiedAssetEntry {
  id: string; // Unique global asset identifier
  libraryName: string; // e.g. 'Device', 'Resistor_SMD', 'kicad-templates'
  repositoryUrl: string; // Official GitLab URL
  repositoryType: KiCadRepositoryType;
  version: string; // '8.0.4'
  assetName: string; // e.g. 'R_0805_2012Metric', 'STM32F401CEUx', 'Raspberry Pi HAT'
  assetPath: string; // e.g. 'Resistor_SMD.pretty/R_0805_2012Metric.kicad_mod'
  assetType: UnifiedAssetType;
  category: string; // e.g. 'Resistor_SMD', 'MCU_ST_STM32F4', 'Templates'
  sourceOfTruth: SourceOfTruth;
  readOnly: boolean;
  availabilityStatus: AssetAvailability;
  description: string;
  keywords: string[];

  // Specialized metadata depending on asset type
  symbolInfo?: {
    defaultPrefix: string;
    pinCount: number;
    defaultFootprint?: string;
  };
  footprintInfo?: {
    padCount: number;
    isSMD: boolean;
    pitch?: number;
    dimensions?: { width: number; height: number };
    default3DModel?: string;
  };
  model3DInfo?: {
    format: 'step' | 'wrl' | 'glb';
    packageType: string;
    dimensions?: { length: number; width: number; height: number };
  };
  sourceModelInfo?: {
    tool: string;
    format: string;
    buildCommand?: string;
    script?: string;
  };
  templateInfo?: {
    boardDimensions: { width: number; height: number };
    layerCount: number;
    connectorCount: number;
  };
}

export interface SearchOptions {
  type?: UnifiedAssetType | 'all';
  source?: SourceOfTruth;
  category?: string;
  limit?: number;
}

export class KiCadUnifiedIndex {
  private static instance: KiCadUnifiedIndex | null = null;
  private entries: Map<string, UnifiedAssetEntry> = new Map();
  private isIndexed: boolean = false;

  constructor() {
    this.buildIndex();
  }

  public static getInstance(): KiCadUnifiedIndex {
    if (!KiCadUnifiedIndex.instance) {
      KiCadUnifiedIndex.instance = new KiCadUnifiedIndex();
    }
    return KiCadUnifiedIndex.instance;
  }

  /**
   * Builds the comprehensive index across all KiCad official asset categories
   */
  public buildIndex(): void {
    this.entries.clear();

    // 1. Index Official Symbols
    this.indexOfficialSymbols();

    // 2. Index Official Footprints
    this.indexOfficialFootprints();

    // 3. Index Official 3D Rendered Models
    this.indexOfficial3DModels();

    // 4. Index Official 3D Mechanical CAD Sources
    this.indexOfficial3DSources();

    // 5. Index Official Project Templates
    this.indexOfficialTemplates();

    // 6. Index Official Worksheet Templates
    this.indexOfficialWorksheets();

    this.isIndexed = true;
  }

  private indexOfficialSymbols(): void {
    const symbolsData: Array<{
      id: string;
      name: string;
      lib: string;
      prefix: string;
      pins: number;
      defaultFp: string;
      desc: string;
      keywords: string[];
    }> = [
      {
        id: 'sym_device_r',
        name: 'R',
        lib: 'Device',
        prefix: 'R',
        pins: 2,
        defaultFp: 'Resistor_SMD:R_0805_2012Metric',
        desc: 'Resistor (generic)',
        keywords: ['resistor', 'r', '10k', 'passive', 'smd', 'tht'],
      },
      {
        id: 'sym_device_c',
        name: 'C',
        lib: 'Device',
        prefix: 'C',
        pins: 2,
        defaultFp: 'Capacitor_SMD:C_0805_2012Metric',
        desc: 'Capacitor (unpolarized)',
        keywords: ['capacitor', 'c', '100nf', '10uf', 'passive', 'smd'],
      },
      {
        id: 'sym_device_c_polar',
        name: 'C_Polarized',
        lib: 'Device',
        prefix: 'C',
        pins: 2,
        defaultFp: 'Capacitor_THT:CP_Radial_D8.0mm_P3.50mm',
        desc: 'Polarized electrolytic capacitor',
        keywords: ['capacitor', 'polarized', 'electrolytic', 'cp'],
      },
      {
        id: 'sym_device_led',
        name: 'LED',
        lib: 'Device',
        prefix: 'D',
        pins: 2,
        defaultFp: 'LED_SMD:LED_0805_2012Metric',
        desc: 'Light emitting diode',
        keywords: ['led', 'diode', 'light', 'indicator'],
      },
      {
        id: 'sym_device_d',
        name: 'D_Schottky',
        lib: 'Device',
        prefix: 'D',
        pins: 2,
        defaultFp: 'Diode_SMD:D_SOD-123',
        desc: 'Schottky barrier diode (1N5819, B5819W)',
        keywords: ['diode', 'schottky', 'rectifier', '1n5819'],
      },
      {
        id: 'sym_mcu_stm32f401',
        name: 'STM32F401CEUx',
        lib: 'MCU_ST_STM32F4',
        prefix: 'U',
        pins: 48,
        defaultFp: 'Package_DFN_QFN:QFN-48-1EP_7x7mm_P0.5mm_EP5.6x5.6mm',
        desc: 'ARM Cortex-M4 MCU, 84MHz, 512KB Flash, UFQFPN-48',
        keywords: ['stm32', 'stm32f4', 'arm', 'cortex-m4', 'mcu', 'st'],
      },
      {
        id: 'sym_mcu_atmega328p',
        name: 'ATmega328P-AU',
        lib: 'MCU_Microchip_ATmega',
        prefix: 'U',
        pins: 32,
        defaultFp: 'Package_QFP:TQFP-32_7x7mm_P0.8mm',
        desc: 'AVR 8-bit RISC Microcontroller, 32KB Flash, TQFP-32',
        keywords: ['atmega', 'atmega328p', 'arduino', 'avr', 'mcu'],
      },
      {
        id: 'sym_mcu_esp32_wroom',
        name: 'ESP32-WROOM-32',
        lib: 'RF_Module',
        prefix: 'U',
        pins: 38,
        defaultFp: 'RF_Module:ESP32-WROOM-32',
        desc: 'Espressif Systems Wi-Fi & Bluetooth Dual-Mode Module',
        keywords: ['esp32', 'wroom', 'wifi', 'bluetooth', 'ble', 'rf'],
      },
      {
        id: 'sym_conn_usb_c',
        name: 'USB_C_Receptacle_USB2.0',
        lib: 'Connector',
        prefix: 'J',
        pins: 16,
        defaultFp: 'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12',
        desc: 'USB 2.0 Type-C 16-Pin Receptacle connector',
        keywords: ['usb', 'usb-c', 'type-c', 'connector', 'receptacle'],
      },
      {
        id: 'sym_reg_linear',
        name: 'AP2112K-3.3',
        lib: 'Regulator_Linear',
        prefix: 'U',
        pins: 5,
        defaultFp: 'Package_TO_SOT_SMD:SOT-23-5',
        desc: '600mA Low Dropout Linear Regulator, 3.3V Output',
        keywords: ['regulator', 'ldo', 'linear', '3.3v', 'ap2112k', 'power'],
      },
      {
        id: 'sym_switch_tact',
        name: 'SW_Push',
        lib: 'Switch',
        prefix: 'SW',
        pins: 2,
        defaultFp: 'Button_Switch_THT:SW_PUSH_6mm',
        desc: 'Tactile Push Button Switch',
        keywords: ['switch', 'push', 'button', 'tactile', 'reset'],
      },
    ];

    symbolsData.forEach((s) => {
      this.entries.set(s.id, {
        id: s.id,
        libraryName: s.lib,
        repositoryUrl: 'https://gitlab.com/kicad/libraries/kicad-symbols.git',
        repositoryType: 'symbol',
        version: '8.0.4',
        assetName: s.name,
        assetPath: `${s.lib}.kicad_sym/${s.name}`,
        assetType: 'symbol',
        category: s.lib,
        sourceOfTruth: 'official',
        readOnly: true,
        availabilityStatus: 'offline_available',
        description: s.desc,
        keywords: s.keywords,
        symbolInfo: {
          defaultPrefix: s.prefix,
          pinCount: s.pins,
          defaultFootprint: s.defaultFp,
        },
      });
    });
  }

  private indexOfficialFootprints(): void {
    KICAD_FOOTPRINT_INDEX.forEach((fp) => {
      const id = `fp_${fp.library}_${fp.name}`.toLowerCase();
      this.entries.set(id, {
        id,
        libraryName: fp.library,
        repositoryUrl: 'https://gitlab.com/kicad/libraries/kicad-footprints.git',
        repositoryType: 'footprint',
        version: '8.0.4',
        assetName: fp.name,
        assetPath: fp.path || `${fp.library}.pretty/${fp.name}.kicad_mod`,
        assetType: 'footprint',
        category: fp.library,
        sourceOfTruth: 'official',
        readOnly: true,
        availabilityStatus: 'offline_available',
        description: fp.description,
        keywords: [fp.name.toLowerCase(), fp.library.toLowerCase(), fp.packageType.toLowerCase(), ...fp.keywords],
        footprintInfo: {
          padCount: fp.padCount,
          isSMD: fp.isSMD,
          pitch: fp.pitch,
          dimensions: fp.dimensions ? { width: fp.dimensions.width, height: fp.dimensions.height } : undefined,
        },
      });
    });
  }

  private indexOfficial3DModels(): void {
    for (const [key, meta] of Object.entries(OFFICIAL_KICAD_3D_CATALOG)) {
      const id = `model3d_${key}`;
      this.entries.set(id, {
        id,
        libraryName: meta.library,
        repositoryUrl: 'https://gitlab.com/kicad/libraries/kicad-packages3D.git',
        repositoryType: 'packages3d',
        version: '8.0.4',
        assetName: meta.filename,
        assetPath: `${meta.library}/${meta.filename}`,
        assetType: 'model3d',
        category: meta.category,
        sourceOfTruth: 'official',
        readOnly: true,
        availabilityStatus: 'offline_available',
        description: meta.description,
        keywords: [meta.packageType.toLowerCase(), meta.category.toLowerCase(), meta.filename.toLowerCase()],
        model3DInfo: {
          format: meta.format,
          packageType: meta.packageType,
          dimensions: meta.dimensions,
        },
      });
    }
  }

  private indexOfficial3DSources(): void {
    for (const [key, src] of Object.entries(OFFICIAL_KICAD_3D_SOURCE_CATALOG)) {
      const id = `source3d_${key}`;
      this.entries.set(id, {
        id,
        libraryName: src.category,
        repositoryUrl: 'https://gitlab.com/kicad/libraries/kicad-packages3D-source.git',
        repositoryType: 'packages3d-source',
        version: '8.0.4',
        assetName: src.sourceFilename,
        assetPath: src.sourceRepoPath,
        assetType: 'source3d',
        category: src.category,
        sourceOfTruth: 'official',
        readOnly: true,
        availabilityStatus: 'offline_available',
        description: src.description,
        keywords: [src.packageType.toLowerCase(), src.generatorTool.toLowerCase(), src.sourceFilename.toLowerCase()],
        sourceModelInfo: {
          tool: src.generatorTool,
          format: src.sourceFormat,
          buildCommand: src.buildCommand,
          script: src.sourceFilename,
        },
      });
    }
  }

  private indexOfficialTemplates(): void {
    const templatesData: Array<{
      id: string;
      name: string;
      category: string;
      width: number;
      height: number;
      layers: number;
      connectors: number;
      desc: string;
      keywords: string[];
    }> = [
      {
        id: 'template_arduino_uno_shield',
        name: 'Arduino Uno Shield',
        category: 'Arduino',
        width: 68.6,
        height: 53.3,
        layers: 2,
        connectors: 4,
        desc: 'Official KiCad Arduino Uno R3 Shield Form Factor Template with mounting holes',
        keywords: ['arduino', 'uno', 'shield', 'template', 'atmega328p'],
      },
      {
        id: 'template_arduino_mega_shield',
        name: 'Arduino Mega 2560 Shield',
        category: 'Arduino',
        width: 101.6,
        height: 53.3,
        layers: 2,
        connectors: 6,
        desc: 'Official KiCad Arduino Mega 2560 Shield Template with extended digital pins',
        keywords: ['arduino', 'mega', '2560', 'shield', 'template'],
      },
      {
        id: 'template_raspberry_pi_hat',
        name: 'Raspberry Pi HAT',
        category: 'Raspberry Pi',
        width: 65.0,
        height: 56.0,
        layers: 2,
        connectors: 1,
        desc: 'Official Raspberry Pi 40-pin GPIO HAT Specification with 4x M2.5 mounting holes',
        keywords: ['raspberry', 'pi', 'rpi', 'hat', 'gpio', '40-pin'],
      },
      {
        id: 'template_raspberry_pi_pico',
        name: 'Raspberry Pi Pico Module',
        category: 'Raspberry Pi',
        width: 51.0,
        height: 21.0,
        layers: 2,
        connectors: 2,
        desc: 'Official RP2040 Raspberry Pi Pico Carrier Board Template',
        keywords: ['raspberry', 'pi', 'pico', 'rp2040', 'carrier'],
      },
      {
        id: 'template_stm32_nucleo_64',
        name: 'STM32 Nucleo-64 Extension',
        category: 'STMicroelectronics',
        width: 70.0,
        height: 64.0,
        layers: 2,
        connectors: 4,
        desc: 'STM32 Nucleo-64 Morpho and Arduino Uno V3 Compatible Shield Template',
        keywords: ['stm32', 'nucleo', 'morpho', 'st', 'cortex-m4'],
      },
      {
        id: 'template_esp32_devkit',
        name: 'ESP32 DevKitC Carrier',
        category: 'Espressif',
        width: 55.0,
        height: 28.0,
        layers: 2,
        connectors: 2,
        desc: 'ESP32-WROOM-32 38-Pin DevKitC Carrier Board Form Factor',
        keywords: ['esp32', 'devkit', 'wroom', 'carrier', 'wifi'],
      },
      {
        id: 'template_beaglebone_cape',
        name: 'BeagleBone Black Cape',
        category: 'BeagleBoard',
        width: 86.4,
        height: 54.6,
        layers: 2,
        connectors: 2,
        desc: 'BeagleBone Black Standard Cape Template with 2x46-Pin expansion headers',
        keywords: ['beaglebone', 'black', 'cape', 'ti', 'am335x'],
      },
      {
        id: 'template_eurocard_3u',
        name: 'Eurocard 3U Standard',
        category: 'Industrial',
        width: 100.0,
        height: 160.0,
        layers: 2,
        connectors: 1,
        desc: 'Standard 3U Eurocard DIN 41612 100x160mm Industrial Rack Card Template',
        keywords: ['eurocard', '3u', 'din41612', 'rack', 'industrial'],
      },
      {
        id: 'template_iot_node_50x50',
        name: 'IoT Sensor Node 50x50mm',
        category: 'Generic',
        width: 50.0,
        height: 50.0,
        layers: 2,
        connectors: 1,
        desc: 'Compact 50x50mm 2-layer IoT sensor node outline with M3 corner mounting holes',
        keywords: ['iot', 'node', 'sensor', '50x50', 'compact'],
      },
    ];

    templatesData.forEach((t) => {
      this.entries.set(t.id, {
        id: t.id,
        libraryName: 'kicad-templates',
        repositoryUrl: 'https://gitlab.com/kicad/libraries/kicad-templates.git',
        repositoryType: 'template',
        version: '8.0.4',
        assetName: t.name,
        assetPath: `${t.category}/${t.name}`,
        assetType: 'template',
        category: t.category,
        sourceOfTruth: 'official',
        readOnly: true,
        availabilityStatus: 'offline_available',
        description: t.desc,
        keywords: t.keywords,
        templateInfo: {
          boardDimensions: { width: t.width, height: t.height },
          layerCount: t.layers,
          connectorCount: t.connectors,
        },
      });
    });
  }

  private indexOfficialWorksheets(): void {
    const worksheets = [
      {
        id: 'wks_kicad_default_a4',
        name: 'KiCad Default A4 Landscape',
        path: 'worksheets/pagelayout_default.kicad_wks',
        desc: 'Official KiCad standard A4 landscape worksheet border with title block and revision table',
      },
      {
        id: 'wks_kicad_default_a3',
        name: 'KiCad Default A3 Engineering',
        path: 'worksheets/pagelayout_a3.kicad_wks',
        desc: 'Official KiCad standard A3 engineering drawing sheet layout',
      },
    ];

    worksheets.forEach((w) => {
      this.entries.set(w.id, {
        id: w.id,
        libraryName: 'kicad-worksheets',
        repositoryUrl: 'https://gitlab.com/kicad/libraries/kicad-templates.git',
        repositoryType: 'worksheet',
        version: '8.0.4',
        assetName: w.name,
        assetPath: w.path,
        assetType: 'worksheet',
        category: 'Worksheet',
        sourceOfTruth: 'official',
        readOnly: true,
        availabilityStatus: 'offline_available',
        description: w.desc,
        keywords: ['worksheet', 'titleblock', 'border', 'a4', 'a3'],
      });
    });
  }

  /**
   * Conforms to Requirement 11:
   * Unified multi-term search across Symbols, Footprints, 3D Models, 3D Sources, and Templates.
   */
  public searchUnified(query: string, options?: SearchOptions | UnifiedAssetType): UnifiedAssetEntry[] {
    const opts: SearchOptions = typeof options === 'string' ? { type: options } : options || {};
    const rawTokens = query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const typeFilter = opts.type && opts.type !== 'all' ? opts.type : undefined;
    const sourceFilter = opts.source;
    const catFilter = opts.category ? opts.category.toLowerCase() : undefined;
    const limit = opts.limit ?? 100;

    const results: Array<{ entry: UnifiedAssetEntry; score: number }> = [];

    for (const entry of this.entries.values()) {
      if (typeFilter && entry.assetType !== typeFilter) continue;
      if (sourceFilter && entry.sourceOfTruth !== sourceFilter) continue;
      if (catFilter && entry.category.toLowerCase() !== catFilter) continue;

      if (rawTokens.length === 0) {
        results.push({ entry, score: 1 });
        continue;
      }

      // Multi-term relevance scoring
      let score = 0;
      let matchedTokens = 0;

      const nameLower = entry.assetName.toLowerCase();
      const libLower = entry.libraryName.toLowerCase();
      const descLower = entry.description.toLowerCase();
      const keywords = entry.keywords;

      for (const token of rawTokens) {
        let tokenMatched = false;
        if (nameLower === token) {
          score += 100;
          tokenMatched = true;
        } else if (nameLower.startsWith(token)) {
          score += 50;
          tokenMatched = true;
        } else if (nameLower.includes(token)) {
          score += 25;
          tokenMatched = true;
        }

        if (keywords.some((k) => k === token)) {
          score += 30;
          tokenMatched = true;
        } else if (keywords.some((k) => k.includes(token))) {
          score += 15;
          tokenMatched = true;
        }

        if (descLower.includes(token)) {
          score += 10;
          tokenMatched = true;
        }

        if (libLower.includes(token)) {
          score += 5;
          tokenMatched = true;
        }

        if (tokenMatched) matchedTokens++;
      }

      if (matchedTokens === rawTokens.length) {
        results.push({ entry, score });
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit).map((r) => r.entry);
  }

  public getEntry(id: string): UnifiedAssetEntry | undefined {
    return this.entries.get(id.toLowerCase().trim());
  }

  public getAllEntries(): UnifiedAssetEntry[] {
    return Array.from(this.entries.values());
  }

  public size(): number {
    return this.entries.size;
  }

  public getTotalCount(): number {
    return this.entries.size;
  }

  public getCountByType(type: UnifiedAssetType): number {
    let count = 0;
    for (const entry of this.entries.values()) {
      if (entry.assetType === type) count++;
    }
    return count;
  }
}

export const kicadUnifiedIndex = KiCadUnifiedIndex.getInstance();
