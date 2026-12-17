export {};
import { test, expect } from '@playwright/test';
async function ready(page:import('@playwright/test').Page) {
  await page.goto('/'); await page.waitForFunction(() => Boolean(globalThis.Workspace));
}
test('new-file transition pauses editing until the created document is active', async ({ page }) => {
  await ready(page);
  const originalId = await page.evaluate(() => Workspace.state.active);
  const editor = page.locator('#editor');
  await editor.fill('Original document'); await expect(page.locator('#saveStatus')).toHaveText('Saved');
  await page.evaluate(() => {
    const create = Workspace.repository.createDocument.bind(Workspace.repository);
    Workspace.repository.createDocument = async (...args:Parameters<RepositoryAdapter['createDocument']>) => {
      await new Promise<void>(resolve => { window.releaseDocumentCreation = resolve; });
      return create(...args);
    };
  });
  await page.locator('#tabNew').click();
  await expect(editor).toBeDisabled();
  await page.evaluate(() => window.releaseDocumentCreation());
  await expect(page.getByRole('tab')).toHaveCount(2);
  await editor.fill('# Newly created document');
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
  expect(await page.evaluate(id => ({ original:Workspace.snapshot.documents.find(d => d.id === id)?.content,
    active:Workspace.active()?.content }), originalId))
    .toEqual({ original:'Original document', active:'# Newly created document' });
});
test('Explorer duplicates a selected folder and its document subtree', async ({ page }) => {
  await ready(page);
  await page.locator('#editor').fill('Folder original');
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
  await page.getByRole('button', {name:'Duplicate folder',exact:true}).click();
  await expect(page.getByRole('treeitem', {name:/My Notes \(2\)/})).toBeVisible();
  const result = await page.evaluate(async () => {
    const snapshot = await Workspace.repository.snapshot();
    return { folders:snapshot.folders.length, contents:snapshot.documents.map(d => d.content),
      ids:new Set([...snapshot.folders, ...snapshot.documents].map(r => r.id)).size };
  });
  expect(result).toEqual({folders:2,contents:['Folder original','Folder original'],ids:4});
});
test('phase 2: welcome-guide initialization, nested Explorer CRUD, tab identity and empty state', async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('tab')).toHaveCount(1);
  expect(await page.evaluate(() => Workspace.snapshot.documents[0].content)).toMatch(/^# Welcome to MD Preview Pro/);
  await page.reload(); await page.waitForFunction(() => Boolean(globalThis.Workspace));
  expect(await page.evaluate(() => Workspace.snapshot.documents.length)).toBe(1);
  await page.getByRole('button', { name: 'New folder', exact: true }).click();
  await page.getByLabel('Folder name', { exact: true }).fill('Projects');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('treeitem', { name: /Projects/ })).toBeVisible();
  await page.locator('#explorerNew').click(); await expect(page.getByRole('tab')).toHaveCount(2);
  const id = await page.evaluate(() => Workspace.state.active);
  await page.locator('#action-rename').click(); await page.getByLabel('File name (.md)').fill('Project');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Project.md', exact: true })).toBeVisible();
  expect(await page.evaluate(() => Workspace.state.active)).toBe(id);
  await page.getByRole('treeitem', { name: /Project\.md/ }).click();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await page.getByRole('button', { name: 'Close Project.md', exact: true }).click();
  expect(await page.evaluate(() => Workspace.snapshot.documents.length)).toBe(2);
  await page.getByRole('button', { name: 'Close Untitled 1.md', exact: true }).click();
  await expect(page.locator('#emptyWorkspace')).toBeVisible();
});
test('phase 6: workspace export/replace round trip and malformed import leaves data unchanged', async ({ page }) => {
  await ready(page); await page.locator('#editor').fill('# Backup body\n\nExact bytes');
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
  const saved = await page.evaluate(() => WorkspaceBackup.encode(Workspace.snapshot));
  const download = page.waitForEvent('download'); await page.locator('#exportWorkspace').click();
  const file = await download; expect(file.suggestedFilename()).toBe('md-preview-pro-workspace.json');
  const fs = require('node:fs/promises');
  const bytes = await fs.readFile(await file.path()); expect(JSON.parse(bytes.toString())).toEqual(saved);
  await page.locator('#editor').fill('Replace me'); await expect(page.locator('#saveStatus')).toHaveText('Saved');
  await page.locator('#backupFile').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: bytes });
  await expect(page.locator('#workspaceDialog')).toBeVisible();
  await page.getByLabel('Import mode').selectOption('replace'); await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.locator('#editor')).toHaveValue('# Backup body\n\nExact bytes');
  const before = await page.evaluate(() => JSON.stringify(Workspace.snapshot.documents));
  await page.locator('#backupFile').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"version":1,"version":2}') });
  await expect(page.locator('#workspaceNotice')).toContainText('Backup must be valid JSON');
  expect(await page.evaluate(() => JSON.stringify(Workspace.snapshot.documents))).toBe(before);
});
const whitePixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const redPixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAP8AAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const sharedImage = 'shared-pixel';
const imageNote = '![Pixel](#img-shared-pixel)\n\n`![literal](#img-shared-pixel)`\n\n```text\n![example](#img-shared-pixel)\n```';
test('a pending image paste cannot insert into another tab', async ({ page }) => {
  await ready(page);
  await page.locator('#editor').fill('First note');
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
  await page.locator('#tabNew').click();
  await page.locator('#editor').fill('Second note');
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
  const before = await page.evaluate(async () => ({
    docs:(await Workspace.repository.snapshot()).documents, images:await Workspace.images!.all()
  }));
  await page.getByRole('tab').first().click();
  await page.evaluate(data => {
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (blob:Blob) {
      window.releaseDocumentCreation = () => read.call(this, blob);
    };
    const bytes = Uint8Array.from(atob(data.split(',')[1]), c => c.charCodeAt(0));
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([bytes], 'pixel.gif', { type:'image/gif' }));
    UI.area('editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData:clipboard, bubbles:true, cancelable:true }));
  }, whitePixel);
  await page.waitForFunction(() => typeof window.releaseDocumentCreation === 'function');
  await page.getByRole('tab').last().click();
  await page.evaluate(() => window.releaseDocumentCreation());
  await expect(page.locator('#editor')).toHaveValue('Second note');
  await expect(page.locator('#toast')).toContainText(/could not|cancel/i);
  expect(await page.evaluate(async () => ({
    docs:(await Workspace.repository.snapshot()).documents, images:await Workspace.images!.all()
  }))).toEqual(before);
});
test('two real IndexedDB connections cannot both attach an image at 299 records', async ({ page }) => {
  await ready(page);
  const result = await page.evaluate(async data => {
    const w = Workspace;
    const source = w.active()!;
    const second = await w.repository.createDocument(source.folderId, 'Second original', 'Second.md');
    const other = new WorkspaceRepository.Repository(await WorkspaceDB.openDatabase());
    try {
      const count = await w.images!.count();
      const images = Array.from({ length:299 - count }, (_, index) => ({ id:'fixture-image-' + index, data }));
      await WorkspaceDB.withImages(w.repository.db, 'readwrite', (_, store) => WorkspaceImages.stageNew(store, images));
      const outcomes = await Promise.allSettled([
        w.repository.saveAttached(source.id, source.revision, '![A](#img-attach-a)', [{id:'attach-a',data}]),
        other.saveAttached(second.id, second.revision, '![B](#img-attach-b)', [{id:'attach-b',data}])
      ]);
      const snapshot = await w.repository.snapshot();
      return { count:await w.images!.count(), retained:await Promise.all(['attach-a','attach-b'].map(id => w.images!.get(id))),
        reports:outcomes.map((outcome, index) => {
          const original = [source, second][index];
          const expected = outcome.status === 'fulfilled' ? outcome.value : original;
          return { outcome:outcome.status, contentMatches:snapshot.documents.find(d => d.id === original.id)?.content === expected.content,
            revisionMatches:snapshot.documents.find(d => d.id === original.id)?.revision === expected.revision };
        }) };
    } finally { other.close(); }
  }, whitePixel);
  expect(result.count).toBe(300);
  expect(result.retained.filter(Boolean)).toEqual([whitePixel]);
  expect(result.reports.map(report => report.outcome).sort()).toEqual(['fulfilled','rejected']);
  expect(result.reports.every(report => report.contentMatches && report.revisionMatches)).toBe(true);
});
test('HTML export keeps the original filename and embedded image during a tab switch', async ({ page }) => {
  await ready(page);
  await page.evaluate(async ([id, data]) => {
    const w = Workspace;
    await w.images!.put(data, id);
    const original = w.active()!;
    const named = await w.repository.rename('documents', original.id, 'First note.md', original.revision);
    await w.repository.save(named.id, named.revision, '![Local](#img-shared-pixel)');
    const next = await w.repository.createDocument(named.folderId, 'Second body', 'Second note.md');
    await w.refresh(); w.activate(next.id); w.activate(named.id);
    const store = w.images!;
    const get = store.get.bind(store);
    store.get = async id => {
      if (id === 'shared-pixel') await new Promise<void>(resolve => { window.releaseDocumentCreation = resolve; });
      return get(id);
    };
    void exportHtmlPage();
  }, [sharedImage,whitePixel]);
  await page.waitForFunction(() => typeof window.releaseDocumentCreation === 'function');
  await page.getByRole('tab', { name:'Second note.md', exact:true }).click();
  await expect(page.locator('#editor')).toHaveValue('Second body');
  const downloading = page.waitForEvent('download');
  await page.evaluate(() => window.releaseDocumentCreation());
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('First note.html');
  const html = await require('node:fs/promises').readFile(await download.path(), 'utf8');
  expect(html).toContain(whitePixel);
  expect(html).toContain('<title>First note</title>');
});
async function imageBackup(page:import('@playwright/test').Page) {
  await ready(page);
  await page.evaluate(async ([id, data]) => { await Workspace.images!.put(data, id); }, [sharedImage, whitePixel]);
  await page.locator('#editor').fill(imageNote);
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
  const original = await page.evaluate(async () => (await Workspace.repository.snapshot()).documents[0]);
  const backup = await page.evaluate(() => WorkspaceBackup.encode(Workspace.snapshot));
  backup.images = [{id:sharedImage,data:redPixel}];
  return { original, backup };
}
async function pickBackup(page:import('@playwright/test').Page, backup:BackupData) {
  await page.locator('#backupFile').setInputFiles({
    name: 'image-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup))
  });
}
test('backup Merge preserves original image bytes and remaps only imported image destinations', async ({ page }) => {
  const { original, backup } = await imageBackup(page);
  await pickBackup(page, backup);
  await page.getByRole('button', { name:'Confirm', exact:true }).click();
  await expect(page.locator('#workspaceNotice')).toHaveText('Workspace imported');
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.Workspace));
  const result = await page.evaluate(async (id) => {
    const snapshot = await Workspace.repository.snapshot();
    const imported = snapshot.documents.find(d => d.id !== id)!;
    const imageId = imported.content.match(/^!\[Pixel\]\(#img-([^)]+)\)/)?.[1] || '';
    return { original:snapshot.documents.find(d => d.id === id), imported:imported.content, imageId,
      originalImage:await Workspace.images!.get('shared-pixel'), importedImage:await Workspace.images!.get(imageId) };
  }, original.id);
  expect(result.original).toEqual(original);
  expect(result.originalImage).toBe(whitePixel);
  expect(result.imageId).not.toBe(sharedImage);
  expect(result.importedImage).toBe(redPixel);
  expect(result.imported).toBe(imageNote.replace(sharedImage, result.imageId));
});
test('backup Replace rolls back all stores when the image write aborts', async ({ page }) => {
  const { backup } = await imageBackup(page);
  const before = await page.evaluate(async () => ({
    tree:await Workspace.repository.snapshot(), images:await Workspace.images!.all()
  }));
  backup.documents[0].content = 'New text\n\n' + imageNote;
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args:Parameters<IDBObjectStore['add']>) {
      const request = add.apply(this, args);
      if (this.name === 'images') request.addEventListener('success', () => this.transaction.abort(), { once:true });
      return request;
    };
  });
  await pickBackup(page, backup);
  await page.getByLabel('Import mode').selectOption('replace');
  await page.getByRole('button', { name:'Confirm', exact:true }).click();
  await expect(page.locator('#workspaceNotice')).toContainText(/could not|failed|didn't work/i);
  expect(await page.evaluate(async () => ({
    tree:await Workspace.repository.snapshot(), images:await Workspace.images!.all()
  }))).toEqual(before);
  await expect(page.locator('#editor')).toHaveValue(imageNote);
});
test('backup refusal preserves saved state after another tab writes during confirmation', async ({ page, context }) => {
  const { backup } = await imageBackup(page);
  await pickBackup(page, backup);
  await page.getByLabel('Import mode').selectOption('replace');
  const peer = await context.newPage();
  try {
    await ready(peer);
    await peer.locator('#editor').fill('Written while the restore dialog was open');
    await expect(peer.locator('#saveStatus')).toHaveText('Saved');
    const before = await peer.evaluate(async () => ({
      tree:await Workspace.repository.snapshot(), images:await Workspace.images!.all()
    }));
    await page.getByRole('button', { name:'Confirm', exact:true }).click();
    await expect(page.locator('#workspaceNotice')).toContainText(/changed|conflict/i);
    expect(await peer.evaluate(async () => ({
      tree:await Workspace.repository.snapshot(), images:await Workspace.images!.all()
    }))).toEqual(before);
  } finally { await peer.close(); }
});
test('backup export includes an unsaved draft and restores its attachment in a fresh profile', async ({ page, browser, baseURL }) => {
  await ready(page);
  await page.locator('#editor').fill('Durable text');
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
  await page.evaluate(async ([id,data]) => {
    await Workspace.images!.put(data, id);
    Workspace.repository.save = async () => { throw new DOMException('Full', 'QuotaExceededError'); };
  }, [sharedImage, whitePixel]);
  await page.locator('#editor').fill('Draft\n\n' + imageNote);
  await expect(page.locator('#saveStatus')).toContainText('Save failed');
  const downloading = page.waitForEvent('download');
  await page.locator('#exportWorkspace').click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe('md-preview-pro-workspace.json');
  const fs = require('node:fs/promises');
  const backup:BackupData = JSON.parse(await fs.readFile(await file.path(), 'utf8'));
  expect(backup.documents.map(d => d.content).sort()).toEqual(['Draft\n\n' + imageNote, 'Durable text']);
  expect(backup.images).toEqual([{ id:sharedImage, data:whitePixel }]);
  const context = await browser.newContext({baseURL});
  try {
    const restored = await context.newPage();
    await ready(restored);
    await pickBackup(restored, backup);
    await restored.getByLabel('Import mode').selectOption('replace');
    await restored.getByRole('button', { name:'Confirm', exact:true }).click();
    await expect(restored.locator('#workspaceNotice')).toHaveText('Workspace imported');
    await restored.reload();
    await restored.waitForFunction(() => Boolean(globalThis.Workspace));
    const image = await restored.evaluate(() => Workspace.images!.get('shared-pixel'));
    expect(image).toBe(whitePixel);
    await restored.evaluate(() => Workspace.activate(Workspace.snapshot.documents.find(d => d.content.startsWith('Draft'))!.id));
    await expect(restored.locator('#preview img[data-local-image]')).toHaveAttribute('src',whitePixel);
  } finally { await context.close(); }
});
for (const [label, legacy] of [['empty', ''], ['normal', '# Legacy\r\n🌱'], ['oversized', 'x'.repeat(200001)]]) {
  test(`phase 6: real IndexedDB migrates ${label} legacy content once and preserves theme`, async ({ page }) => {
    await page.addInitScript(value => { if (!localStorage.getItem('seeded')) {
      localStorage.setItem('md-preview-pro-content', value); localStorage.setItem('md-preview-theme', 'dark');
      localStorage.setItem('seeded', 'yes');
    } }, legacy);
    await ready(page);
    expect(await page.evaluate(() => Workspace.snapshot.documents[0].content)).toBe(legacy);
    expect(await page.evaluate(() => localStorage.getItem('md-preview-pro-content'))).toBe(legacy);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.reload(); await page.waitForFunction(() => Boolean(globalThis.Workspace));
    expect(await page.evaluate(() => Workspace.snapshot.documents.length)).toBe(1);
    expect(await page.evaluate(() => Workspace.snapshot.documents[0].content)).toBe(legacy);
  });
}
test('phase 6: unavailable IndexedDB preserves legacy and can export a recovery backup', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('md-preview-pro-content', 'Legacy recovery');
    Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('denied', 'SecurityError'); } });
  });
  await page.goto('/'); await expect(page.locator('#saveStatus')).toContainText('Save failed');
  await expect(page.locator('#editor')).toHaveValue('Legacy recovery');
  await page.locator('#editor').fill('Edited recovery');
  const download = page.waitForEvent('download'); await page.locator('#exportWorkspace').click();
  const file = await download;
  const backup = JSON.parse(await require('node:fs/promises').readFile(await file.path(), 'utf8'));
  expect(backup.documents[0].content).toBe('Edited recovery');
  expect(await page.evaluate(() => localStorage.getItem('md-preview-pro-content'))).toBe('Legacy recovery');
});
async function denyStorageOnReload(page:import('@playwright/test').Page, legacy:string|null = null) {
  await page.addInitScript(value => {
    if (sessionStorage.getItem('denied-once')) return;
    sessionStorage.setItem('denied-once', '1');
    if (value !== null) localStorage.setItem('md-preview-pro-content', value);
    const factory = window.indexedDB;
    const open = factory.open.bind(factory);
    Object.defineProperty(factory, 'open', { configurable: true, value: (...args:Parameters<IDBFactory['open']>) => {
      Object.defineProperty(factory, 'open', { configurable: true, value: open });
      throw new DOMException('Denied once', 'SecurityError');
    } });
  }, legacy);
  await page.reload();
  await expect(page.locator('#saveStatus')).toContainText('Save failed');
}
for (const fallback of [null, 'Stale legacy content']) {
  test(`storage Retry preserves saved ID, revision and body with ${fallback === null ? 'the guide' : 'legacy text'}`, async ({ page }) => {
    await ready(page);
    await page.locator('#editor').fill('My durable note');
    await expect(page.locator('#saveStatus')).toHaveText('Saved');
    const original = await page.evaluate(async () => (await Workspace.repository.snapshot()).documents);
    await denyStorageOnReload(page, fallback);
    await page.locator('#retryStorage').click();
    await expect(page.locator('#editor')).toHaveValue('My durable note');
    await page.reload();
    await page.waitForFunction(() => Boolean(globalThis.Workspace));
    expect(await page.evaluate(async () => (await Workspace.repository.snapshot()).documents)).toEqual(original);
  });
}
test('storage Retry recovers the latest edit once, including an intentional empty draft', async ({ page }) => {
  await ready(page);
  const original = await page.evaluate(async () => {
    const saved = await Workspace.repository.save(Workspace.active()!.id, Workspace.active()!.revision, 'Stored original');
    Workspace.state.tabs = []; Workspace.state.active = null; Workspace.persist();
    return saved;
  });
  await denyStorageOnReload(page);
  await page.locator('#editor').fill('Draft before Retry');
  await page.evaluate(() => {
    const open = WorkspaceDB.openDatabase;
    WorkspaceDB.openDatabase = async () => {
      await new Promise<void>(resolve => { window.releaseDocumentCreation = resolve; });
      return open();
    };
  });
  await page.locator('#retryStorage').click();
  await page.evaluate(() => UI.button('retryStorage').click());
  await page.locator('#editor').fill('');
  await page.evaluate(() => window.releaseDocumentCreation());
  await expect.poll(() => page.evaluate(async () => (await globalThis.Workspace?.repository.snapshot())?.documents.length)).toBe(2);
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.Workspace));
  const documents = await page.evaluate(async () => (await Workspace.repository.snapshot()).documents);
  expect(documents.find(d => d.id === original.id)).toEqual(original);
  expect(documents.filter(d => d.id !== original.id).map(d => d.content)).toEqual(['']);
});
test('failed storage recovery stays downloadable and a second Retry saves one copy', async ({ page }) => {
  await ready(page);
  const original = await page.evaluate(async () => (await Workspace.repository.snapshot()).documents[0]);
  await denyStorageOnReload(page);
  await page.locator('#editor').fill('Recover this separately');
  await page.evaluate(() => {
    const proto = WorkspaceRepository.Repository.prototype;
    const write = proto.importDocuments;
    proto.importDocuments = async (...args:Parameters<RepositoryAdapter['importDocuments']>) => {
      proto.importDocuments = write;
      throw new DOMException('Full', 'QuotaExceededError');
    };
  });
  await page.locator('#retryStorage').click();
  await expect(page.locator('#recoveryDraft')).toBeVisible();
  await expect(page.locator('#editor')).toHaveValue(original.content);
  expect(await page.evaluate(async () => (await Workspace.repository.snapshot()).documents)).toEqual([original]);
  const downloading = page.waitForEvent('download');
  await page.locator('#downloadRecoveryDraft').click();
  expect(await require('node:fs/promises').readFile(await (await downloading).path(), 'utf8')).toBe('Recover this separately');
  await page.locator('#retryRecoveryDraft').click();
  await expect(page.locator('#recoveryDraft')).toBeHidden();
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.Workspace));
  const documents = await page.evaluate(async () => (await Workspace.repository.snapshot()).documents);
  expect(documents.find(d => d.id === original.id)).toEqual(original);
  expect(documents.filter(d => d.id !== original.id).map(d => d.content)).toEqual(['Recover this separately']);
});
test('phase 5: same-origin windows sync and concurrent edits recover without overwriting remote', async ({ page, context }) => {
  await ready(page);
  const other = await context.newPage(); await ready(other);
  const editor = page.locator('#editor');
  await editor.fill('Remote shared version');
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
  await expect(other.locator('#editor')).toHaveValue('Remote shared version');
  // Freeze the local timer while a second window commits a competing edit.
  await page.evaluate(() => {
    UI.area('editor').value = 'Local competing edits'; EditorBridge.changed(Workspace);
    const s = EditorBridge.session(Workspace); if (s) clearTimeout(s.timer);
  });
  await other.locator('#editor').fill('Remote winner');
  await expect(other.locator('#saveStatus')).toHaveText('Saved');
  await page.evaluate(() => Workspace.refreshExternal?.());
  await expect(page.locator('#saveStatus')).toHaveText(/Conflict/);
  await expect(editor).toHaveValue('Local competing edits');
  await page.getByRole('button', { name: 'Keep local as a recovered file' }).click();
  await expect(page.getByRole('tab', { selected: true })).toHaveText(/Recovered/);
  expect(await page.evaluate(async () => (await Workspace.repository.snapshot()).documents.map(d => d.content).sort()))
    .toEqual(['Local competing edits', 'Remote winner']);
  await other.close();
});
test('phase 5: quota errors retain drafts, block close, and retry only claims Saved after durable success', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    Workspace.realSave = Workspace.repository.save.bind(Workspace.repository);
    Workspace.repository.save = async () => { throw new DOMException('quota', 'QuotaExceededError'); };
  });
  await page.locator('#editor').fill('Precious unsaved draft');
  await expect(page.locator('#saveStatus')).toHaveText(/Save failed/);
  await page.getByRole('button', { name: 'Close Untitled 1.md', exact: true }).click();
  await expect(page.getByRole('tab')).toHaveCount(1);
  await expect(page.locator('#editor')).toHaveValue('Precious unsaved draft');
  const downloading = page.waitForEvent('download'); await page.locator('#exportWorkspace').click();
  const backup = JSON.parse(await require('node:fs/promises').readFile(await (await downloading).path(), 'utf8'));
  expect(backup.documents.some((d:WorkspaceDocument) => d.content === 'Precious unsaved draft')).toBe(true);
  await page.evaluate(() => { if (Workspace.realSave) Workspace.repository.save = Workspace.realSave; });
  await page.getByRole('button', { name: 'Retry save / storage' }).click();
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
  await page.reload(); await expect(page.locator('#editor')).toHaveValue('Precious unsaved draft');
});
test('phase 6: file move/duplicate/subtree delete are actionable and keep persistent identities', async ({ page }) => {
  await ready(page); const id = await page.evaluate(() => Workspace.state.active);
  await page.locator('#editor').fill('Move this body'); await expect(page.locator('#saveStatus')).toHaveText('Saved');
  await page.evaluate(async () => {
    const child = await Workspace.repository.createFolder(Workspace.snapshot.folders[0].id, 'Destination');
    await Workspace.refresh(); Workspace.activate(Workspace.state.active || ''); window.destination = child.id;
  });
  await page.locator('#action-move').click(); await page.getByLabel('Destination folder').selectOption(await page.evaluate(() => window.destination));
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect.poll(() => page.evaluate(() => Workspace.active()?.folderId)).toBe(await page.evaluate(() => window.destination));
  expect(await page.evaluate(() => Workspace.state.active)).toBe(id);
  await page.locator('#action-duplicate').click(); await expect(page.getByRole('tab')).toHaveCount(2);
  expect(await page.evaluate(() => Workspace.state.active)).not.toBe(id);
  await page.getByRole('treeitem', { name: /Destination/ }).click();
  await page.locator('#action-delete').click(); await expect(page.locator('#workspaceDialog')).toContainText('all nested folders and files');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await page.evaluate(() => Workspace.snapshot.documents.length)).toBe(2);
  await page.locator('#action-delete').click(); await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.locator('#emptyWorkspace')).toBeVisible();
  expect(await page.evaluate(async () => (await Workspace.repository.snapshot()).documents.length)).toBe(0);
});
test('phase 6: synchronization refreshes through IndexedDB when BroadcastChannel is unavailable', async ({ page, context }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'BroadcastChannel', {value:undefined}); });
  await ready(page); const other = await context.newPage(); await ready(other);
  await other.locator('#editor').fill('Polling fallback'); await expect(other.locator('#saveStatus')).toHaveText('Saved');
  await expect(page.locator('#editor')).toHaveValue('Polling fallback', { timeout: 10000 }); await other.close();
});
test('idle sync and a text save avoid whole-workspace reads and preserve the tab and tree nodes', async ({ page }) => {
  await ready(page);
  const evidence = await page.evaluate(async () => {
    const w = Workspace;
    const active = w.active()!;
    await w.repository.change(state => {
      for (let i = 0; i < 401; i++) state.documents.push({ ...active, id:'fixture-' + i,
        name:'Fixture ' + i + '.md', content:'12345678\n'.repeat(888) });
    });
    await w.refresh();
    const tab = UI.html('tab-' + active.id);
    const tree = UI.html('explorerTree').firstElementChild;
    const original = IDBObjectStore.prototype.getAll;
    let reads = 0;
    IDBObjectStore.prototype.getAll = function (...args:Parameters<IDBObjectStore['getAll']>) {
      reads++;
      return original.apply(this, args);
    };
    try {
      const start = performance.now();
      for (let i = 0; i < 5; i++) await w.refreshExternal?.();
      const idleMs = performance.now() - start;
      const source = UI.area('editor');
      source.value = 'Changed content';
      source.dispatchEvent(new Event('input', { bubbles:true }));
      const saveStart = performance.now();
      const saved = await EditorBridge.flush(w);
      return { reads, idleMs, saveMs:performance.now() - saveStart, saved,
        sameNodes:tab === UI.html('tab-' + active.id) && tree === UI.html('explorerTree').firstElementChild };
    } finally { IDBObjectStore.prototype.getAll = original; }
  });
  expect(evidence).toMatchObject({ reads:0, saved:true, sameNodes:true });
  await test.info().attach('402-note probe', { body:JSON.stringify(evidence), contentType:'application/json' });
  await page.reload();
  await expect(page.locator('#editor')).toHaveValue('Changed content');
});
test('phase 4: title suggestions are explicit, collision safe and respect manual ownership; tab keys work', async ({ page }) => {
  await ready(page);
  const editor = page.getByRole('textbox', { name: 'Markdown source', exact: true });
  await editor.fill('# My Project');
  await expect(page.locator('#suggestedName')).toHaveText('Suggested name: My Project.md');
  await page.getByRole('button', { name: 'Use suggested name' }).click();
  await expect(page.getByRole('tab', { name: 'My Project.md', exact: true })).toBeVisible();
  await editor.fill('# Different Project');
  await page.evaluate(() => WorkspaceTitle.update(Workspace));
  await expect(page.locator('#acceptTitle')).toBeHidden();
  await page.locator('#tabNew').click(); await editor.fill('# My Project');
  await expect(page.locator('#suggestedName')).toHaveText('Suggested name: My Project (2).md');
  await page.getByRole('tab', { selected: true }).focus(); await page.keyboard.press('Home');
  await expect(editor).toHaveValue('# Different Project');
  await page.keyboard.press('End'); await expect(editor).toHaveValue('# My Project');
  const result = await page.evaluate(() => {
    const zero = new KeyboardEvent('keydown', { key: '0', ctrlKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(zero);
    const first = new KeyboardEvent('keydown', { key: '1', ctrlKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(first); return [zero.defaultPrevented, first.defaultPrevented];
  });
  expect(result).toEqual([false, true]); await expect(editor).toHaveValue('# Different Project');
});
test('phase 3: 20 documents, 12 ordered tabs, independent content, caret, scroll and tasks', async ({ page }) => {
  await ready(page);
  await page.evaluate(async () => {
    const w = Workspace; const root = w.snapshot.folders[0].id;
    const a = await w.repository.createFolder(root, 'Level 2');
    const b = await w.repository.createFolder(a.id, 'Level 3');
    for (let i = 1; i < 20; i++) {
      const doc = await w.repository.createDocument([root, a.id, b.id][i % 3], `# File ${i}\n\n- [ ] Task ${i}`);
      if (i < 12) { await w.refresh(); w.activate(doc.id); }
    }
    await w.refresh();
  });
  await expect(page.getByRole('tab')).toHaveCount(12);
  const order = await page.evaluate(() => [...Workspace.state.tabs]);
  const editor = page.getByRole('textbox', { name: 'Markdown source', exact: true });
  await page.evaluate(() => Workspace.activate(Workspace.state.tabs[0]));
  await editor.fill('# Alpha\n\n' + 'long line\n'.repeat(100));
  await editor.evaluate((e:HTMLTextAreaElement) => { e.setSelectionRange(4, 7); e.scrollTop = 150; });
  await page.evaluate(() => Workspace.activate(Workspace.state.tabs[1]));
  await editor.fill('# Beta\n\n- [ ] Task B');
  await page.locator('#preview input[type=checkbox]').check();
  await expect(editor).toHaveValue(/\[x\] Task B/);
  await page.evaluate(() => Workspace.activate(Workspace.state.tabs[0]));
  await expect(editor).toHaveValue(/^# Alpha/);
  expect(await editor.evaluate((e:HTMLTextAreaElement) => [e.selectionStart, e.selectionEnd, e.scrollTop])).toEqual([4, 7, 150]);
  await expect(page.locator('#preview h1')).toHaveText('Alpha');
  await page.evaluate(() => EditorBridge.flushAll(Workspace));
  await page.reload(); await page.waitForFunction(() => Boolean(globalThis.Workspace));
  expect(await page.evaluate(() => Workspace.state.tabs)).toEqual(order);
  expect(await page.evaluate(() => Workspace.snapshot.documents.length)).toBe(20);
  await expect(editor).toHaveValue(/^# Alpha/);
});
test('Select mode: Select all and individual checkboxes delete several items at once', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', {name:'New folder',exact:true}).click();
  await page.getByLabel('Folder name', { exact: true }).fill('Projects');
  await page.getByRole('button', {name:'Confirm',exact:true}).click();
  await page.locator('#selectToggle').click();
  await expect(page.locator('#selectionBar')).toBeVisible();
  await expect(page.locator('#deleteSelected')).toBeDisabled();
  await page.locator('#selectAll').check();
  const total = await page.locator('.row-check').count();
  expect(total).toBeGreaterThan(1);
  await expect(page.locator('#selectionCount')).toContainText(String(total));
  await page.locator('.row-check').first().uncheck();
  await expect(page.locator('#selectionCount')).toContainText(String(total - 1));
  await page.locator('#deleteSelected').click();
  await page.getByRole('button', {name:'Confirm',exact:true}).click();
  await expect(page.locator('#selectionBar')).toBeHidden();
});
