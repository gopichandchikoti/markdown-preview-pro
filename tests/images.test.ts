export {};
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { IDBFactory }:{IDBFactory:new()=>IDBFactory} = require('fake-indexeddb');
const { openDatabase }:DatabaseAPI = require('../src/workspace/db');
const { ImageStore, validData, referencedIds } = require('../src/workspace/images');
const BackupApi:BackupAPI = require('../src/workspace/backup');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const names = { folder: 'My Notes', file: 'Untitled 1.md' };

test('image data URLs accept only bounded base64 raster images', () => {
  assert.equal(validData(PNG), true);
  assert.equal(validData('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(validData('data:text/html;base64,PGI+'), false);
  assert.equal(validData('https://example.com/a.png'), false);
  assert.equal(validData('data:image/png;base64,' + 'A'.repeat(3_000_001)), false);
});

test('the image store keeps original bytes and rejects bad input and duplicate writes', async () => {
  const db = await openDatabase(new IDBFactory()); const store = new ImageStore(db);
  const id = await store.put(PNG);
  assert.equal(await store.get(id), PNG);
  await assert.rejects(store.put('data:image/svg+xml;base64,PHN2Zz4='), /invalidImage/);
  await assert.rejects(store.put(PNG, '../bad'), /invalidImage/);
  await assert.rejects(store.put(PNG, id), {name:'ConstraintError'});
  assert.equal(await store.get(id), PNG); db.close();
});

test('referencedIds finds image ids in document text', () => {
  const ids = referencedIds([{ content: 'a ![x](#img-abcd1234) b ![y](#img-ef567890-aa)' }, { content: '#img-short' }]);
  assert.deepEqual([...ids].sort(), ['abcd1234', 'ef567890-aa']);
});

test('concurrent attachments at capacity commit one image and one document reference', async () => {
  const factory = new IDBFactory();
  const { Repository }:typeof WorkspaceRepository = require('../src/workspace/repository');
  const first = new Repository(await openDatabase(factory));
  const second = new Repository(await openDatabase(factory));
  const initial = await first.initialize(() => 'First');
  const a = initial.documents[0];
  const b = await first.createDocument(a.folderId, 'Second');
  const store = new ImageStore(first.db);
  const seeds = Array.from({ length:299 }, (_, index) => ({ id:'image-' + String(index).padStart(3,'0'), data:PNG }));
  const { withImages }:DatabaseAPI = require('../src/workspace/db');
  const { stageNew }:typeof WorkspaceImages = require('../src/workspace/images');
  await withImages(first.db, 'readwrite', (_, images) => stageNew(images, seeds));
  const results = await Promise.allSettled([
    first.saveAttached(a.id, a.revision, '![A](#img-attach-a)', [{id:'attach-a',data:PNG}]),
    second.saveAttached(b.id, b.revision, '![B](#img-attach-b)', [{id:'attach-b',data:PNG}]),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const { documents } = await first.snapshot();
  for (const [index, document] of [a, b].entries()) {
    const result = results[index];
    const persisted = documents.find(row => row.id === document.id);
    assert.deepEqual(persisted, result.status === 'fulfilled' ? result.value : document);
  }
  assert.equal(await store.count(), 300);
  const loser = results[0].status === 'rejected' ? 'attach-a' : 'attach-b';
  assert.equal(await store.get(loser), null);
  first.close(); second.close();
});

test('backups carry only referenced, valid images and survive validate round trips', () => {
  const now = Date.now();
  const snapshot = { folders: [{ id: 'f1', parentId: null, name: 'My Notes', createdAt: now, updatedAt: now, sortOrder: 0 }],
    documents: [{ id: 'd1', folderId: 'f1', name: 'A.md', titleMode: 'manual' as const, content: '![i](#img-abcd1234)', revision: 'r1', createdAt: now, updatedAt: now, sortOrder: 0 }] };
  const backup = BackupApi.validate(BackupApi.encode(snapshot, [{ id: 'abcd1234', data: PNG }, { id: 'unused001', data: PNG }]));
  assert.deepEqual(backup.images, [{ id: 'abcd1234', data: PNG }]);
  const tampered = JSON.parse(JSON.stringify(backup)); tampered.images.push({ id: 'evilevil', data: 'data:image/svg+xml;base64,PHN2Zz4=' }, { id: 'x', data: PNG });
  assert.throws(() => BackupApi.validate(tampered), /backupMedia/);
  assert.throws(() => BackupApi.validate({ ...backup, images: [backup.images![0], backup.images![0]] }), /backupMedia/);
  assert.equal(BackupApi.validate(BackupApi.encode({ folders: snapshot.folders, documents: [] })).images, undefined);
  void names;
});
test('references are rewritten only where the preview shows an image', () => {
  const { rewriteReferences } = require('../src/workspace/images');
  const image = '![a](#img-01234567)';
  const shown = [image, '- step\n  ' + image, '```code``` ' + image, '`x` ' + image, '~~~\nx\n~~~\n' + image];
  const literal = ['~~~\n' + image + '\n~~~', '````\n```\n' + image + '\n````', '- ```md\n  ' + image + '\n  ```', '``` x\n' + image, '`` ` ' + image + ' ``', '\\' + image];
  for (const source of shown) assert.match(rewriteReferences(source, () => 'new-image'), /#img-new-image/, source);
  for (const source of literal) assert.equal(rewriteReferences(source, () => 'new-image'), source);
});
