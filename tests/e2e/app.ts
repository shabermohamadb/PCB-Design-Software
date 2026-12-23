/** Steps shared by the browser tests */
import { test as base, expect, Page } from '@playwright/test';
import type { ApexProject, Point2D } from '../../src/core/types';

/** A page on which every console error, exception and failed request fails the test */
export const test = base.extend<{ page: Page; expectErrors: RegExp[] }>({
  /** Messages a test provokes on purpose */
  expectErrors: [[], { option: true }],
  page: async ({ page, expectErrors }, use) => {
    const problems: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error' || (m.type() === 'warning' && !/GPU stall|GL Driver/i.test(m.text()))) problems.push(`${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => problems.push(`exception: ${e.stack ?? e.message}`));
    // Leaving a page cancels what it was still loading, which is no fault
    page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && problems.push(`request failed: ${r.url()}`));
    // Opening and saving through a file input and a download, which a test can answer
    await page.addInitScript(() => {
      delete (window as any).showOpenFilePicker;
      delete (window as any).showSaveFilePicker;
    });
    // Playwright only catches file windows while someone listens, and starting to listen takes a moment
    page.on('filechooser', () => undefined);
    await use(page);
    expect(problems.filter((p) => !expectErrors.some((e) => e.test(p)))).toEqual([]);
  },
});
export { expect };

export async function newProject(page: Page, name: string, start?: string): Promise<void> {
  await page.goto('/dashboard?nosplash');
  await page.getByRole('button', { name: 'New Project' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').first().fill(name);
  if (start) await dialog.locator('select').first().selectOption({ label: start });
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
}
export const DEMO = 'Reference design (USB-C sensor board)';

export const openTab = (page: Page, name: string) => page.getByRole('tab', { name }).click();

/** The project as the program has stored it, once everything is written */
export async function stored(page: Page): Promise<ApexProject> {
  await expect(page.getByTestId('save-status')).toHaveText('Saved on this device');
  return page.evaluate(
    () =>
      new Promise<any>((resolve, reject) => {
        const open = indexedDB.open('floz-eca');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('projects').objectStore('projects').get(localStorage.getItem('floz_last_project_id')!);
          get.onsuccess = () => {
            open.result.close();
            resolve(get.result.project);
          };
        };
      })
  );
}
export const sheetOf = (p: ApexProject) => p.schematic.sheets.find((s) => s.id === p.schematic.activeSheetId)!;

type Canvas = 'schematic-canvas' | 'pcb-canvas';
export async function screenPoint(page: Page, canvas: Canvas, at: Point2D): Promise<Point2D> {
  const element = page.getByTestId(canvas);
  const [zoom, panX, panY] = (await element.getAttribute('data-view'))!.split(',').map(Number);
  const box = (await element.boundingBox())!;
  return { x: box.x + at.x * zoom + panX, y: box.y + at.y * zoom + panY };
}
/** Clicks a place given in mm on the sheet or board */
export async function clickAt(page: Page, canvas: Canvas, at: Point2D, options: { double?: boolean; button?: 'left' | 'right' } = {}): Promise<void> {
  const p = await screenPoint(page, canvas, at);
  await page.mouse.move(p.x, p.y, { steps: 3 });
  await page.mouse.click(p.x, p.y, { clickCount: options.double ? 2 : 1, button: options.button });
}
export async function dragTo(page: Page, canvas: Canvas, from: Point2D, to: Point2D): Promise<void> {
  const a = await screenPoint(page, canvas, from);
  const b = await screenPoint(page, canvas, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

/** Places a part through the symbol chooser */
export async function placePart(page: Page, search: string, at: Point2D): Promise<void> {
  await page.keyboard.press('a');
  await page.getByRole('dialog').getByPlaceholder(/Search symbols/).fill(search);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await clickAt(page, 'schematic-canvas', at);
  await page.keyboard.press('Escape');
}

export function pinTip(p: ApexProject, reference: string, pin: string): Point2D {
  const s = sheetOf(p).symbols.find((x) => x.reference === reference)!;
  const def = s.pins.find((x) => x.number === pin)!;
  const local = { x: def.x + Math.cos(((def.orientation || 0) * Math.PI) / 180) * (def.length ?? 2.54), y: def.y + Math.sin(((def.orientation || 0) * Math.PI) / 180) * (def.length ?? 2.54) };
  const x = s.mirrorX ? -local.x : local.x;
  const a = (s.rotation * Math.PI) / 180;
  return { x: s.x + x * Math.cos(a) - local.y * Math.sin(a), y: s.y + x * Math.sin(a) + local.y * Math.cos(a) };
}
/** Where the pad of a net is: pads of a footprint are often numbered differently from the pins of the symbol */
export function padOf(p: ApexProject, reference: string, net: string): Point2D {
  const f = p.pcb.footprints.find((x) => x.reference === reference)!;
  const d = f.pads.find((x) => x.netName === net)!;
  const a = (f.rotation * Math.PI) / 180;
  return { x: f.x + d.x * Math.cos(a) - d.y * Math.sin(a), y: f.y + d.x * Math.sin(a) + d.y * Math.cos(a) };
}

/** R1 and D1 joined by one wire, on a new sheet */
export async function smallCircuit(page: Page, name: string): Promise<ApexProject> {
  await newProject(page, name);
  await placePart(page, 'Resistor', { x: 80, y: 60 });
  await placePart(page, 'LED', { x: 120, y: 60 });
  let p = await stored(page);
  await page.keyboard.press('w');
  await clickAt(page, 'schematic-canvas', pinTip(p, 'R1', '2'));
  await clickAt(page, 'schematic-canvas', pinTip(p, 'D1', 'A'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  p = await stored(page);
  return p;
}
/** Sends the schematic to the board, which gives the project its netlist */
export async function synced(page: Page): Promise<ApexProject> {
  await page.keyboard.press('F8');
  return stored(page);
}
/** The net of a pin in the netlist */
export const netOf = (p: ApexProject, reference: string, pin: string) =>
  Object.values(p.netGraph.nets).find((n) => n.pins.some((x) => x.symbolRef === reference && x.pinNumber === pin));
