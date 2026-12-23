/**
 * Packs the official KiCad 3D models of the bundled footprints into public/models.
 *
 *   node scripts/build/bundle-models.mjs <folder with the KiCad models>
 *
 * The folder holds the files of https://gitlab.com/kicad/libraries/kicad-packages3D in their
 * library folders, for example Resistor_SMD.3dshapes/R_0805_2012Metric.wrl. A .wrl file is used
 * where there is one. A .step file needs the package occt-import-js, which is only used here:
 *   npm install --no-save occt-import-js
 *
 * Every model becomes one small binary file (see src/features/3d-viewer/modelFile.ts): the triangles
 * of the original at their original size, in millimetres, with the colours of the original.
 *
 * The models are licensed CC-BY-SA 4.0 with the KiCad design exception, see public/models/LICENSE.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { VRMLLoader } from 'three/examples/jsm/loaders/VRMLLoader.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = process.argv[2];
const target = path.join(root, 'public/models');
if (!source || !fs.existsSync(source)) {
  console.error('Usage: node scripts/build/bundle-models.mjs <folder with the KiCad models>');
  process.exit(1);
}

/** KiCad reads VRML files in tenths of an inch */
const VRML_UNIT_MM = 2.54;

/** Same body and origin as a modelled part. Only the pad under it or the printing differs, which cannot be seen. */
const SAME_BODY = {
  'Package_DFN_QFN.3dshapes/DFN-8-1EP_2x2mm_P0.5mm_EP0.9x1.6mm': 'Package_DFN_QFN.3dshapes/DFN-8-1EP_2x2mm_P0.5mm_EP1.05x1.75mm',
  'Package_DFN_QFN.3dshapes/QFN-32-1EP_5x5mm_P0.5mm_EP3.1x3.1mm': 'Package_DFN_QFN.3dshapes/QFN-32-1EP_5x5mm_P0.5mm_EP3.3x3.3mm',
  'Package_DFN_QFN.3dshapes/QFN-48-1EP_7x7mm_P0.5mm_EP5.6x5.6mm': 'Package_DFN_QFN.3dshapes/QFN-48-1EP_7x7mm_P0.5mm_EP5.15x5.15mm',
  'Package_SO.3dshapes/SOIC-8-1EP_3.9x4.9mm_P1.27mm_EP2.41x3.3mm': 'Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm',
  'RF_Module.3dshapes/ESP32-WROOM-32D': 'RF_Module.3dshapes/ESP32-WROOM-32',
};

/** Collects triangles by colour. Points closer than the storage step become one point. */
class Collector {
  groups = new Map();

  add(color, opacity, metal, positions, index) {
    const key = `${color}|${opacity}|${metal}`;
    let g = this.groups.get(key);
    if (!g) this.groups.set(key, (g = { color, opacity, metal, triangles: [] }));
    const count = index ? index.length : positions.length / 3;
    for (let i = 0; i < count; i++) {
      const v = index ? index[i] : i;
      g.triangles.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
    }
  }

  encode() {
    let reach = 0;
    for (const g of this.groups.values()) for (const v of g.triangles) reach = Math.max(reach, Math.abs(v));
    if (!(reach > 0)) throw new Error('no triangles');
    const step = reach / 32767;
    const header = { step, groups: [] };
    const chunks = [];
    for (const g of this.groups.values()) {
      const ids = new Map();
      const points = [];
      const index = [];
      for (let t = 0; t < g.triangles.length; t += 9) {
        const corner = [0, 3, 6].map((o) => {
          const q = [0, 1, 2].map((a) => Math.round(g.triangles[t + o + a] / step));
          const k = q.join(',');
          if (!ids.has(k)) {
            ids.set(k, ids.size);
            points.push(...q);
          }
          return ids.get(k);
        });
        if (corner[0] !== corner[1] && corner[1] !== corner[2] && corner[0] !== corner[2]) index.push(...corner);
      }
      if (index.length === 0) continue;
      const wide = ids.size > 65535;
      header.groups.push({ color: g.color, opacity: g.opacity, metal: g.metal, points: ids.size, indices: index.length, wide });
      chunks.push(Buffer.from(new Int16Array(points).buffer));
      if (points.length % 2) chunks.push(Buffer.alloc(2));
      chunks.push(Buffer.from((wide ? new Uint32Array(index) : new Uint16Array(index)).buffer));
      if (!wide && index.length % 2) chunks.push(Buffer.alloc(2));
    }
    let json = JSON.stringify(header);
    while (Buffer.byteLength(json) % 4) json += ' ';
    const head = Buffer.alloc(8);
    head.write('FLM1', 0, 'ascii');
    head.writeUInt32LE(Buffer.byteLength(json), 4);
    return Buffer.concat([head, Buffer.from(json), ...chunks]);
  }
}

const isMetal = (color, specular) => Math.max(color.r, color.g, color.b) > 0.5 && specular >= 0.14;

function readVrml(file) {
  const out = new Collector();
  // The loader ignores comments badly when a file starts with the KiCad licence text
  const text = fs.readFileSync(file, 'utf8').replace(/^#(?!VRML).*$/gm, '');
  const scene = new VRMLLoader().parse(text, '');
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes.position) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    const p = Float64Array.from(g.attributes.position.array, (v) => v * VRML_UNIT_MM);
    const srgb = (m.color || new THREE.Color(0.6, 0.6, 0.6)).clone().convertLinearToSRGB();
    const spec = m.specular ? m.specular.clone().convertLinearToSRGB() : new THREE.Color(0, 0, 0);
    out.add(`#${(m.color || new THREE.Color(0.6, 0.6, 0.6)).getHexString()}`, m.transparent ? Number(m.opacity.toFixed(2)) : 1, isMetal(srgb, Math.max(spec.r, spec.g, spec.b)), p, g.index?.array);
  });
  return out;
}

let occt;
async function readStep(file) {
  if (!occt) {
    const require = createRequire(path.join(process.cwd(), 'x.js'));
    let factory;
    try {
      factory = require(process.env.OCCT_IMPORT_JS || 'occt-import-js');
    } catch {
      throw new Error('This model is a STEP file. Run: npm install --no-save occt-import-js');
    }
    occt = await factory();
  }
  const result = occt.ReadStepFile(new Uint8Array(fs.readFileSync(file)), { linearUnit: 'millimeter', linearDeflectionType: 'absolute_value', linearDeflection: 0.02, angularDeflection: 0.35 });
  if (!result.success) throw new Error('STEP file could not be read');
  const out = new Collector();
  for (const mesh of result.meshes) {
    const p = mesh.attributes.position.array;
    const index = mesh.index.array;
    const faces = mesh.brep_faces?.length ? mesh.brep_faces : [{ first: 0, last: index.length / 3 - 1, color: null }];
    for (const f of faces) {
      const rgb = f.color || mesh.color || [0.6, 0.6, 0.6];
      const color = new THREE.Color(...rgb);
      const s = color.clone().convertLinearToSRGB();
      const grey = Math.max(s.r, s.g, s.b) - Math.min(s.r, s.g, s.b) < 0.12;
      const gold = s.r > 0.7 && s.g > 0.55 && s.b < 0.6;
      out.add(`#${color.getHexString()}`, 1, (grey && s.r > 0.55 && s.r < 0.9) || gold, p, index.slice(f.first * 3, (f.last + 1) * 3));
    }
  }
  return out;
}

const bundle = JSON.parse(fs.readFileSync(path.join(root, 'src/services/kicad/generated/footprintBundle.json'), 'utf8'));
const wanted = [...new Set(JSON.stringify(bundle).match(/[\w.\-+]+\.3dshapes\/[^"\\]+?\.(?:step|wrl)/g))].map((p) => p.replace(/\.(step|wrl)$/, '')).sort();

fs.mkdirSync(target, { recursive: true });
const models = {};
const missing = [];
let bytes = 0;
for (const name of wanted) {
  const from = SAME_BODY[name] || name;
  const file = ['.wrl', '.step'].map((e) => path.join(source, from + e)).find((f) => fs.existsSync(f));
  if (!file) {
    missing.push(name);
    continue;
  }
  const out = `${from.replace('.3dshapes', '')}.flm`;
  if (!Object.values(models).includes(out)) {
    const data = (file.endsWith('.wrl') ? readVrml(file) : await readStep(file)).encode();
    fs.mkdirSync(path.dirname(path.join(target, out)), { recursive: true });
    fs.writeFileSync(path.join(target, out), data);
    bytes += data.length;
  }
  models[name.toLowerCase()] = out;
}
// A footprint may use a model with another name
for (const [id, footprint] of Object.entries(bundle.footprints)) {
  const used = /([\w.\-+]+\.3dshapes\/[^"\\]+?)\.(?:step|wrl)/.exec(JSON.stringify(footprint))?.[1].toLowerCase();
  const own = id.replace(':', '.3dshapes/').toLowerCase();
  if (used && models[used] && !models[own]) models[own] = models[used];
}
fs.writeFileSync(path.join(root, 'src/services/kicad/generated/modelIndex.json'), `${JSON.stringify({ source: 'https://gitlab.com/kicad/libraries/kicad-packages3D', models }, null, 1)}\n`);
console.log(`${Object.keys(models).length} models, ${(bytes / 1e6).toFixed(1)} MB. No official model: ${missing.join(', ') || 'none'}`);
