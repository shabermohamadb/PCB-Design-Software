/** The desktop app: real files on disk, the native menu and closing with unsaved work */
import { _electron, ElectronApplication, expect, Page, test } from '@playwright/test';
import fs from 'fs/promises';
import path from 'path';
import { clickAt, DEMO, openTab, placePart } from './app';

interface Desktop {
  app: ElectronApplication;
  page: Page;
  problems: string[];
}

// APP_PATH tests a packaged program instead of the build in this folder
async function start(folder: string, files: string[] = []): Promise<Desktop> {
  const packaged = process.env.APP_PATH;
  const app = await _electron.launch({
    executablePath: packaged,
    args: [...(packaged ? [] : ['.']), '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${path.join(folder, 'profile')}`, ...files],
  });
  const page = await app.firstWindow();
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.stack ?? e.message));
  page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()}`));
  return { app, page, problems };
}

/** The answers the native dialogs will give */
const answer = (app: ElectronApplication, answers: { save?: string; open?: string; closing?: number }) =>
  app.evaluate(({ dialog }, a) => {
    if (a.save) dialog.showSaveDialog = (async () => ({ canceled: false, filePath: a.save })) as any;
    if (a.open) dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [a.open] })) as any;
    if (a.closing !== undefined) dialog.showMessageBoxSync = (() => a.closing) as any;
  }, answers);

/** Ends the program without saving; its question would otherwise wait for an answer */
async function quit(app: ElectronApplication) {
  await answer(app, { closing: 1 });
  await app.close();
}

const menu = (app: ElectronApplication, label: string) =>
  app.evaluate(({ Menu }, text) => {
    const item = Menu.getApplicationMenu()!.items.flatMap((m) => m.submenu?.items ?? []).find((i) => i.label === text);
    if (!item) throw new Error(`No menu entry ${text}`);
    item.click();
  }, label);

async function create(page: Page, name: string, template?: string) {
  await page.getByRole('button', { name: 'New Project' }).first().click({ timeout: 20_000 });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').first().fill(name);
  if (template) await dialog.locator('select').first().selectOption({ label: template });
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
}

test('saves to a file, keeps saving to it, and opens it in a new start', async ({}, info) => {
  const folder = info.outputDir;
  const file = path.join(folder, 'My Board.floz');
  let { app, page, problems } = await start(folder);
  await create(page, 'My Board');
  await placePart(page, 'Resistor', { x: 80, y: 60 });
  await answer(app, { save: file });
  await page.keyboard.press('Control+s');
  await expect.poll(() => fs.readFile(file, 'utf-8').catch(() => '')).toContain('"R1"');

  await answer(app, { save: path.join(folder, 'never.floz') });
  await placePart(page, 'LED', { x: 120, y: 60 });
  await menu(app, 'Save Project');
  await expect.poll(() => fs.readFile(file, 'utf-8')).toContain('"D1"');
  expect((await fs.readdir(folder)).filter((f) => f !== 'profile')).toEqual(['My Board.floz']);
  expect(problems).toEqual([]);
  await quit(app);

  // Another profile stands for another computer: everything has to come from the file
  await fs.rename(path.join(folder, 'profile'), path.join(folder, 'old-profile'));
  ({ app, page, problems } = await start(folder, [file]));
  await expect(page.getByTestId('schematic-canvas')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Symbols: 2')).toBeVisible();
  expect(problems).toEqual([]);
  await quit(app);
});

test('asks before closing with unsaved changes', async ({}, info) => {
  const folder = info.outputDir;
  const file = path.join(folder, 'Guard.floz');
  const { app, page } = await start(folder);
  await create(page, 'Guard');
  await placePart(page, 'Resistor', { x: 80, y: 60 });
  const title = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle());
  await expect.poll(title).toContain('unsaved');

  const close = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await answer(app, { closing: 2 });
  await close();
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();

  const closed = app.waitForEvent('close');
  await answer(app, { closing: 0, save: file });
  await close();
  await closed;
  expect(await fs.readFile(file, 'utf-8')).toContain('"R1"');
});

test('shows the reference board in 3D, checks it and exports it', async ({}, info) => {
  const folder = info.outputDir;
  const { app, page, problems } = await start(folder);
  await create(page, 'Demo', DEMO);
  await openTab(page, '3D Board Viewer');
  await page.waitForTimeout(4000);
  await page.screenshot({ path: info.outputPath('3d.png') });
  await menu(app, 'Run Design Rules Check (DRC)');
  await expect(page.getByTestId('drc-panel').getByRole('status')).toContainText('Clean', { timeout: 20_000 });
  await answer(app, { save: path.join(folder, 'fab.zip') });
  await page.keyboard.press('Control+e');
  await page.getByRole('button', { name: 'Save Fabrication ZIP' }).click();
  await expect.poll(async () => (await fs.readFile(path.join(folder, 'fab.zip')).catch(() => Buffer.alloc(0))).subarray(0, 2).toString()).toBe('PK');
  expect(problems).toEqual([]);
  await quit(app);
});

test('a damaged file is refused and nothing is lost', async ({}, info) => {
  const folder = info.outputDir;
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, 'bad.floz');
  await fs.writeFile(file, '{"metadata"');
  const { app, page } = await start(folder);
  await create(page, 'Safe');
  await answer(app, { open: file });
  await menu(app, 'Open Project...');
  await expect(page.getByRole('alert').filter({ hasText: 'not a readable project file' })).toBeVisible();
  await clickAt(page, 'schematic-canvas', { x: 20, y: 20 });
  await quit(app);
});
