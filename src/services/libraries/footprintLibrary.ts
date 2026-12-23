/**
 * FLOZ ECA - Footprint library
 *
 * Every footprint comes from the official KiCad library data that is packed with the application
 * (see scripts/build/bundle-footprints.mjs), or from a .kicad_mod file the user imported (see libraryRegistry.ts).
 */

import { FootprintDefinition } from '../../core/types';
import { kicadLibraryManager } from '../kicad/kicadLibraryManager';

/** Footprints offered first in pickers: the usual package for each built-in symbol */
const COMMON_FOOTPRINT_IDS = [
  'Resistor_SMD:R_0805_2012Metric',
  'Capacitor_SMD:C_0805_2012Metric',
  'Resistor_SMD:R_0603_1608Metric',
  'LED_SMD:LED_0805_2012Metric',
  'Package_TO_SOT_SMD:SOT-23-5',
  'Package_QFP:LQFP-48_7x7mm_P0.5mm',
  'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12',
  'Package_DIP:DIP-8_W7.62mm',
  'Package_DIP:DIP-14_W7.62mm',
  'Package_DIP:DIP-16_W7.62mm',
  'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm',
  'Package_SO:SOIC-16_3.9x9.9mm_P1.27mm',
  'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical',
  'Fuse:Fuse_1206_3216Metric',
  'Diode_SMD:D_SOD-123',
  'Capacitor_SMD:CP_Elec_6.3x5.4',
  'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical',
  'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal',
  'Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal',
  'Capacitor_THT:CP_Radial_D6.3mm_P2.50mm',
  'Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm',
  'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal',
  'LED_THT:LED_D5.0mm',
  'Fuse:Fuseholder_Clip-5x20mm_Littelfuse_111_Inline_P20.00x5.00mm_D1.05mm_Horizontal',
  'RF_Module:ESP32-WROOM-32',
  'Button_Switch_SMD:SW_Push_1TS009xxxx-xxxx-xxxx_6x6x5mm',
];

export const BUILTIN_FOOTPRINTS: FootprintDefinition[] = COMMON_FOOTPRINT_IDS.map((id) => {
  const footprint = kicadLibraryManager.getFootprint(id);
  if (!footprint) throw new Error(`Footprint '${id}' is missing from the bundled library. Run "npm run build:footprints".`);
  return footprint;
});

export const footprintLibrary = {
  getAllFootprints: (): FootprintDefinition[] => BUILTIN_FOOTPRINTS,
  /** Finds a footprint by library id or plain name, including imported ones and names used by older projects */
  getFootprint: (idOrName?: string): FootprintDefinition | undefined => kicadLibraryManager.getFootprint(idOrName),
};
