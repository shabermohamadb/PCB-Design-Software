/** Wiring as a user does it, with the mouse and keys. What is joined is worked out from the stored project. */
import type { ApexProject, Point2D } from '../../src/core/types';
import { clickAt, dragTo, expect, newProject, pinTip, placePart, screenPoint, sheetOf, stored, test } from './app';

const G = 1.27;
const CANVAS = 'schematic-canvas' as const;
const at = (x: number, y: number) => ({ x: x * G, y: y * G });
type Line = { x1: number; y1: number; x2: number; y2: number };
const onLine = (p: Point2D, w: Line) => p.x >= Math.min(w.x1, w.x2) - 0.01 && p.x <= Math.max(w.x1, w.x2) + 0.01 && p.y >= Math.min(w.y1, w.y2) - 0.01 && p.y <= Math.max(w.y1, w.y2) + 0.01;

/** Groups of joined pins, by the positions of pins, wire ends and dots alone. Wires are upright or level. */
function nets(p: ApexProject): string[] {
  const { symbols, wires, junctions } = sheetOf(p);
  const things = [
    ...wires.map((w) => ({ name: '', line: w as Line, ends: [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }] })),
    ...[...junctions.map((j) => ({ name: '', at: j as Point2D })), ...symbols.flatMap((s) => s.pins.map((pin) => ({ name: `${s.reference}.${pin.number}`, at: pinTip(p, s.reference, pin.number) })))].map(({ name, at: q }) => ({ name, line: { x1: q.x, y1: q.y, x2: q.x, y2: q.y }, ends: [q] })),
  ];
  const group = things.map((_, i) => i);
  const find = (i: number): number => (group[i] === i ? i : find(group[i]));
  things.forEach((a, i) => things.forEach((b, j) => a.ends.some((q) => onLine(q, b.line)) && (group[find(i)] = find(j))));
  const named = new Map<number, string[]>();
  things.forEach((t, i) => t.name && named.set(find(i), [...(named.get(find(i)) ?? []), t.name]));
  return [...named.values()].filter((n) => n.length > 1).map((n) => n.sort().join(' ')).sort();
}

test('draws a wire from pin to pin, with a corner, without choosing the wire tool', async ({ page }) => {
  await newProject(page, 'From pin');
  await placePart(page, 'Resistor', at(50, 50));
  await placePart(page, 'Resistor', at(90, 60));
  let p = await stored(page);
  await clickAt(page, CANVAS, pinTip(p, 'R1', '2'));
  await expect(page.getByRole('button', { name: 'Wire (W)' })).toHaveAttribute('aria-pressed', 'true');
  await clickAt(page, CANVAS, at(70, 50));
  await clickAt(page, CANVAS, pinTip(p, 'R2', '1'));
  p = await stored(page);
  expect(nets(p)).toEqual(['R1.2 R2.1']);
  expect(sheetOf(p).wires).toHaveLength(3);
  expect(sheetOf(p).wires.every((w) => w.x1 === w.x2 || w.y1 === w.y2)).toBe(true);
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Escape gives up a wire and returns to the select tool
  await clickAt(page, CANVAS, pinTip(p, 'R1', '1'));
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(sheetOf(await stored(page)).wires).toHaveLength(3);
});

test('keeps crossing wires apart until a junction is placed, and after it is deleted', async ({ page }) => {
  await newProject(page, 'Crossing');
  await placePart(page, 'Resistor', at(50, 50));
  await placePart(page, 'Resistor', at(90, 50));
  await placePart(page, 'Resistor', at(50, 60));
  let p = await stored(page);
  await page.keyboard.press('w');
  await clickAt(page, CANVAS, pinTip(p, 'R1', '2'));
  await clickAt(page, CANVAS, pinTip(p, 'R2', '1'));
  await clickAt(page, CANVAS, pinTip(p, 'R3', '2'));
  await clickAt(page, CANVAS, at(70, 60));
  await clickAt(page, CANVAS, at(70, 40));
  await page.keyboard.press('Enter');
  p = await stored(page);
  expect(nets(p)).toEqual(['R1.2 R2.1']);
  expect(sheetOf(p).junctions).toHaveLength(0);

  await page.keyboard.press('j');
  await clickAt(page, CANVAS, at(70, 50));
  p = await stored(page);
  expect(nets(p)).toEqual(['R1.2 R2.1 R3.2']);
  expect(sheetOf(p).junctions).toHaveLength(1);

  await page.keyboard.press('Escape');
  await clickAt(page, CANVAS, at(70, 50));
  await page.keyboard.press('Delete');
  p = await stored(page);
  expect(nets(p)).toEqual(['R1.2 R2.1']);
  expect(sheetOf(p).junctions).toHaveLength(0);
  await page.keyboard.press('Control+z');
  expect(nets(await stored(page))).toEqual(['R1.2 R2.1 R3.2']);
});

test('a wire one grid step beside a pin does not connect to it', async ({ page }) => {
  await newProject(page, 'Beside');
  await placePart(page, 'Resistor', at(50, 50));
  await placePart(page, 'Resistor', at(90, 50));
  let p = await stored(page);
  const [a, b] = [pinTip(p, 'R1', '2'), pinTip(p, 'R2', '1')];
  await page.keyboard.press('w');
  await clickAt(page, CANVAS, { x: a.x, y: a.y + G });
  await clickAt(page, CANVAS, { x: b.x, y: b.y + G });
  await page.keyboard.press('Enter');
  p = await stored(page);
  expect(nets(p)).toEqual([]);
  expect(sheetOf(p).wires).toHaveLength(1);
  // The pins themselves connect
  await clickAt(page, CANVAS, a);
  await clickAt(page, CANVAS, b);
  expect(nets(await stored(page))).toEqual(['R1.2 R2.1']);
});

test('a branch, turning a part while it is moved, and one undo step for all of it', async ({ page }) => {
  await newProject(page, 'Move');
  await placePart(page, 'Resistor', at(50, 50));
  await placePart(page, 'Resistor', at(90, 50));
  await placePart(page, 'Resistor', at(50, 70));
  let p = await stored(page);
  await page.keyboard.press('w');
  await clickAt(page, CANVAS, pinTip(p, 'R1', '2'));
  await clickAt(page, CANVAS, pinTip(p, 'R2', '1'));
  await clickAt(page, CANVAS, pinTip(p, 'R3', '2'));
  await clickAt(page, CANVAS, at(70, 70));
  await clickAt(page, CANVAS, at(70, 50));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  p = await stored(page);
  expect(nets(p)).toEqual(['R1.2 R2.1 R3.2']);
  expect(sheetOf(p).junctions).toHaveLength(1);
  const wires = sheetOf(p).wires;

  const [from, to] = [await screenPoint(page, CANVAS, at(90, 50)), await screenPoint(page, CANVAS, at(100, 62))];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.keyboard.press('r');
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  p = await stored(page);
  const moved = sheetOf(p).symbols.find((s) => s.reference === 'R2')!;
  expect(moved.rotation).toBe(90);
  expect(moved.y).toBeCloseTo(62 * G, 2);
  expect(nets(p)).toEqual(['R1.2 R2.1 R3.2']);

  await page.keyboard.press('Control+z');
  p = await stored(page);
  expect(sheetOf(p).symbols.find((s) => s.reference === 'R2')!.rotation).toBe(0);
  expect(sheetOf(p).wires).toEqual(wires);
});

test('takes the end of a selected wire to another pin', async ({ page }) => {
  await newProject(page, 'Reconnect');
  await placePart(page, 'Resistor', at(50, 50));
  await placePart(page, 'Resistor', at(90, 35));
  await placePart(page, 'Resistor', at(100, 65));
  let p = await stored(page);
  await page.keyboard.press('w');
  await clickAt(page, CANVAS, pinTip(p, 'R1', '2'));
  await clickAt(page, CANVAS, at(70, 50));
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await clickAt(page, CANVAS, at(64, 50));
  await dragTo(page, CANVAS, at(70, 50), pinTip(p, 'R3', '1'));
  p = await stored(page);
  expect(nets(p)).toEqual(['R1.2 R3.1']);
  await page.keyboard.press('Control+z');
  expect(nets(await stored(page))).toEqual([]);
});

test('the assistant opens, and its settings have no test functions', async ({ page }) => {
  await newProject(page, 'Assistant');
  await page.getByRole('tab', { name: 'FLOZ AI' }).or(page.getByTitle('FLOZ AI Assistant')).first().click();
  await page.getByTitle('FLOZ AI Settings').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Save Settings' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /test/i })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});
