export {};
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { IDBFactory }:{IDBFactory:new()=>IDBFactory} = require('fake-indexeddb');
const { openDatabase }:DatabaseAPI = require('../src/workspace/db');
const { Repository }:typeof WorkspaceRepository = require('../src/workspace/repository');
const O:typeof WorkspaceOrder = require('../src/workspace/order');
const B:Pick<BackupAPI,'encode'|'decode'|'apply'> = require('../src/workspace/backup');
const State:typeof WorkspaceState = require('../src/workspace/workspace-state');
const M:ModelAPI = require('../src/workspace/model');

async function fixture() {
  const repository = new Repository(await openDatabase(new IDBFactory()));
  const state = await repository.initialize(() => null, { folder: 'My Notes', file: 'Untitled 1.md' });
  return { repository, root: state.folders[0].id };
}
const shown = (s:Pick<WorkspaceSnapshot,'folders'|'documents'>, parent:string|null, mode:WorkspaceSortMode = 'custom') =>
  O.children(s, parent, mode).map(r => r.name);
const days = (numbers:number[]) => numbers.map(n => ({ name: 'Day ' + n, content: '# Day ' + n }));

test('a batch import stores increasing sortOrder in natural name order after existing items', async () => {
  const { repository, root } = await fixture();
  const imported = await repository.importDocuments(root, days([10, 2, 30, 1, 20, 3]));
  const snapshot = await repository.snapshot();
  const sorted = snapshot.documents.filter(d => d.folderId === root).sort((a, b) => a.sortOrder - b.sortOrder);
  assert.deepEqual(sorted.map(d => d.name), ['Untitled 1.md', 'Day 1.md', 'Day 2.md', 'Day 3.md', 'Day 10.md',
    'Day 20.md', 'Day 30.md']);
  assert.equal(new Set(sorted.map(d => d.sortOrder)).size, sorted.length);
  // Tabs still open in the order the files were picked; only the stored order is natural.
  assert.deepEqual(imported.map(d => d.name), ['Day 10.md', 'Day 2.md', 'Day 30.md', 'Day 1.md', 'Day 20.md', 'Day 3.md']);
  repository.close();
});

test('duplicating a folder keeps the order of everything inside it', async () => {
  const { repository, root } = await fixture();
  const course = await repository.createFolder(root, 'Course');
  await repository.importDocuments(course.id, days([3, 1, 2]));
  await repository.change(s => { for (const d of s.documents) if (d.name === 'Day 3.md') d.sortOrder = 0; });
  const copy = await repository.duplicateFolder(course.id);
  const after = await repository.snapshot();
  assert.deepEqual(shown(after, copy.id), ['Day 3.md', 'Day 1.md', 'Day 2.md']);
  assert.deepEqual(shown(after, course.id), ['Day 3.md', 'Day 1.md', 'Day 2.md']);
  repository.close();
});

test('reorder writes the given order and refuses a stale list of siblings', async () => {
  const { repository, root } = await fixture();
  await repository.importDocuments(root, days([1, 2, 3]));
  let snapshot = await repository.snapshot();
  const id = (name:string) => snapshot.documents.find(d => d.name === name)?.id || '';
  const order = ['Day 3.md', 'Untitled 1.md', 'Day 1.md', 'Day 2.md'].map(id);
  await repository.reorder('documents', root, order);
  snapshot = await repository.snapshot();
  assert.deepEqual(shown(snapshot, root), ['Day 3.md', 'Untitled 1.md', 'Day 1.md', 'Day 2.md']);
  await assert.rejects(repository.reorder('documents', root, order.slice(1)), /conflict/);
  await assert.rejects(repository.reorder('documents', root, [...order, order[0]]), /conflict/);
  repository.close();
});

test('reorder can move an item into another folder at an exact position in one step', async () => {
  const { repository, root } = await fixture();
  const other = await repository.createFolder(root, 'Other');
  await repository.importDocuments(other.id, days([1, 2]));
  let snapshot = await repository.snapshot();
  const moving = snapshot.documents.find(d => d.name === 'Untitled 1.md');
  if (!moving) throw Error('missing');
  const targets = O.children(snapshot, other.id, 'custom').map(r => r.id);
  await repository.reorder('documents', other.id, [targets[0], moving.id, targets[1]], { id: moving.id, revision: moving.revision });
  snapshot = await repository.snapshot();
  assert.deepEqual(shown(snapshot, other.id), ['Day 1.md', 'Untitled 1.md', 'Day 2.md']);
  assert.notEqual(snapshot.documents.find(d => d.id === moving.id)?.revision, moving.revision);
  await assert.rejects(repository.reorder('documents', root, [], { id: moving.id, revision: moving.revision }), /conflict/);
  repository.close();
});

test('moving an item puts it after the items already in the destination', async () => {
  const { repository, root } = await fixture();
  const other = await repository.createFolder(root, 'Other');
  await repository.importDocuments(other.id, days([1, 2]));
  await repository.reorder('documents', other.id, O.children(await repository.snapshot(), other.id, 'name-desc').map(r => r.id));
  const moving = (await repository.snapshot()).documents.find(d => d.name === 'Untitled 1.md');
  if (!moving) throw Error('missing');
  await repository.move('documents', moving.id, other.id, moving.revision);
  assert.deepEqual(shown(await repository.snapshot(), other.id), ['Day 2.md', 'Day 1.md', 'Untitled 1.md']);
  repository.close();
});

test('a backup round trip and a merge restore keep every folder in the same order', async () => {
  const { repository, root } = await fixture();
  await repository.importDocuments(root, days([3, 1, 2]));
  await repository.reorder('documents', root, O.children(await repository.snapshot(), root, 'name-desc').map(r => r.id));
  const original = await repository.snapshot();
  const backup = B.decode(new TextEncoder().encode(JSON.stringify(B.encode(original))));
  await repository.change(s => B.apply(s, backup, 'merge', M.generation(s)));
  const merged = await repository.snapshot();
  const copy = merged.folders.find(f => f.name === 'My Notes (2)');
  assert.deepEqual(shown(merged, copy?.id || null), shown(original, root));
  await repository.change(s => B.apply(s, backup, 'replace', M.generation(s)));
  assert.deepEqual(shown(await repository.snapshot(), root), shown(original, root));
  assert.deepEqual(shown(original, root), ['Untitled 1.md', 'Day 3.md', 'Day 2.md', 'Day 1.md']);
  repository.close();
});

test('saved sort choices survive only for folders that still exist and modes that are known', () => {
  const snapshot = { folders: [{ id: 'a' }, { id: 'b' }], documents: [] } as unknown as WorkspaceSnapshot;
  const view = State.reconcile({ sort: { a: 'name-desc', b: 'sideways', gone: 'name-asc', __proto__: 'x' } }, snapshot);
  assert.deepEqual(view.sort, { a: 'name-desc' });
  assert.deepEqual(State.reconcile({ sort: 'name-asc' }, snapshot).sort, {});
  assert.deepEqual(State.reconcile({}, snapshot).sort, {});
});

const coursePath = process.env.MDPP_COURSE_BACKUP;
test('acceptance: the real course backup lists support documents and 30 lessons in course order',
  { skip: coursePath ? false : 'set MDPP_COURSE_BACKUP to a course backup to run' }, async () => {
    const { readFileSync } = require('node:fs');
    const backup = B.decode(new Uint8Array(readFileSync(coursePath)));
    const { repository } = await fixture();
    await repository.change(s => B.apply(s, backup, 'replace', M.generation(s)));
    const snapshot = await repository.snapshot();
    const course = snapshot.folders.find(f => f.parentId === null);
    const lessons = snapshot.folders.find(f => f.parentId === course?.id);
    if (!course || !lessons) throw Error('course folders missing');
    const files = (folder:string) => O.children(snapshot, folder, 'custom').filter(r => 'folderId' in r).map(r => r.name);
    assert.deepEqual(files(course.id).map(n => n.replace(/\.md$/i, '').toUpperCase()),
      ['README', 'ROADMAP', 'SETUP', 'TRACKER', 'CAPSTONE']);
    assert.deepEqual(files(lessons.id).map(n => Number.parseInt(n, 10)), Array.from({ length: 30 }, (_, i) => i + 1));
    assert.equal(snapshot.documents.length, 35);
    repository.close();
  });
