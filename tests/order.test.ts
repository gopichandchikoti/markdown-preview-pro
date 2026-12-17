export {};
import { test } from 'node:test';
import assert from 'node:assert/strict';
const O:typeof WorkspaceOrder = require('../src/workspace/order');

type Row = { id:string; name:string; sortOrder:number; createdAt:number; updatedAt:number };
const row = (id:string, name:string, sortOrder:number, createdAt = 0, updatedAt = 0):Row =>
  ({ id, name, sortOrder, createdAt, updatedAt });
const names = (rows:Row[]) => rows.map(r => r.name);

test('natural name order puts Day 2 before Day 10 and ignores case', () => {
  const sorted = ['Day 10', 'day 2', 'Day 1', 'Day 20', 'Day 3'].sort(O.compareNames);
  assert.deepEqual(sorted, ['Day 1', 'day 2', 'Day 3', 'Day 10', 'Day 20']);
  assert.deepEqual(['10-b.md', '02-a.md', '1-c.md'].sort(O.compareNames), ['1-c.md', '02-a.md', '10-b.md']);
});

test('custom order follows sortOrder, then natural name, then id', () => {
  const rows = [row('c', 'Day 10', 5), row('a', 'Day 2', 5), row('z', 'README', 1), row('b', 'Day 2', 5)];
  assert.deepEqual(O.sortRecords(rows, 'custom').map(r => r.id), ['z', 'a', 'b', 'c']);
});

test('the same records in any input order produce the same output for every mode', () => {
  const rows = [row('a', 'Day 1', 3, 10, 40), row('b', 'Day 10', 3, 10, 40), row('c', 'Day 2', 1, 30, 20),
    row('d', 'day 2', 2, 20, 10)];
  for (const mode of O.SORT_MODES) {
    const forward = O.sortRecords(rows, mode).map(r => r.id);
    assert.deepEqual(O.sortRecords([...rows].reverse(), mode).map(r => r.id), forward, mode);
  }
});

test('name modes sort naturally in both directions and break ties by custom order', () => {
  const rows = [row('a', 'Day 10', 0), row('b', 'Day 2', 2), row('c', 'day 2', 1), row('d', 'Day 1', 3)];
  assert.deepEqual(O.sortRecords(rows, 'name-asc').map(r => r.id), ['d', 'c', 'b', 'a']);
  assert.deepEqual(O.sortRecords(rows, 'name-desc').map(r => r.id), ['a', 'c', 'b', 'd']);
});

test('date modes sort by created or modified time and fall back to natural name', () => {
  const rows = [row('a', 'Day 10', 0, 100, 300), row('b', 'Day 2', 0, 100, 100), row('c', 'Notes', 0, 50, 200)];
  assert.deepEqual(names(O.sortRecords(rows, 'created-desc')), ['Day 2', 'Day 10', 'Notes']);
  assert.deepEqual(names(O.sortRecords(rows, 'created-asc')), ['Notes', 'Day 2', 'Day 10']);
  assert.deepEqual(names(O.sortRecords(rows, 'modified-desc')), ['Day 10', 'Notes', 'Day 2']);
  assert.deepEqual(names(O.sortRecords(rows, 'modified-asc')), ['Day 2', 'Notes', 'Day 10']);
});

test('children lists folders before documents, each in the requested order, without changing the input', () => {
  const folders = [{ ...row('f2', 'lessons', 9), parentId: 'root' }, { ...row('f1', 'assets', 1), parentId: 'root' },
    { ...row('root', 'Course', 0), parentId: null }];
  const documents = [{ ...row('d2', 'ROADMAP.md', 2), folderId: 'root' }, { ...row('d1', 'README.md', 1), folderId: 'root' },
    { ...row('d3', 'Elsewhere.md', 0), folderId: 'f1' }];
  const snapshot = { folders, documents } as unknown as Pick<WorkspaceSnapshot,'folders'|'documents'>;
  assert.deepEqual(O.children(snapshot, 'root', 'custom').map(r => r.id), ['f1', 'f2', 'd1', 'd2']);
  assert.deepEqual(O.children(snapshot, 'root', 'name-desc').map(r => r.id), ['f2', 'f1', 'd2', 'd1']);
  assert.deepEqual(folders.map(f => f.id), ['f2', 'f1', 'root']);
});

test('only known sort modes are accepted', () => {
  assert.equal(O.SORT_MODES.length, 7);
  for (const mode of O.SORT_MODES) assert.equal(O.isSortMode(mode), true);
  for (const value of ['', 'name', 'Custom', null, 3, '__proto__']) assert.equal(O.isSortMode(value), false);
});
