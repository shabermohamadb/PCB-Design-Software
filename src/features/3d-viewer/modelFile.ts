/**
 * FLOZ ECA - Packed 3D models
 *
 * Reads the files written by scripts/build/bundle-models.mjs: "FLM1", the length of a JSON header,
 * the header, then for every colour the points (16-bit, in steps of `step` mm) and the triangles.
 */

import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface ModelPart {
  /** sRGB colour */
  color: string;
  opacity: number;
  metal: boolean;
  geometry: THREE.BufferGeometry;
}

interface Header {
  step: number;
  groups: Array<{ color: string; opacity: number; metal: boolean; points: number; indices: number; wide: boolean }>;
}

/** Edges sharper than this stay sharp */
const CREASE_ANGLE = Math.PI / 6;
const pad4 = (n: number) => (n + 3) & ~3;

export function readModelFile(data: ArrayBuffer): ModelPart[] {
  const bytes = new Uint8Array(data);
  if (data.byteLength < 8 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'FLM1') throw new Error('This is not a FLOZ ECA 3D model');
  const headerLength = new DataView(data).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength))) as Header;
  let at = 8 + headerLength;
  return header.groups.map((g) => {
    const points = new Int16Array(data, at, g.points * 3);
    at += pad4(points.byteLength);
    const index = g.wide ? new Uint32Array(data, at, g.indices) : new Uint16Array(data, at, g.indices);
    at += pad4(index.byteLength);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(points, (v) => v * header.step), 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    const smooth = toCreasedNormals(geometry, CREASE_ANGLE);
    geometry.dispose();
    return { color: g.color, opacity: g.opacity, metal: g.metal, geometry: smooth };
  });
}
