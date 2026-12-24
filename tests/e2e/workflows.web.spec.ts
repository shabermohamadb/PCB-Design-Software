/** The main workflows, done the way a user does them: mouse and keyboard in the built program */
import fs from 'fs/promises';
import JSZip from 'jszip';
import { repeatProject } from '../largeProject';
import { clickAt, DEMO, dragTo, expect, netOf, newProject, openTab, padOf, placePart, sheetOf, smallCircuit, stored, synced, test } from './app';

test('starts, shows the project list and leaves no error', async ({ page }) => {
  await page.goto('/');
  await page.goto('/dashboard?nosplash');
  await expect(page.getByText('Your Projects')).toBeVisible();
  await expect(page).toHaveTitle(/FLOZ ECA/);
});

test('new project, parts, wire, netlist, undo and redo', async ({ page }) => {
  let p = await smallCircuit(page, 'Small');
  expect(p.metadata.name).toBe('Small');
  expect(sheetOf(p).symbols.map((s) => s.reference).sort()).toEqual(['D1', 'R1']);
  const wires = sheetOf(p).wires.length;
  expect(wires).toBeGreaterThan(0);

  await page.keyboard.press('Control+z');
  p = await stored(page);
  expect(sheetOf(p).wires).toHaveLength(0);
  await page.keyboard.press('Control+y');
  expect(sheetOf(await stored(page)).wires).toHaveLength(wires);

  p = await synced(page);
  expect(netOf(p, 'R1', '2')).toBeDefined();
  expect(netOf(p, 'R1', '2')).toEqual(netOf(p, 'D1', 'A'));
  expect(netOf(p, 'R1', '1')).not.toEqual(netOf(p, 'R1', '2'));
});

test('schematic editing: move with its wire, rotate, copy, delete, value', async ({ page }) => {
  await smallCircuit(page, 'Edit');
  await clickAt(page, 'schematic-canvas', { x: 80, y: 60 });
  await page.keyboard.press('Escape');
  await dragTo(page, 'schematic-canvas', { x: 80, y: 60 }, { x: 80, y: 80 });
  let p = await synced(page);
  expect(sheetOf(p).symbols.find((s) => s.reference === 'R1')).toMatchObject({ x: 80.01, y: 80.01 });
  expect(netOf(p, 'R1', '2')).toBeDefined();
  expect(netOf(p, 'R1', '2')).toEqual(netOf(p, 'D1', 'A'));
  await openTab(page, 'Schematic Capture');
  await clickAt(page, 'schematic-canvas', { x: 80, y: 80 });

  await page.getByTestId('properties').getByLabel('Value').fill('4k7');
  await page.keyboard.press('Enter');
  p = await stored(page);
  expect(sheetOf(p).symbols.find((s) => s.reference === 'R1')!.value).toBe('4k7');

  await clickAt(page, 'schematic-canvas', { x: 80, y: 80 });
  await page.keyboard.press('r');
  expect(sheetOf(await stored(page)).symbols.find((s) => s.reference === 'R1')!.rotation).toBe(90);
  await page.keyboard.press('Control+d');
  p = await stored(page);
  expect(sheetOf(p).symbols).toHaveLength(3);
  expect(new Set(sheetOf(p).symbols.map((s) => s.reference)).size).toBe(3);
  await page.keyboard.press('Delete');
  expect(sheetOf(await stored(page)).symbols).toHaveLength(2);
});

test('board from schematic, track, via and layers', async ({ page }) => {
  await smallCircuit(page, 'Board');
  await page.keyboard.press('F8');
  await openTab(page, 'PCB Layout');
  await expect(page.getByTestId('unrouted')).toHaveText('Unrouted: 1');
  let p = await stored(page);
  expect(p.pcb.footprints.map((f) => f.reference).sort()).toEqual(['D1', 'R1']);

  await page.keyboard.press('x');
  const net = netOf(p, 'R1', '2')!.name;
  await clickAt(page, 'pcb-canvas', padOf(p, 'R1', net));
  await clickAt(page, 'pcb-canvas', padOf(p, 'D1', net));
  await expect(page.getByTestId('unrouted')).toHaveText('Unrouted: 0');
  await page.keyboard.press('Escape');
  p = await stored(page);
  expect(p.pcb.tracks.length).toBeGreaterThan(0);
  expect(p.pcb.tracks.every((t) => t.layer === 'F.Cu')).toBe(true);

  await page.keyboard.press('v');
  await page.getByLabel('Net of new vias').selectOption(net);
  await clickAt(page, 'pcb-canvas', { x: 70, y: 40 });
  await page.keyboard.press('Escape');
  p = await stored(page);
  expect(p.pcb.vias).toHaveLength(1);

  await page.keyboard.press('PageDown');
  await expect(page.getByText('Layer: B.Cu')).toBeVisible();
  await page.keyboard.press('x');
  await clickAt(page, 'pcb-canvas', { x: 70, y: 40 });
  await clickAt(page, 'pcb-canvas', { x: 60, y: 45 }, { double: true });
  await page.keyboard.press('Escape');
  p = await stored(page);
  expect(p.pcb.tracks.some((t) => t.layer === 'B.Cu')).toBe(true);

  await page.keyboard.press('Escape');
  const r1 = p.pcb.footprints.find((f) => f.reference === 'R1')!;
  await dragTo(page, 'pcb-canvas', r1, { x: r1.x, y: r1.y + 5 });
  p = await stored(page);
  expect(p.pcb.footprints.find((f) => f.reference === 'R1')!.y).toBeCloseTo(r1.y + 5, 1);
});

test('ERC and DRC find real faults and accept the reference design', async ({ page }) => {
  await newProject(page, 'Checks', DEMO);
  await page.keyboard.press('F9');
  await expect(page.getByTestId('drc-panel').getByRole('status')).toContainText('Clean', { timeout: 20_000 });
  await page.keyboard.press('Shift+F9');
  await expect(page.getByTestId('erc-panel').getByRole('status')).toContainText('Clean');

  // A via through the middle of a pad of another net is a short
  await openTab(page, 'PCB Layout');
  const p = await stored(page);
  await page.keyboard.press('v');
  await page.getByLabel('Net of new vias').selectOption('+3.3V');
  await clickAt(page, 'pcb-canvas', padOf(p, 'J2', 'GND'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('F9');
  await expect(page.getByTestId('drc-panel').getByRole('status')).not.toContainText('Clean', { timeout: 20_000 });

  // Deleting a wire leaves a pin open
  await openTab(page, 'Schematic Capture');
  await placePart(page, 'NE555', { x: 260, y: 30 });
  await page.keyboard.press('Shift+F9');
  await expect(page.getByTestId('erc-panel').getByRole('status')).not.toContainText('Clean');
});

test('save to a file, reopen it, and find the project after a reload', async ({ page }, info) => {
  const before = await smallCircuit(page, 'Saved Board');
  const saving = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  const download = await saving;
  expect(download.suggestedFilename()).toBe('Saved_Board.floz');
  const file = info.outputPath('Saved_Board.floz');
  await download.saveAs(file);

  await page.reload();
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
  expect(await stored(page)).toEqual(before);

  await newProject(page, 'Another');
  const choosing = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await choosing).setFiles(file);
  await expect(page.getByText('Opened Saved_Board.floz')).toBeVisible();
  const after = await stored(page);
  expect(after.schematic).toEqual(before.schematic);
  expect(after.pcb.footprints).toEqual(before.pcb.footprints);
  expect(after.netGraph).toEqual(before.netGraph);
});

test.describe('damaged files', () => {
  test.use({ expectErrors: [[/^error: The project could not be opened: Error: (The file is not|This )/], { scope: 'test' }] });

  test('damaged and wrong files are refused with a reason', async ({ page }, info) => {
    await smallCircuit(page, 'Kept');
    const open = async (name: string, text: string) => {
      await fs.writeFile(info.outputPath(name), text);
      const choosing = page.waitForEvent('filechooser');
      await page.keyboard.press('Control+o');
      await (await choosing).setFiles(info.outputPath(name));
    };
    await open('broken.floz', '{"metadata": {"name": "x"');
    await expect(page.getByRole('alert').filter({ hasText: 'not a readable project file' })).toBeVisible();
    await open('other.floz', '{"hello": 1}');
    await expect(page.getByRole('alert').filter({ hasText: 'This is not a project' })).toBeVisible();
    await open('newer.floz', '{"metadata": {"schemaVersion": "9.0"}, "schematic": {}, "pcb": {}}');
    await expect(page.getByRole('alert').filter({ hasText: 'newer version' })).toBeVisible();
    expect((await stored(page)).metadata.name).toBe('Kept');
  });
});

test('fabrication package holds every file', async ({ page }, info) => {
  await newProject(page, 'Fab', DEMO);
  await page.keyboard.press('Control+e');
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save Fabrication ZIP' }).click();
  const file = info.outputPath('fab.zip');
  await (await saving).saveAs(file);
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  const names = Object.keys(zip.files);
  for (const part of [/\.GTL$/i, /\.GBL$/i, /\.GTS$/i, /\.GBS$/i, /\.GTO$/i, /\.GTP$/i, /\.GKO$|\.GM1$/i, /\.drl$/, /\.csv$/, /\.kicad_pcb$/, /\.kicad_sch$/]) expect(names.some((n) => part.test(n)), String(part)).toBe(true);
  const copper = await zip.file(names.find((n) => /\.GTL$/i.test(n))!)!.async('string');
  expect(copper).toMatch(/^G04|%/);
  expect(copper.trim().endsWith('M02*')).toBe(true);
});

test('KiCad library import, and the parts travel with the project', async ({ page }) => {
  await newProject(page, 'Import');
  await page.getByRole('button', { name: 'Libraries' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload Files' }).click();
  await (await chooser).setFiles([
    {
      name: 'Mine.kicad_sym',
      mimeType: 'text/plain',
      buffer: Buffer.from(`(kicad_symbol_lib (version 20211014) (symbol "GIZMO" (property "Reference" "U") (property "Value" "GIZMO")
        (symbol "GIZMO_0_1" (rectangle (start -5 5) (end 5 -5) (stroke (width 0.25)) (fill (type background))))
        (symbol "GIZMO_1_1" (pin input line (at -7.62 0 0) (length 2.54) (name "IN") (number "1")) (pin output line (at 7.62 0 180) (length 2.54) (name "OUT") (number "2")))))`),
    },
  ]);
  await page.getByRole('button', { name: /Import Selected/ }).click();
  await expect(page.getByText('Imported 1 part.')).toBeVisible();
  await page.keyboard.press('Escape');
  await placePart(page, 'GIZMO', { x: 100, y: 60 });
  const p = await stored(page);
  expect(p.library?.symbols.map((s) => s.name)).toEqual(['GIZMO']);
  await page.reload();
  await page.getByRole('button', { name: 'Libraries' }).click();
  await expect(page.getByRole('dialog').getByText('Mine', { exact: true })).toBeVisible();
});

test('3D view shows the board and its parts', async ({ page }) => {
  await newProject(page, 'Solid', DEMO);
  await openTab(page, '3D Board Viewer');
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(3000);
  // A picture with many colours is a drawn board, not an empty scene
  const colors = await page.evaluate(async (png) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const c = new OffscreenCanvas(image.width, image.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const d = ctx.getImageData(0, 0, image.width, image.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4) seen.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4));
    return seen.size;
  }, (await canvas.screenshot()).toString('base64'));
  expect(colors).toBeGreaterThan(60);
  for (const layer of ['Components', 'Copper']) await page.getByRole('button', { name: layer }).or(page.getByLabel(layer)).first().click();
});

test('Gerber viewer, simulation and calculators open', async ({ page }) => {
  await newProject(page, 'Tabs', DEMO);
  for (const tab of ['Gerber Viewer', 'SPICE Sim', 'Calculators']) {
    await openTab(page, tab);
    await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
    await page.waitForTimeout(500);
  }
});

test('keyboard shortcuts do nothing while typing or behind a dialog', async ({ page }) => {
  await smallCircuit(page, 'Keys');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(sheetOf(await stored(page)).symbols).toHaveLength(2);

  await page.getByLabel('Project name').fill('axw');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await stored(page)).metadata.name).toBe('axw');

  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Command Palette' })).toBeVisible();
  await page.keyboard.press('Escape');
  for (const [key, tab] of [['F2', 'PCB Layout'], ['F1', 'Schematic Capture']]) {
    await page.keyboard.press(key);
    await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
  }
});

test('fits a small window', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await newProject(page, 'Narrow', DEMO);
  for (const tab of ['Schematic Capture', 'PCB Layout', '3D Board Viewer', 'SPICE Sim', 'Gerber Viewer', 'Calculators']) {
    await openTab(page, tab);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  }
});

test('a large project opens, moves and is checked', async ({ page }, info) => {
  await newProject(page, 'Seed', DEMO);
  const file = info.outputPath('large.floz');
  await fs.writeFile(file, JSON.stringify(repeatProject(await stored(page), 4, 5)));
  const choosing = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await choosing).setFiles(file);
  await expect(page.getByText('Opened large.floz')).toBeVisible();
  await openTab(page, 'PCB Layout');
  await expect(page.getByText('Components: 380')).toBeVisible();

  // Moving the view must stay smooth, also without a graphics card
  const box = (await page.getByTestId('pcb-canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down({ button: 'right' });
  const start = Date.now();
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(box.x + box.width / 2 + i * 6, box.y + box.height / 2 + i * 3);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  expect((Date.now() - start) / 20).toBeLessThan(250);
  await page.mouse.up({ button: 'right' });

  await page.keyboard.press('F9');
  await expect(page.getByTestId('drc-panel').getByRole('status')).toContainText('57', { timeout: 20_000 });
  await openTab(page, '3D Board Viewer');
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
});
