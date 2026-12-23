import { describe, expect, it } from 'vitest';
import { circleShape, pointToShapeDistance, segmentShape, shapeDistance, shapeToPolygon, polygonArea } from '../../src/core/geometry/shapes';
import { PolygonSet, fracturePolygon } from '../../src/core/geometry/polygonOps';
import { flipFootprint, padWorldPosition, padWorldShape } from '../../src/core/pcb/boardItems';
import { footprint, pad } from './helpers';

const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];

describe('Copper geometry', () => {
  it('measures edge to edge, not centre to centre', () => {
    expect(shapeDistance(circleShape(0, 0, 1), circleShape(3, 0, 1))).toBeCloseTo(2, 9);
    expect(shapeDistance(segmentShape(0, 0, 10, 0, 0.5), segmentShape(0, 1, 10, 1, 0.5))).toBeCloseTo(0.5, 9);
    expect(shapeDistance(segmentShape(0, 0, 10, 10, 0.2), segmentShape(0, 10, 10, 0, 0.2))).toBeLessThanOrEqual(0);
  });

  it('uses the real corners of a rotated rectangular pad', () => {
    const fp = footprint('R1', 0, 0, [pad('1', 0, 0, 'A', { width: 2, height: 1, rotation: 45 })]);
    const shape = padWorldShape(fp, fp.pads[0]);
    // The long axis now points down and to the right; the pad ends 1 mm along it and 0.5 mm across
    const d = Math.SQRT1_2;
    expect(pointToShapeDistance({ x: 3 * d, y: 3 * d }, shape)).toBeCloseTo(2, 6);
    expect(pointToShapeDistance({ x: 3 * d, y: -3 * d }, shape)).toBeCloseTo(2.5, 6);
    expect(pointToShapeDistance({ x: 0, y: 0 }, shape)).toBeLessThan(0);
  });

  it('turns parts clockwise on screen', () => {
    const p = padWorldPosition({ x: 10, y: 10, rotation: 90 }, { x: 2, y: 0 });
    expect(p.x).toBeCloseTo(10, 9);
    expect(p.y).toBeCloseTo(12, 9);
  });

  it('mirrors a part when it is moved to the other side, and restores it when moved back', () => {
    const fp = footprint('U1', 5, 5, [pad('1', -2, -1, 'A', { rotation: 30 }), pad('2', 2, 1, 'B')], { rotation: 90 });
    const back = flipFootprint(fp);
    expect(back.layer).toBe('B.Cu');
    expect(back.pads[0].x).toBe(2);
    expect(back.pads[0].layers).toEqual(['B.Cu', 'B.Mask', 'B.Paste']);
    const again = flipFootprint(back);
    expect(again.rotation).toBe(90);
    expect(again.pads[0]).toMatchObject({ x: -2, y: -1, rotation: 30, layers: ['F.Cu', 'F.Mask', 'F.Paste'] });
  });

  it('approximates round copper from outside, so clearance is never underestimated', () => {
    expect(Math.abs(polygonArea(shapeToPolygon(circleShape(0, 0, 2), 0)))).toBeGreaterThanOrEqual(Math.PI);
  });

  it('cuts holes and keeps the area when holes are joined to the outline', () => {
    const cut = PolygonSet.of([square(0, 0, 10)]).subtract(PolygonSet.of([square(3, 3, 4)]));
    expect(cut.area()).toBeCloseTo(84, 3);
    const [poly] = cut.polygons();
    expect(poly.holes).toHaveLength(1);
    expect(Math.abs(polygonArea(fracturePolygon(poly)))).toBeCloseTo(84, 2);
  });
});
