/**
 * FLOZ ECA - Parts on the board in 3D
 */

import * as THREE from 'three';
import { BoundingBox2D, PCBFootprintInstance, Point2D } from '@core/types';
import { convexHull } from '@core/geometry/shapes';
import { shapeStrokes } from '@core/pcb/graphics';
import { kicad3DModelResolver, ModelTransform, Resolved3DModel } from '@services/kicad/kicad3DModelResolver';
import { ModelPart, readModelFile } from './modelFile';

/** Model files read so far. They are shared by every part and kept while the application runs. */
const loaded = new Map<string, Promise<ModelPart[]>>();

export function loadModel(file: string): Promise<ModelPart[]> {
  let model = loaded.get(file);
  if (!model) {
    model = fetch(`${import.meta.env.BASE_URL}models/${file.split('/').map(encodeURIComponent).join('/')}`).then(async (response) => {
      if (!response.ok) throw new Error(`The 3D model ${file} could not be read (${response.status})`);
      return readModelFile(await response.arrayBuffer());
    });
    // A failed read is tried again the next time
    model.catch(() => loaded.delete(file));
    loaded.set(file, model);
  }
  return model;
}

export const resolveModel = (fp: PCBFootprintInstance): Resolved3DModel =>
  kicad3DModelResolver.resolve3DModel(fp.model3D, fp.footprintDefId, fp.reference, fp);

/** Position of the origin of a part. Parts on the bottom are turned over about their vertical axis. */
export function partMatrix(fp: Pick<PCBFootprintInstance, 'x' | 'y' | 'rotation' | 'layer'>, center: Point2D, thickness: number): THREE.Matrix4 {
  const back = fp.layer === 'B.Cu';
  const matrix = new THREE.Matrix4().makeTranslation(fp.x - center.x, center.y - fp.y, back ? -thickness / 2 : thickness / 2);
  matrix.multiply(new THREE.Matrix4().makeRotationZ((-(fp.rotation || 0) * Math.PI) / 180));
  if (back) matrix.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
  return matrix;
}

/** Position of the model relative to its footprint, with the order and directions KiCad uses */
export function modelMatrix({ offset, rotation, scale }: ModelTransform): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeTranslation(offset.x, offset.y, offset.z)
    .multiply(new THREE.Matrix4().makeRotationZ(-rotation.z))
    .multiply(new THREE.Matrix4().makeRotationY(-rotation.y))
    .multiply(new THREE.Matrix4().makeRotationX(-rotation.x))
    .multiply(new THREE.Matrix4().makeScale(scale.x, scale.y, scale.z));
}

/**
 * Outline of the body from the fabrication drawing of the footprint, as seen on the top side
 * (Y up). Null when the footprint has no such drawing.
 */
export function bodyOutline(fp: PCBFootprintInstance): Point2D[] | null {
  const mirror = fp.layer === 'B.Cu' ? -1 : 1;
  const points = fp.shapes
    .filter((s) => /^[FB]\.Fab$/.test(s.layer) && s.type !== 'text')
    .flatMap((s) => shapeStrokes(s).flatMap((stroke) => stroke.points))
    .map((p) => ({ x: p.x * mirror, y: -p.y }));
  if (points.length < 3) return null;
  const hull = convexHull(points);
  return hull.length >= 3 ? hull : null;
}

/** Plain block with the real outline and height of a part that has no model file */
export function bodyGeometry(outline: Point2D[], height: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map((p) => new THREE.Vector2(p.x, p.y)));
  return new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
}

/** Courtyard as seen on the top side (Y up), used to mark parts without any model */
export function courtyardBox(fp: PCBFootprintInstance): BoundingBox2D {
  const c = fp.courtyard;
  const mirrored = fp.layer === 'B.Cu';
  return { minX: mirrored ? -c.maxX : c.minX, maxX: mirrored ? -c.minX : c.maxX, minY: -c.maxY, maxY: -c.minY };
}
