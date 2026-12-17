import { test, expect, type Page } from '@playwright/test';

async function ready(page:Page) { await page.goto('/'); await page.waitForFunction(() => Boolean(globalThis.Workspace)); }
async function reload(page:Page) { await page.reload(); await page.waitForFunction(() => Boolean(globalThis.Workspace)); }
const row = (page:Page, name:string) => page.locator(`#explorerTree [role=treeitem][title="${name}"]`);
const titles = (page:Page) => page.locator('#explorerTree [role=treeitem]')
  .evaluateAll(nodes => nodes.map(node => node.getAttribute('title') || ''));
const days = async (page:Page) => (await titles(page)).filter(name => name.startsWith('Day '));
const lessons = (numbers:number[]) => numbers.map(n => ({ name: `Day ${n}.md`, mimeType: 'text/markdown', buffer: Buffer.from(`# Day ${n}`) }));
const inOrder = (count:number) => Array.from({ length: count }, (_, i) => `Day ${i + 1}.md`);

test('30 lessons picked in shuffled order list as Day 1 … Day 30 and keep that order after reload', async ({ page }) => {
  await ready(page);
  const shuffled = Array.from({ length: 30 }, (_, i) => i + 1).sort((a, b) => ((a * 7919) % 31) - ((b * 7919) % 31));
  await page.locator('#markdownFiles').setInputFiles(lessons(shuffled));
  await expect.poll(() => days(page)).toEqual(inOrder(30));
  await reload(page);
  await expect.poll(() => days(page)).toEqual(inOrder(30));
});

test('a folder sort choice applies at once, is named for its folder and survives a reload', async ({ page }) => {
  await ready(page);
  await page.locator('#markdownFiles').setInputFiles(lessons([2, 10, 1]));
  await expect.poll(() => days(page)).toEqual(['Day 1.md', 'Day 2.md', 'Day 10.md']);
  const sort = page.getByRole('combobox', { name: 'Sort items in My Notes' });
  await sort.selectOption('name-desc');
  await expect.poll(() => days(page)).toEqual(['Day 10.md', 'Day 2.md', 'Day 1.md']);
  await reload(page);
  await expect(sort).toHaveValue('name-desc');
  await expect.poll(() => days(page)).toEqual(['Day 10.md', 'Day 2.md', 'Day 1.md']);
});

test('Alt+Down moves the focused file, keeps focus, announces the position and persists', async ({ page }) => {
  await ready(page);
  await page.locator('#markdownFiles').setInputFiles(lessons([1, 2, 3]));
  await expect.poll(() => days(page)).toEqual(inOrder(3));
  await row(page, 'Day 1.md').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => days(page)).toEqual(['Day 2.md', 'Day 1.md', 'Day 3.md']);
  await expect(row(page, 'Day 1.md')).toBeFocused();
  await expect(page.locator('#workspaceNotice')).toContainText('Moved “Day 1.md” to position');
  await reload(page);
  await expect.poll(() => days(page)).toEqual(['Day 2.md', 'Day 1.md', 'Day 3.md']);
});

test('dragging a file onto the top edge of another places it before that file', async ({ page }) => {
  await ready(page);
  await page.locator('#markdownFiles').setInputFiles(lessons([1, 2, 3]));
  await expect.poll(() => days(page)).toEqual(inOrder(3));
  await row(page, 'Day 3.md').dragTo(row(page, 'Day 1.md'), { targetPosition: { x: 40, y: 3 } });
  await expect.poll(() => days(page)).toEqual(['Day 3.md', 'Day 1.md', 'Day 2.md']);
  await reload(page);
  await expect.poll(() => days(page)).toEqual(['Day 3.md', 'Day 1.md', 'Day 2.md']);
});

test('a backup file name without .md is refused with a message naming that file', async ({ page }) => {
  await ready(page);
  const before = await page.evaluate(() => JSON.stringify(Workspace.snapshot.documents));
  const backup = { format: 'md-preview-pro', version: 1, metadata: { schemaVersion: 1 },
    folders: [{ id: 'f', parentId: null, name: 'Course', createdAt: 1, updatedAt: 1, sortOrder: 0 }],
    documents: [{ id: 'd', folderId: 'f', name: 'README', titleMode: 'manual', content: '', revision: 'r',
      createdAt: 1, updatedAt: 1, sortOrder: 0 }] };
  await page.locator('#backupFile').setInputFiles({ name: 'course.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.locator('#workspaceNotice')).toContainText('“README” needs the .md extension');
  await expect(page.locator('#workspaceDialog')).toBeHidden();
  expect(await page.evaluate(() => JSON.stringify(Workspace.snapshot.documents))).toBe(before);
});

const coursePath = process.env.MDPP_COURSE_BACKUP;
test('acceptance: the real course backup restores in course order', async ({ page }) => {
  test.skip(!coursePath, 'set MDPP_COURSE_BACKUP to a course backup to run');
  const bytes = require('node:fs').readFileSync(coursePath);
  await ready(page);
  await page.locator('#backupFile').setInputFiles({ name: 'course.json', mimeType: 'application/json', buffer: bytes });
  await page.getByLabel('Import mode').selectOption('replace');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.locator('#workspaceNotice')).toContainText('Workspace imported');
  for (const folder of await page.evaluate(() => Workspace.snapshot.folders.map(f => f.id)))
    await page.evaluate(id => Workspace.expand(id, true), folder);
  const names = await titles(page);
  expect(names.filter(n => /^(README|ROADMAP|SETUP|TRACKER|CAPSTONE)/i.test(n)).map(n => n.replace(/\.md$/i, '').toUpperCase()))
    .toEqual(['README', 'ROADMAP', 'SETUP', 'TRACKER', 'CAPSTONE']);
  expect(names.filter(n => /^\d+/.test(n)).map(n => Number.parseInt(n, 10))).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
});
