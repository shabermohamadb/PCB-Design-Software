/**
 * FloZ EDA — Official KiCad 3D Model Source Index
 * Repository: https://gitlab.com/kicad/libraries/kicad-packages3D-source.git
 *
 * Catalogs mechanical CAD source files (FreeCAD .FCStd, OpenSCAD .scad, CadQuery/StepUp Python scripts)
 * used to generate official KiCad 3D models.
 *
 * Strict EDA Policy: Source files are mechanical blueprints, NEVER to be treated directly as rendered meshes.
 */

export type KiCad3DSourceFormat = 'FCStd' | 'scad' | 'py' | 'stepup' | 'none';

export type KiCad3DGeneratorTool = 'CadQuery' | 'FreeCAD' | 'OpenSCAD' | 'StepUp' | 'Custom';

export interface KiCad3DSourceEntry {
  id: string; // lookup key, e.g. 'r_0805_2012metric'
  packageType: string; // '0805', 'SOIC-8', 'LQFP-48', etc.
  category: string; // 'Resistor_SMD', 'Package_SO', etc.
  sourceFilename: string; // e.g. 'cq_chip_resistor.py', 'usb_c_receptacle.FCStd'
  sourceRepoPath: string; // relative path within kicad-packages3D-source repo
  sourceFormat: KiCad3DSourceFormat;
  generatorTool: KiCad3DGeneratorTool;
  targetModelFilename: string; // e.g. 'R_0805_2012Metric.step'
  buildCommand?: string; // command or script invocation
  hasRenderedModel: boolean; // true if kicad-packages3D has rendered model
  description: string;
}

/**
 * Authoritative index of official KiCad 3D model sources in kicad-packages3D-source
 */
export const OFFICIAL_KICAD_3D_SOURCE_CATALOG: Record<string, KiCad3DSourceEntry> = {
  // --- Resistors SMD (CadQuery Parametric Python Generators) ---
  'r_0805_2012metric': {
    id: 'r_0805_2012metric',
    packageType: '0805',
    category: 'Resistor_SMD',
    sourceFilename: 'cq_chip_resistor.py',
    sourceRepoPath: 'Resistor_SMD/cq_models/cq_chip_resistor.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'R_0805_2012Metric.step',
    buildCommand: 'python cq_chip_resistor.py --size 0805 --metric 2012 --export-step --export-wrl',
    hasRenderedModel: true,
    description: 'CadQuery parametric generator for SMD 0805 chip resistor',
  },
  'r_0603_1608metric': {
    id: 'r_0603_1608metric',
    packageType: '0603',
    category: 'Resistor_SMD',
    sourceFilename: 'cq_chip_resistor.py',
    sourceRepoPath: 'Resistor_SMD/cq_models/cq_chip_resistor.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'R_0603_1608Metric.step',
    buildCommand: 'python cq_chip_resistor.py --size 0603 --metric 1608 --export-step --export-wrl',
    hasRenderedModel: true,
    description: 'CadQuery parametric generator for SMD 0603 chip resistor',
  },
  'r_0402_1005metric': {
    id: 'r_0402_1005metric',
    packageType: '0402',
    category: 'Resistor_SMD',
    sourceFilename: 'cq_chip_resistor.py',
    sourceRepoPath: 'Resistor_SMD/cq_models/cq_chip_resistor.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'R_0402_1005Metric.step',
    buildCommand: 'python cq_chip_resistor.py --size 0402 --metric 1005 --export-step --export-wrl',
    hasRenderedModel: true,
    description: 'CadQuery parametric generator for SMD 0402 chip resistor',
  },
  'r_1206_3216metric': {
    id: 'r_1206_3216metric',
    packageType: '1206',
    category: 'Resistor_SMD',
    sourceFilename: 'cq_chip_resistor.py',
    sourceRepoPath: 'Resistor_SMD/cq_models/cq_chip_resistor.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'R_1206_3216Metric.step',
    buildCommand: 'python cq_chip_resistor.py --size 1206 --metric 3216 --export-step --export-wrl',
    hasRenderedModel: true,
    description: 'CadQuery parametric generator for SMD 1206 chip resistor',
  },

  // --- Resistors THT (CadQuery Axial Generator) ---
  'r_axial_din0207_l6.3mm_d2.5mm_p10.16mm_horizontal': {
    id: 'r_axial_din0207_l6.3mm_d2.5mm_p10.16mm_horizontal',
    packageType: 'DIN0207',
    category: 'Resistor_THT',
    sourceFilename: 'cq_axial_resistor.py',
    sourceRepoPath: 'Resistor_THT/cq_axial_resistor.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal.step',
    buildCommand: 'python cq_axial_resistor.py --din 0207 --pitch 10.16 --export-step',
    hasRenderedModel: true,
    description: 'CadQuery parametric model for DIN0207 axial resistor',
  },

  // --- Capacitors SMD & THT ---
  'c_0805_2012metric': {
    id: 'c_0805_2012metric',
    packageType: '0805',
    category: 'Capacitor_SMD',
    sourceFilename: 'cq_chip_capacitor.py',
    sourceRepoPath: 'Capacitor_SMD/cq_models/cq_chip_capacitor.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'C_0805_2012Metric.step',
    buildCommand: 'python cq_chip_capacitor.py --size 0805 --metric 2012 --export-step',
    hasRenderedModel: true,
    description: 'CadQuery generator for MLCC 0805 chip capacitor',
  },
  'c_0603_1608metric': {
    id: 'c_0603_1608metric',
    packageType: '0603',
    category: 'Capacitor_SMD',
    sourceFilename: 'cq_chip_capacitor.py',
    sourceRepoPath: 'Capacitor_SMD/cq_models/cq_chip_capacitor.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'C_0603_1608Metric.step',
    buildCommand: 'python cq_chip_capacitor.py --size 0603 --metric 1608 --export-step',
    hasRenderedModel: true,
    description: 'CadQuery generator for MLCC 0603 chip capacitor',
  },
  'cp_radial_d8.0mm_p3.50mm': {
    id: 'cp_radial_d8.0mm_p3.50mm',
    packageType: 'Radial_D8',
    category: 'Capacitor_THT',
    sourceFilename: 'radial_can_cap.FCStd',
    sourceRepoPath: 'Capacitor_THT/radial_can_cap.FCStd',
    sourceFormat: 'FCStd',
    generatorTool: 'FreeCAD',
    targetModelFilename: 'CP_Radial_D8.0mm_P3.50mm.step',
    buildCommand: 'freecadcmd export_step.py --file radial_can_cap.FCStd --diameter 8.0 --pitch 3.5',
    hasRenderedModel: true,
    description: 'FreeCAD mechanical source for aluminum radial electrolytic can',
  },

  // --- Diodes & LEDs ---
  'd_sma': {
    id: 'd_sma',
    packageType: 'SMA',
    category: 'Diode_SMD',
    sourceFilename: 'cq_diode_smd.py',
    sourceRepoPath: 'Diode_SMD/cq_diode_smd.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'D_SMA.step',
    buildCommand: 'python cq_diode_smd.py --package SMA --export-step',
    hasRenderedModel: true,
    description: 'CadQuery model for DO-214AC (SMA) diode',
  },
  'd_do-41_sod81_p10.16mm_horizontal': {
    id: 'd_do-41_sod81_p10.16mm_horizontal',
    packageType: 'DO-41',
    category: 'Diode_THT',
    sourceFilename: 'cq_diode_tht.py',
    sourceRepoPath: 'Diode_THT/cq_diode_tht.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'D_DO-41_SOD81_P10.16mm_Horizontal.step',
    buildCommand: 'python cq_diode_tht.py --package DO-41 --pitch 10.16 --export-step',
    hasRenderedModel: true,
    description: 'CadQuery parametric generator for DO-41 axial diode',
  },
  'led_0805_2012metric': {
    id: 'led_0805_2012metric',
    packageType: 'LED_0805',
    category: 'LED_SMD',
    sourceFilename: 'cq_led_chip.py',
    sourceRepoPath: 'LED_SMD/cq_led_chip.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'LED_0805_2012Metric.step',
    buildCommand: 'python cq_led_chip.py --size 0805 --export-step',
    hasRenderedModel: true,
    description: 'CadQuery generator for SMD 0805 LED indicator',
  },

  // --- Transistors & Regulators ---
  'sot-23': {
    id: 'sot-23',
    packageType: 'SOT-23',
    category: 'Package_TO_SOT_SMD',
    sourceFilename: 'cq_sot.py',
    sourceRepoPath: 'Package_TO_SOT_SMD/cq_sot.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'SOT-23.step',
    buildCommand: 'python cq_sot.py --package SOT-23 --pins 3 --export-step',
    hasRenderedModel: true,
    description: 'CadQuery generator for SOT-23 transistor package',
  },
  'sot-23-5': {
    id: 'sot-23-5',
    packageType: 'SOT-23-5',
    category: 'Package_TO_SOT_SMD',
    sourceFilename: 'cq_sot.py',
    sourceRepoPath: 'Package_TO_SOT_SMD/cq_sot.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'SOT-23-5.step',
    buildCommand: 'python cq_sot.py --package SOT-23 --pins 5 --export-step',
    hasRenderedModel: true,
    description: 'CadQuery generator for SOT-23-5 voltage regulator package',
  },
  'sot-223-3_tabpin2': {
    id: 'sot-223-3_tabpin2',
    packageType: 'SOT-223',
    category: 'Package_TO_SOT_SMD',
    sourceFilename: 'cq_sot223.py',
    sourceRepoPath: 'Package_TO_SOT_SMD/cq_sot223.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'SOT-223-3_TabPin2.step',
    buildCommand: 'python cq_sot223.py --export-step',
    hasRenderedModel: true,
    description: 'CadQuery model for SOT-223 tab package',
  },

  // --- Integrated Circuits (SOIC, DIP, QFP, QFN) ---
  'soic-8_3.9x4.9mm_p1.27mm': {
    id: 'soic-8_3.9x4.9mm_p1.27mm',
    packageType: 'SOIC-8',
    category: 'Package_SO',
    sourceFilename: 'cq_soic.py',
    sourceRepoPath: 'Package_SO/cq_soic.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'SOIC-8_3.9x4.9mm_P1.27mm.step',
    buildCommand: 'python cq_soic.py --pins 8 --width 3.9 --length 4.9 --pitch 1.27 --export-step',
    hasRenderedModel: true,
    description: 'CadQuery parametric generator for SOIC-8 IC package',
  },
  'dip-8_w7.62mm': {
    id: 'dip-8_w7.62mm',
    packageType: 'DIP-8',
    category: 'Package_DIP',
    sourceFilename: 'cq_dip.py',
    sourceRepoPath: 'Package_DIP/cq_dip.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'DIP-8_W7.62mm.step',
    buildCommand: 'python cq_dip.py --pins 8 --width 7.62 --export-step',
    hasRenderedModel: true,
    description: 'CadQuery parametric model for Dual In-line Package DIP-8',
  },
  'lqfp-48_7x7mm_p0.5mm': {
    id: 'lqfp-48_7x7mm_p0.5mm',
    packageType: 'LQFP-48',
    category: 'Package_QFP',
    sourceFilename: 'cq_qfp.py',
    sourceRepoPath: 'Package_QFP/cq_qfp.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'LQFP-48_7x7mm_P0.5mm.step',
    buildCommand: 'python cq_qfp.py --pins 48 --size 7.0 --pitch 0.5 --export-step',
    hasRenderedModel: true,
    description: 'CadQuery model for Quad Flat Package LQFP-48 7x7mm',
  },

  // --- Connectors & Modules ---
  'usb_c_receptacle_hro_type-c-31-m-12': {
    id: 'usb_c_receptacle_hro_type-c-31-m-12',
    packageType: 'USB-C',
    category: 'Connector_USB',
    sourceFilename: 'usb_c_receptacle_hro.FCStd',
    sourceRepoPath: 'Connector_USB/usb_c_receptacle_hro.FCStd',
    sourceFormat: 'FCStd',
    generatorTool: 'FreeCAD',
    targetModelFilename: 'USB_C_Receptacle_HRO_TYPE-C-31-M-12.step',
    buildCommand: 'freecadcmd kicad_stepup_export.py --input usb_c_receptacle_hro.FCStd',
    hasRenderedModel: true,
    description: 'FreeCAD native mechanical model for HRO USB Type-C connector',
  },
  'pinheader_1x04_p2.54mm_vertical': {
    id: 'pinheader_1x04_p2.54mm_vertical',
    packageType: 'PinHeader_1x04',
    category: 'Connector_PinHeader_2.54mm',
    sourceFilename: 'pin_header_2.54mm.scad',
    sourceRepoPath: 'Connector_PinHeader_2.54mm/pin_header_2.54mm.scad',
    sourceFormat: 'scad',
    generatorTool: 'OpenSCAD',
    targetModelFilename: 'PinHeader_1x04_P2.54mm_Vertical.step',
    buildCommand: 'openscad -o PinHeader_1x04.csg -D "rows=1" -D "cols=4" pin_header_2.54mm.scad',
    hasRenderedModel: true,
    description: 'OpenSCAD parametric script for 2.54mm pin headers',
  },
  'esp32-wroom-32': {
    id: 'esp32-wroom-32',
    packageType: 'ESP32-WROOM-32',
    category: 'RF_Module',
    sourceFilename: 'esp32_wroom_32.FCStd',
    sourceRepoPath: 'RF_Module/esp32_wroom_32.FCStd',
    sourceFormat: 'FCStd',
    generatorTool: 'FreeCAD',
    targetModelFilename: 'ESP32-WROOM-32.step',
    buildCommand: 'freecadcmd kicad_stepup_export.py --input esp32_wroom_32.FCStd',
    hasRenderedModel: true,
    description: 'FreeCAD mechanical source for ESP32-WROOM-32 Wi-Fi module',
  },
  'sw_push_6mm': {
    id: 'sw_push_6mm',
    packageType: 'SW_PUSH_6mm',
    category: 'Button_Switch_THT',
    sourceFilename: 'sw_tactile_6mm.FCStd',
    sourceRepoPath: 'Button_Switch_THT/sw_tactile_6mm.FCStd',
    sourceFormat: 'FCStd',
    generatorTool: 'FreeCAD',
    targetModelFilename: 'SW_PUSH_6mm.step',
    buildCommand: 'freecadcmd kicad_stepup_export.py --input sw_tactile_6mm.FCStd',
    hasRenderedModel: true,
    description: 'FreeCAD model for 6x6mm tactile push switch',
  },

  // =========================================================================
  // SOURCE-ONLY PACKAGES (Source Available, but Rendered Model Missing)
  // Per Requirement 8: Mark model as "Source Available / Model Missing" (Zero fake models!)
  // =========================================================================
  'package_dfn_qfn:wson-8_6x5mm_p1.27mm': {
    id: 'wson-8_6x5mm_p1.27mm',
    packageType: 'WSON-8',
    category: 'Package_DFN_QFN',
    sourceFilename: 'cq_wson8.py',
    sourceRepoPath: 'Package_DFN_QFN/cq_wson8.py',
    sourceFormat: 'py',
    generatorTool: 'CadQuery',
    targetModelFilename: 'WSON-8_6x5mm_P1.27mm.step',
    buildCommand: 'python cq_wson8.py --length 6.0 --width 5.0 --pitch 1.27 --export-step',
    hasRenderedModel: false, // Rendered model missing!
    description: 'CadQuery generator for WSON-8 package (source available, rendered model missing)',
  },
  'sensor_optical:as7262': {
    id: 'as7262',
    packageType: 'AS7262',
    category: 'Sensor_Optical',
    sourceFilename: 'sensor_as7262.FCStd',
    sourceRepoPath: 'Sensor_Optical/sensor_as7262.FCStd',
    sourceFormat: 'FCStd',
    generatorTool: 'FreeCAD',
    targetModelFilename: 'AS7262.step',
    buildCommand: 'freecadcmd export_step.py --file sensor_as7262.FCStd',
    hasRenderedModel: false, // Rendered model missing!
    description: 'FreeCAD source for AS7262 spectral sensor (source available, rendered model missing)',
  },
  'inductor_tht:l_toroid_vertical_d16mm': {
    id: 'l_toroid_vertical_d16mm',
    packageType: 'Toroid_D16',
    category: 'Inductor_THT',
    sourceFilename: 'inductor_toroid.scad',
    sourceRepoPath: 'Inductor_THT/inductor_toroid.scad',
    sourceFormat: 'scad',
    generatorTool: 'OpenSCAD',
    targetModelFilename: 'L_Toroid_Vertical_D16mm.step',
    buildCommand: 'openscad -o L_Toroid_Vertical_D16mm.csg inductor_toroid.scad',
    hasRenderedModel: false, // Rendered model missing!
    description: 'OpenSCAD parametric source for vertical toroid inductor (source available, rendered model missing)',
  },
};

export class KiCad3DSourceIndex {
  private static instance: KiCad3DSourceIndex | null = null;
  private catalog = OFFICIAL_KICAD_3D_SOURCE_CATALOG;

  public static getInstance(): KiCad3DSourceIndex {
    if (!KiCad3DSourceIndex.instance) {
      KiCad3DSourceIndex.instance = new KiCad3DSourceIndex();
    }
    return KiCad3DSourceIndex.instance;
  }

  /**
   * Look up source entry by normalized catalog key
   */
  public getSourceEntry(key: string): KiCad3DSourceEntry | undefined {
    if (!key) return undefined;
    const cleanKey = key.trim().toLowerCase();

    // 1. Direct key match
    if (this.catalog[cleanKey]) {
      return this.catalog[cleanKey];
    }

    // 2. Strip library prefix if present
    const colonIdx = cleanKey.lastIndexOf(':');
    if (colonIdx >= 0) {
      const bareKey = cleanKey.slice(colonIdx + 1);
      if (this.catalog[bareKey]) {
        return this.catalog[bareKey];
      }
    }

    // 3. Search by target model filename or package type
    const entries = Object.values(this.catalog);
    return entries.find(
      (e) =>
        e.id === cleanKey ||
        e.packageType.toLowerCase() === cleanKey ||
        e.targetModelFilename.toLowerCase().includes(cleanKey)
    );
  }

  /**
   * Returns all indexed source entries
   */
  public getAllSources(): KiCad3DSourceEntry[] {
    return Object.values(this.catalog);
  }
}

export const kicad3DSourceIndex = KiCad3DSourceIndex.getInstance();
