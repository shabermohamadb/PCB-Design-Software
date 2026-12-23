/**
 * Packs a working set of official KiCad footprints into the application.
 *
 * The full library (about 15,000 files) lives in Kicad/kicad-footprints-master and cannot be read
 * from a browser or a packaged desktop app. This script copies the common parts below, unchanged
 * apart from whitespace, into src/services/kicad/generated/footprintBundle.json. Any other footprint
 * can be imported from its .kicad_mod file in the library manager.
 *
 * Run `npm run build:footprints` after changing the selection or updating the KiCad library.
 * The footprints are licensed CC-BY-SA 4.0 with the KiCad design exception, see Kicad/kicad-footprints-master/LICENSE.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = path.join(root, 'Kicad/kicad-footprints-master');
const target = path.join(root, 'src/services/kicad/generated/footprintBundle.json');

/** Library → patterns of footprint names to include */
const SELECTION = {
  Resistor_SMD: [/^R_(0402_1005|0603_1608|0805_2012|1206_3216|1210_3225|2010_5025|2512_6332)Metric$/],
  Resistor_THT: [/^R_Axial_DIN0204_L3\.6mm_D1\.6mm_P5\.08mm_Horizontal$/, /^R_Axial_DIN0207_L6\.3mm_D2\.5mm_P(7\.62|10\.16)mm_Horizontal$/, /^R_Axial_DIN0309_L9\.0mm_D3\.2mm_P12\.70mm_Horizontal$/],
  Capacitor_SMD: [/^C_(0402_1005|0603_1608|0805_2012|1206_3216|1210_3225)Metric$/, /^CP_Elec_(4x5\.4|5x5\.4|6\.3x5\.4|6\.3x7\.7|8x10|8x10\.5|10x10)$/],
  Capacitor_THT: [/^CP_Radial_D(5\.0mm_P2\.00|5\.0mm_P2\.50|6\.3mm_P2\.50|8\.0mm_P3\.50|10\.0mm_P5\.00)mm$/, /^C_Disc_D5\.0mm_W2\.5mm_P(2\.50|5\.00)mm$/],
  Capacitor_Tantalum_SMD: [/^CP_EIA-(3216-18_Kemet-A|3528-21_Kemet-B|6032-28_Kemet-C|7343-31_Kemet-D)$/],
  Inductor_SMD: [/^L_(0402_1005|0603_1608|0805_2012|1206_3216|1210_3225)Metric$/, /^L_12x12mm_H8mm$/],
  Diode_SMD: [/^D_(SOD-123|SOD-123F|SOD-323|SOD-523|SMA|SMB|SMC|MiniMELF)$/],
  Diode_THT: [/^D_DO-35_SOD27_P7\.62mm_Horizontal$/, /^D_DO-41_SOD81_P10\.16mm_Horizontal$/],
  LED_SMD: [/^LED_(0402_1005|0603_1608|0805_2012|1206_3216)Metric$/, /^LED_WS2812B_PLCC4_5\.0x5\.0mm_P3\.2mm$/],
  LED_THT: [/^LED_D(3|5)\.0mm$/],
  Package_TO_SOT_SMD: [/^SOT-23(-3|-5|-6|-8)?$/, /^SOT-(223-3_TabPin2|223|89-3|323_SC-70|363_SC-70-6)$/, /^TO-(252-2|252-3_TabPin2|263-2|263-3_TabPin2)$/],
  Package_TO_SOT_THT: [/^TO-92(_Inline|_Wide)?$/, /^TO-220-(3|5)_Vertical$/, /^TO-220-3_Horizontal_TabDown$/, /^TO-247-3_Vertical$/],
  Package_SO: [
    /^SOIC-(8_3\.9x4\.9|8_5\.3x5\.3|14_3\.9x8\.7|16_3\.9x9\.9|16W_7\.5x10\.3|18W_7\.5x11\.6|20W_7\.5x12\.8|24W_7\.5x15\.4|28W_7\.5x17\.9)mm_P1\.27mm$/,
    /^SOIC-8-1EP_3\.9x4\.9mm_P1\.27mm_EP2\.41x3\.3mm$/,
    /^TSSOP-(8_4\.4x3|14_4\.4x5|16_4\.4x5|20_4\.4x6\.5|24_4\.4x7\.8|28_4\.4x9\.7)mm_P0\.65mm$/,
    /^SSOP-(20_5\.3x7\.2|28_5\.3x10\.2)mm_P0\.65mm$/,
    /^MSOP-(8_3x3mm_P0\.65|10_3x3mm_P0\.5)mm$/,
  ],
  Package_DIP: [/^DIP-(4|6|8|14|16|18|20)_W7\.62mm$/, /^DIP-28_W(7\.62|15\.24)mm$/, /^DIP-(24|40)_W15\.24mm$/],
  Package_QFP: [/^LQFP-(32_7x7mm_P0\.8|44_10x10mm_P0\.8|48_7x7mm_P0\.5|64_10x10mm_P0\.5|100_14x14mm_P0\.5|144_20x20mm_P0\.5)mm$/, /^TQFP-(32_7x7mm_P0\.8|44_10x10mm_P0\.8|64_14x14mm_P0\.8|100_14x14mm_P0\.5)mm$/],
  Package_DFN_QFN: [
    /^QFN-(16-1EP_3x3mm_P0\.5mm_EP1\.7x1\.7|20-1EP_4x4mm_P0\.5mm_EP2\.5x2\.5|24-1EP_4x4mm_P0\.5mm_EP2\.6x2\.6|28-1EP_5x5mm_P0\.5mm_EP3\.35x3\.35|32-1EP_5x5mm_P0\.5mm_EP3\.1x3\.1|48-1EP_7x7mm_P0\.5mm_EP5\.6x5\.6|56-1EP_7x7mm_P0\.4mm_EP3\.2x3\.2)mm$/,
    /^DFN-8-1EP_(2x2mm_P0\.5mm_EP0\.9x1\.6|3x3mm_P0\.65mm_EP1\.55x2\.4)mm$/,
  ],
  Sensor_Humidity: [/^Sensirion_DFN-8-1EP_2\.5x2\.5mm_P0\.5mm_EP1\.1x1\.7mm$/],
  Connector_USB: [
    /^USB_C_Receptacle_(HRO_TYPE-C-31-M-12|Amphenol_12401548E4-2A|GCT_USB4105-xx-A_16P_TopMnt_Horizontal)$/,
    /^USB_Micro-B_(Molex_47346-0001|Molex-105017-0001)$/,
    /^USB_A_Molex_67643_Horizontal$/,
    /^USB_B_OST_USB-B1HSxx_Horizontal$/,
  ],
  'Connector_PinHeader_2.54mm': [/^PinHeader_1x(0[1-9]|1[0-9]|20)_P2\.54mm_Vertical$/, /^PinHeader_2x(0[2-9]|1[0-9]|20)_P2\.54mm_Vertical$/],
  'Connector_PinHeader_1.27mm': [/^PinHeader_2x05_P1\.27mm_Vertical_SMD$/],
  'Connector_PinSocket_2.54mm': [/^PinSocket_1x(0[2-9]|1[0-9]|20)_P2\.54mm_Vertical$/],
  Connector_JST: [/^JST_PH_B[2-6]B-PH-K_1x0[2-6]_P2\.00mm_Vertical$/, /^JST_XH_B[2-6]B-XH-A_1x0[2-6]_P2\.50mm_Vertical$/, /^JST_SH_SM04B-SRSS-TB_1x04-1MP_P1\.00mm_Horizontal$/],
  Connector_BarrelJack: [/^BarrelJack_Horizontal$/],
  TerminalBlock_Phoenix: [/^TerminalBlock_Phoenix_MKDS-1,5-[2-4]-5\.08_1x0[2-4]_P5\.08mm_Horizontal$/],
  Button_Switch_SMD: [/^SW_Push_1TS009xxxx-xxxx-xxxx_6x6x5mm$/, /^SW_SPST_B3S-1000$/],
  Button_Switch_THT: [/^SW_PUSH_6mm(_H5mm)?$/],
  Crystal: [/^Crystal_SMD_(3225-4Pin_3\.2x2\.5|5032-2Pin_5\.0x3\.2|3215-2Pin_3\.2x1\.5)mm$/, /^Crystal_HC49-4H_Vertical$/],
  Fuse: [/^Fuse_(0603_1608|0805_2012|1206_3216|1812_4532)Metric$/, /^Fuseholder_Clip-5x20mm_Littelfuse_111_Inline_P20\.00x5\.00mm_D1\.05mm_Horizontal$/],
  RF_Module: [/^ESP32-WROOM-32(E|D)?$/, /^ESP-12E$/, /^ESP32-S3-WROOM-1$/],
  MountingHole: [/^MountingHole_(2\.2mm_M2|2\.7mm_M2\.5|3\.2mm_M3|4\.3mm_M4)$/],
  TestPoint: [/^TestPoint_Pad_D1\.(0|5)mm$/],
};

/** Drops whitespace and version-control ids that carry no footprint data */
function compact(text) {
  const strings = [];
  return text
    .replace(/"(?:[^"\\]|\\.)*"/g, (s) => `\u0001${strings.push(s) - 1}\u0001`)
    .replace(/\((?:uuid|tstamp|tedit)\s+[^()]*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?([()]) ?/g, '$1')
    .replace(/\u0001(\d+)\u0001/g, (_, i) => strings[Number(i)]);
}

/** Search metadata, so that the library can be browsed without parsing every footprint */
function describe(id, text) {
  const [library, name] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
  const quoted = (key) => (new RegExp(`\\(${key}\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(text) || [, ''])[1].replace(/\\"/g, '"');
  const numbers = new Set([...text.matchAll(/\(pad "([^"]+)"/g)].map((m) => m[1]));
  const pitch = /_P(\d+(?:\.\d+)?)/.exec(name);
  const metric = /_(\d{4})_\d{4}Metric/.exec(name);
  const family = /^((?:[A-Z]+-)?[A-Z]+-?\d+(?:-\d+)?|SM[ABC]|MiniMELF|[A-Za-z]+)/.exec(name.replace(/^(D|C|CP|LED|L|R|SW)_/, ''));
  return {
    id,
    name,
    library,
    description: quoted('descr') || name,
    keywords: quoted('tags').split(/\s+/).filter(Boolean),
    padCount: numbers.size,
    isSMD: /\(attr[^()]*\bsmd\b/.test(text),
    packageType: metric ? metric[1] : family ? family[1] : name,
    ...(pitch ? { pitch: Number(pitch[1]) } : {}),
    path: `${library}.pretty/${name}.kicad_mod`,
  };
}

const footprints = {};
for (const [library, patterns] of Object.entries(SELECTION)) {
  const dir = path.join(source, `${library}.pretty`);
  const names = fs.readdirSync(dir).filter((f) => f.endsWith('.kicad_mod')).map((f) => f.slice(0, -'.kicad_mod'.length));
  for (const pattern of patterns) {
    const matches = names.filter((n) => pattern.test(n)).sort();
    if (matches.length === 0) throw new Error(`No footprint in ${library} matches ${pattern}`);
    for (const name of matches) footprints[`${library}:${name}`] = compact(fs.readFileSync(path.join(dir, `${name}.kicad_mod`), 'utf8'));
  }
}

fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, `${JSON.stringify({ source: 'KiCad footprint libraries, CC-BY-SA 4.0 with design exception, https://gitlab.com/kicad/libraries/kicad-footprints', index: Object.entries(footprints).map(([id, text]) => describe(id, text)), footprints }, null, 1)}\n`);
console.log(`Bundled ${Object.keys(footprints).length} footprints, ${(fs.statSync(target).size / 1024).toFixed(0)} kB`);
