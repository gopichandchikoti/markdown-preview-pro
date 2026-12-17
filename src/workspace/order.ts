/* Sibling ordering shared by the Explorer, the repository and backups; no DOM or storage side effects.
   Every mode ends in the record id, so the same records always produce the same order. */
(function (root) {
  'use strict';
  const SORT_MODES:ReadonlyArray<WorkspaceSortMode> = Object.freeze(['custom', 'name-asc', 'name-desc',
    'created-desc', 'created-asc', 'modified-desc', 'modified-asc']);
  // A fixed locale keeps the order identical on every device; numeric collation puts Day 2 before Day 10.
  const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  type Sortable = Pick<WorkspaceFolder, 'id'|'name'|'sortOrder'|'createdAt'|'updatedAt'>;
  type Compare = (a:Sortable, b:Sortable) => number;
  const isSortMode = (value:unknown):value is WorkspaceSortMode =>
    typeof value === 'string' && (SORT_MODES as ReadonlyArray<string>).includes(value);
  const compareNames = (a:string, b:string) => collator.compare(a, b);
  const byId:Compare = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  const custom:Compare = (a, b) => a.sortOrder - b.sortOrder || compareNames(a.name, b.name) || byId(a, b);
  const named:Compare = (a, b) => compareNames(a.name, b.name) || custom(a, b);
  const comparators:Record<WorkspaceSortMode, Compare> = {
    custom,
    'name-asc': named,
    'name-desc': (a, b) => compareNames(b.name, a.name) || custom(a, b),
    'created-desc': (a, b) => b.createdAt - a.createdAt || named(a, b),
    'created-asc': (a, b) => a.createdAt - b.createdAt || named(a, b),
    'modified-desc': (a, b) => b.updatedAt - a.updatedAt || named(a, b),
    'modified-asc': (a, b) => a.updatedAt - b.updatedAt || named(a, b),
  };
  function sortRecords<T extends Sortable>(records:ReadonlyArray<T>, mode:WorkspaceSortMode):T[] {
    return [...records].sort(comparators[isSortMode(mode) ? mode : 'custom']);
  }
  /** Folders first, then documents, each group in the folder's chosen order. */
  function children(snapshot:Pick<WorkspaceSnapshot,'folders'|'documents'>, parentId:string|null,
    mode:WorkspaceSortMode):Array<WorkspaceFolder|WorkspaceDocument> {
    return [...sortRecords(snapshot.folders.filter(f => f.parentId === parentId), mode),
      ...sortRecords(snapshot.documents.filter(d => d.folderId === parentId), mode)];
  }
  /** The first sortOrder after every sibling, never below the floor (new items use the clock). */
  function nextOrder(siblings:ReadonlyArray<Pick<Sortable,'sortOrder'>>, floor = 0):number {
    return siblings.reduce((next, record) => Math.max(next, record.sortOrder + 1), floor);
  }
  const api = { SORT_MODES, isSortMode, compareNames, sortRecords, children, nextOrder };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WorkspaceOrder = api;
})(globalThis);
