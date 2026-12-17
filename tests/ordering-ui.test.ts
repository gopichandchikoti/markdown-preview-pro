export {};
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./helpers/app');

async function fresh(options = {}) { const app = await bootApp(options); await app.ready(); return app; }
const shuffled = (count:number) => Array.from({ length: count }, (_, i) => i + 1)
  .sort((a, b) => ((a * 7919) % 31) - ((b * 7919) % 31));
const labels = (app:any) => app.rows().map((row:HTMLElement) => row.title);

test('regression: a batch of 30 lessons lists in natural lesson order, not storage order', async () => {
  const app = await fresh();
  const folder = app.w.snapshot.folders[0].id;
  await app.w.repository.importDocuments(folder, shuffled(30).map((n:number) => ({ name: 'Day ' + n, content: '# Day ' + n })));
  await app.w.refresh();
  const days = labels(app).filter((name:string) => name.startsWith('Day '));
  assert.deepEqual(days, Array.from({ length: 30 }, (_, i) => 'Day ' + (i + 1) + '.md'));
  app.close();
});

test('stored custom order wins over names: README, ROADMAP, SETUP, TRACKER, CAPSTONE stay in course order', async () => {
  const app = await fresh();
  const folder = app.w.snapshot.folders[0].id;
  const course = ['CAPSTONE', 'TRACKER', 'README', 'SETUP', 'ROADMAP'];
  const rank:Record<string,number> = { README: 1, ROADMAP: 2, SETUP: 3, TRACKER: 4, CAPSTONE: 5 };
  await app.w.repository.change((s:WorkspaceSnapshot) => { for (const name of course) s.documents.push({ id: 'doc-' + name,
    folderId: folder, name: name + '.md', titleMode: 'manual', content: '', revision: 'r', createdAt: 1, updatedAt: 1,
    sortOrder: rank[name] }); });
  await app.w.refresh();
  assert.deepEqual(labels(app).filter((n:string) => /^[A-Z]+\.md$/.test(n)),
    ['README.md', 'ROADMAP.md', 'SETUP.md', 'TRACKER.md', 'CAPSTONE.md']);
  app.close();
});

async function withDays(count = 3) {
  const app = await fresh();
  const folder = app.w.snapshot.folders[0].id;
  await app.w.repository.importDocuments(folder, Array.from({ length: count }, (_, i) => ({ name: 'Day ' + (i + 1), content: '' })));
  await app.w.refresh(); app.w.select({ kind: 'folders', id: folder }); await app.settle();
  return { app, folder, days: () => labels(app).filter((n:string) => n.startsWith('Day ')) };
}

test('the sort menu orders the selected folder, remembers the choice, and lists every mode', async () => {
  const { app, folder, days } = await withDays();
  const sort = app.$('explorerSort') as HTMLSelectElement;
  assert.deepEqual([...sort.options].map(o => o.value),
    ['custom', 'name-asc', 'name-desc', 'created-desc', 'created-asc', 'modified-desc', 'modified-asc']);
  assert.equal(sort.value, 'custom');
  sort.value = 'name-desc'; sort.dispatchEvent(new app.window.Event('change', { bubbles: true })); await app.settle();
  assert.deepEqual(days(), ['Day 3.md', 'Day 2.md', 'Day 1.md']);
  assert.equal(app.w.state.sort[folder], 'name-desc');
  assert.equal(JSON.parse(app.window.localStorage.getItem('md-preview-pro-workspace-ui')).sort[folder], 'name-desc');
  assert.match(sort.getAttribute('aria-label'), /My Notes/);
  app.close();
});

test('Alt+Arrow keys move the focused item, keep focus on it and announce the new position', async () => {
  const { app, folder, days } = await withDays();
  app.row('Day 1.md').focus();
  app.key(app.row('Day 1.md'), 'ArrowDown', { altKey: true });
  await app.until(() => days()[1] === 'Day 1.md', 'Day 1 to move down');
  assert.deepEqual(days(), ['Day 2.md', 'Day 1.md', 'Day 3.md']);
  assert.equal(app.document.activeElement?.getAttribute('title'), 'Day 1.md');
  assert.match(app.$('workspaceNotice').textContent, /Day 1\.md/);
  const sort = app.$('explorerSort') as HTMLSelectElement;
  sort.value = 'name-desc'; sort.dispatchEvent(new app.window.Event('change', { bubbles: true })); await app.settle();
  app.row('Day 3.md').focus(); app.key(app.row('Day 3.md'), 'ArrowDown', { altKey: true });
  await app.until(() => days()[1] === 'Day 3.md', 'Day 3 to move below Day 2');
  assert.equal(app.w.sortMode(folder), 'custom');
  assert.equal(sort.value, 'custom');
  app.close();
});

function dropOn(app:any, source:HTMLElement, target:HTMLElement, fraction:number) {
  target.getBoundingClientRect = () => ({ top: 0, bottom: 20, height: 20, left: 0, right: 100, width: 100, x: 0, y: 0,
    toJSON() { return this; } });
  const transfer = app.transfer();
  const fire = (type:string, node:HTMLElement) => { const event = new app.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: transfer }); Object.defineProperty(event, 'clientY', { value: fraction * 20 });
    node.dispatchEvent(event); };
  fire('dragstart', source); fire('dragover', target); fire('drop', target); fire('dragend', source);
}

test('dragging onto the top or bottom half of a file places the item before or after it', async () => {
  const { app, days } = await withDays();
  dropOn(app, app.row('Day 3.md'), app.row('Day 1.md'), 0.2);
  await app.until(() => days()[0] === 'Day 3.md', 'Day 3 before Day 1');
  assert.deepEqual(days(), ['Day 3.md', 'Day 1.md', 'Day 2.md']);
  dropOn(app, app.row('Day 3.md'), app.row('Day 2.md'), 0.8);
  await app.until(() => days()[2] === 'Day 3.md', 'Day 3 after Day 2');
  assert.deepEqual(days(), ['Day 1.md', 'Day 2.md', 'Day 3.md']);
  assert.deepEqual(app.errors, []);
  app.close();
});

test('a backup whose file name lacks .md is refused with a message that names the file', async () => {
  const app = await fresh();
  const backup = { format: 'md-preview-pro', version: 1, metadata: { schemaVersion: 1 },
    folders: [{ id: 'f', parentId: null, name: 'Course', createdAt: 1, updatedAt: 1, sortOrder: 0 }],
    documents: [{ id: 'd', folderId: 'f', name: 'README', titleMode: 'manual', content: '', revision: 'r',
      createdAt: 1, updatedAt: 1, sortOrder: 0 }] };
  app.setFiles(app.$('backupFile'), [app.fileOf('course.json', 'application/json', JSON.stringify(backup))]);
  await app.until(() => /README/.test(app.$('workspaceNotice').textContent), 'named error');
  assert.match(app.$('workspaceNotice').textContent, /“README”.*\.md/);
  assert.equal(app.dialogOpen(), false);
  app.close();
});
