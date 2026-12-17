(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const M:ModelAPI = node ? require('./model') : root.WorkspaceModel;
  const DB:DatabaseAPI = node ? require('./db') : root.WorkspaceDB;
  const migration:typeof WorkspaceMigration = node ? require('./migration') : root.WorkspaceMigration;
  const security:Pick<SecurityAdapter,'validDocument'> = node ? require('../security') : root.MarkdownSecurity;
  const O:typeof WorkspaceOrder = node ? require('./order') : root.WorkspaceOrder;
  /** New and moved items go after their siblings: the clock keeps creation order, the floor beats reordered indexes. */
  const last = (siblings:ReadonlyArray<{sortOrder:number}>) => O.nextOrder(siblings, Date.now());
  const I:typeof WorkspaceImages = node ? require('./images') : root.WorkspaceImages;
  function updateDocument(doc:WorkspaceDocument|undefined, expectedRevision:string, content:string) {
    if (!security.validDocument(content)) M.fail('documentLimit');
    if (!doc || doc.revision !== expectedRevision) M.fail('conflict');
    return Object.assign(doc, { content, revision:M.id(), updatedAt:Date.now() });
  }
  function generationRecord(record:MetadataRecord|undefined) {
    if (record?.key !== 'generation' || !Number.isSafeInteger(record.value) ||
        record.value < 1 || record.value >= Number.MAX_SAFE_INTEGER - 1) return M.fail('invalidData');
    return record;
  }
  function write<T>(state:WorkspaceSnapshot, transform:(state:WorkspaceSnapshot)=>T):T {
    const result = transform(state);
    M.validateTree(state);
    const generation = state.meta.find(m => m.key === 'generation');
    if (!generation || !Number.isSafeInteger(generation.value)) M.fail('invalidData');
    generation.value++;
    return result;
  }
  class Repository {
    db:IDBDatabase;
    constructor(db:IDBDatabase) { this.db = db; }
    async initialize(readLegacy:()=>string|null, names = { folder: M.text('workspace.defaultFolder'), file: M.text('workspace.defaultFile'), welcome: M.text('guide.welcome') }) {
      const imported = await DB.transact(this.db, 'readwrite', s => {
        const result = migration.initialize(s, readLegacy, names); M.validateTree(s); return result;
      });
      const snapshot = await this.snapshot();
      if (imported && !snapshot.documents.some(d => d.id === imported.documentId && d.content === imported.content))
        M.fail('migrationFailed');
      return snapshot;
    }
    snapshot() {
      return DB.transact(this.db, 'readonly', s => { M.validateTree(s); return s; });
    }
    async readGeneration() {
      return generationRecord(await DB.readGeneration(this.db)).value;
    }
    change<T>(transform:(state:WorkspaceSnapshot)=>T):Promise<T> {
      return DB.transact(this.db, 'readwrite', s => {
        M.validateTree(s);
        return write(s, transform);
      });
    }
    restoreBackup(backup:BackupData, mode:string, generation:number) {
      const B:BackupAPI = node ? require('./backup') : root.WorkspaceBackup;
      const incoming = B.validate(backup);
      if (!I) {
        if (incoming.images?.length) return Promise.reject(new M.WorkspaceError('backupMedia'));
        return this.change(s => B.apply(s, incoming, mode, generation));
      }
      const unresolved = I.referencedIds(incoming.documents);
      for (const image of incoming.images ?? []) unresolved.delete(image.id);
      return DB.withImages(this.db, 'readwrite', async (state, store) => {
        M.validateTree(state);
        if (M.generation(state) !== generation) M.fail('conflict');
        const ids = await I.stageRestore(store, incoming.images ?? [], unresolved, I.referencedIds(state.documents));
        for (const doc of incoming.documents) {
          doc.content = I.rewriteReferences(doc.content, id => ids.get(id) ?? id);
        }
        write(state, s => B.apply(s, incoming, mode, generation));
      });
    }
    createFolder(parentId:string|null, name:string) {
      return this.change(s => {
        const now = Date.now();
        const folder = { id: M.id(), parentId, name: M.normalizeName(name),
          createdAt: now, updatedAt: now, sortOrder: last(s.folders.filter(f => f.parentId === parentId)) };
        s.folders.push(folder); return folder;
      });
    }
    createDocument(folderId:string, content = '', name?:string) {
      return this.change(s => {
        if (!security.validDocument(content)) M.fail('documentLimit');
        const now = Date.now();
        const document:WorkspaceDocument = { id: M.id(), folderId, name: name ? M.normalizeName(name, true) :
          M.untitled(s.documents, folderId), titleMode: name ? 'manual' : 'auto', content,
        revision: M.id(), createdAt: now, updatedAt: now, sortOrder: last(s.documents.filter(d => d.folderId === folderId)) };
        s.documents.push(document); return document;
      });
    }
    /** Imported files commit together; collision naming runs inside the same transaction. A batch is stored in
        natural name order (Day 2 before Day 10) because pickers and drops carry no meaningful order; the result
        keeps the picked order so tabs open as before. */
    importDocuments(folderId:string|null, documents:ReadonlyArray<MarkdownImport>) {
      return this.change(s => {
        if (!documents.length || documents.length > M.MAX_IMPORT_FILES) return M.fail('markdownBytes');
        const now = Date.now();
        if (!folderId) {
          let folder = s.folders.find(f => f.parentId === null && f.name === M.text('workspace.defaultFolder'));
          if (!folder) { folder = { id:M.id(), parentId:null, name:M.text('workspace.defaultFolder'),
            createdAt:now, updatedAt:now, sortOrder:now }; s.folders.push(folder); }
          folderId = folder.id;
        }
        const imported:WorkspaceDocument[] = [];
        const batch = documents.map(input => ({ content:input.content, name:M.normalizeName(input.name, true) }));
        const base = last(s.documents.filter(d => d.folderId === folderId));
        const rank = new Map(batch.map((input, index) => ({ input, index }))
          .sort((a, b) => O.compareNames(a.input.name, b.input.name) || a.index - b.index)
          .map(({ input }, position) => [input, base + position]));
        for (const input of batch) {
          if (!security.validDocument(input.content)) return M.fail('documentLimit');
          const name = M.uniqueName(s.documents, 'folderId', folderId, input.name);
          const document:WorkspaceDocument = { id:M.id(), folderId, name, content:input.content, titleMode:'manual',
            revision:M.id(), createdAt:now, updatedAt:now, sortOrder:rank.get(input) ?? base };
          s.documents.push(document); imported.push(document);
        }
        return imported;
      });
    }
    /** Compare-and-swap: a stale editor can never overwrite another window's revision. */
    save(id:string, expectedRevision:string, content:string) {
      return DB.writeDocument(this.db, id, (doc, generation) => {
        const saved = updateDocument(doc, expectedRevision, content);
        generationRecord(generation).value++;
        return saved;
      });
    }
    saveAttached(id:string, revision:string, content:string, images:readonly ImageRecord[]) {
      return DB.withImages(this.db, 'readwrite', async (state,store) => {
        M.validateTree(state);
        const saved = write(state, s => updateDocument(s.documents.find(d => d.id === id), revision, content));
        await I.stageNew(store, images);
        return saved;
      });
    }
    rename(kind:'documents',id:string,name:string,revision:string):Promise<WorkspaceDocument>;
    rename(kind:'folders',id:string,name:string,revision?:string):Promise<WorkspaceFolder>;
    rename(kind:EntityKind,id:string,name:string,revision?:string):Promise<WorkspaceFolder|WorkspaceDocument>;
    rename(kind:EntityKind, id:string, name:string, expectedRevision?:string) {
      return this.change(s => {
        const record = s[kind].find(r => r.id === id);
        if (!record) M.fail('missing');
        if ('folderId' in record && record.revision !== expectedRevision) M.fail('conflict');
        record.name = M.normalizeName(name, kind === 'documents');
        record.updatedAt = Date.now();
        if ('folderId' in record) { record.titleMode = 'manual'; record.revision = M.id(); }
        return record;
      });
    }
    move(kind:'documents',id:string,parentId:string,revision:string):Promise<WorkspaceDocument>;
    move(kind:EntityKind,id:string,parentId:string|null,revision?:string):Promise<WorkspaceFolder|WorkspaceDocument>;
    move(kind:EntityKind, id:string, parentId:string|null, expectedRevision?:string) {
      return this.change(s => {
        const record = s[kind].find(r => r.id === id);
        if (!record) M.fail('missing');
        if ('folderId' in record && record.revision !== expectedRevision) M.fail('conflict');
        if ('folderId' in record) {
          if (!parentId) M.fail('invalidParent');
          if (record.folderId !== parentId) record.sortOrder = last(s.documents.filter(d => d.folderId === parentId));
          record.folderId = parentId;
        } else {
          if (record.parentId !== parentId) record.sortOrder = last(s.folders.filter(f => f.parentId === parentId));
          record.parentId = parentId;
        }
        record.updatedAt = Date.now();
        if ('folderId' in record) record.revision = M.id();
        return record;
      });
    }
    duplicate(id:string) {
      return this.change(s => {
        const original = s.documents.find(d => d.id === id);
        if (!original) M.fail('missing');
        const copy:WorkspaceDocument = { ...original, id: M.id(), revision: M.id(), titleMode: 'manual', createdAt: Date.now(),
          updatedAt: Date.now(), sortOrder: last(s.documents.filter(d => d.folderId === original.folderId)),
          name: M.uniqueName(s.documents, 'folderId',
            original.folderId, original.name) };
        s.documents.push(copy); return copy;
      });
    }
    duplicateFolder(id:string) {
      return this.change(s => {
        const original = s.folders.find(folder => folder.id === id);
        if (!original) return M.fail('missing');
        const owned = new Set([id]);
        for (let depth = 0; depth < M.MAX_DEPTH; depth++)
          for (const folder of s.folders) if (folder.parentId && owned.has(folder.parentId)) owned.add(folder.id);
        const folders = s.folders.filter(folder => owned.has(folder.id));
        const documents = s.documents.filter(document => owned.has(document.folderId));
        const ids = new Map(folders.map(folder => [folder.id, M.id()]));
        const mapped = (source:string):string => {
          const target = ids.get(source); if (!target) return M.fail('invalidParent'); return target;
        };
        const name = M.uniqueName(s.folders, 'parentId', original.parentId, original.name);
        const now = Date.now();
        // The copy goes after its siblings; everything inside it keeps its order.
        const after = last(s.folders.filter(folder => folder.parentId === original.parentId));
        const copies = folders.map(folder => ({ ...folder, id:mapped(folder.id),
          parentId:folder.id === id ? folder.parentId : mapped(folder.parentId || ''),
          name:folder.id === id ? name : folder.name, createdAt:now, updatedAt:now,
          sortOrder:folder.id === id ? after : folder.sortOrder }));
        s.folders.push(...copies);
        s.documents.push(...documents.map(document => ({ ...document, id:M.id(), folderId:mapped(document.folderId),
          revision:M.id(), createdAt:now, updatedAt:now })));
        const copy = copies.find(folder => folder.id === mapped(id));
        if (!copy) return M.fail('missing'); return copy;
      });
    }
    /** Rewrites one folder's order for one kind of item. The list must name every current sibling exactly once,
        so an order computed from a stale view is refused instead of hiding an item another window added. */
    reorder(kind:EntityKind, parentId:string|null, orderedIds:ReadonlyArray<string>, moved?:{id:string;revision?:string}) {
      return this.change(s => {
        let record:WorkspaceFolder|WorkspaceDocument|null = null;
        if (moved) {
          const found = kind === 'documents' ? s.documents.find(d => d.id === moved.id) : s.folders.find(f => f.id === moved.id);
          if (!found) return M.fail('missing');
          if ('folderId' in found) {
            if (found.revision !== moved.revision) M.fail('conflict');
            if (!parentId) M.fail('invalidParent');
            if (found.folderId !== parentId) Object.assign(found, { folderId:parentId, revision:M.id(), updatedAt:Date.now() });
          } else if (found.parentId !== parentId) Object.assign(found, { parentId, updatedAt:Date.now() });
          record = found;
        }
        const siblings:Array<WorkspaceFolder|WorkspaceDocument> = kind === 'documents' ?
          s.documents.filter(d => d.folderId === parentId) : s.folders.filter(f => f.parentId === parentId);
        const rank = new Map(orderedIds.map((id, index) => [id, index]));
        if (rank.size !== orderedIds.length || rank.size !== siblings.length || siblings.some(r => !rank.has(r.id)))
          M.fail('conflict');
        for (const sibling of siblings) sibling.sortOrder = rank.get(sibling.id) ?? 0;
        return record;
      });
    }
    remove(kind:EntityKind, id:string, expectedGeneration:number) {
      return this.change(s => {
        if (M.generation(s) !== expectedGeneration) M.fail('conflict');
        if (kind === 'documents') { s.documents = s.documents.filter(d => d.id !== id); return; }
        const removed = new Set([id]);
        for (let depth = 0; depth < M.MAX_DEPTH; depth++)
          for (const f of s.folders) if (f.parentId && removed.has(f.parentId)) removed.add(f.id);
        s.folders = s.folders.filter(f => !removed.has(f.id));
        s.documents = s.documents.filter(d => !removed.has(d.folderId));
      });
    }
    removeMany(items:ReadonlyArray<{kind:EntityKind;id:string}>, expectedGeneration:number) {
      return this.change(s => {
        if (M.generation(s) !== expectedGeneration) M.fail('conflict');
        const removed = new Set(items.filter(i => i.kind === 'folders').map(i => i.id));
        for (let depth = 0; depth < M.MAX_DEPTH; depth++)
          for (const f of s.folders) if (f.parentId && removed.has(f.parentId)) removed.add(f.id);
        const files = new Set(items.filter(i => i.kind === 'documents').map(i => i.id));
        s.folders = s.folders.filter(f => !removed.has(f.id));
        s.documents = s.documents.filter(d => !files.has(d.id) && !removed.has(d.folderId));
      });
    }
    close() { this.db.close(); }
  }
  if (node) module.exports = { Repository };
  else root.WorkspaceRepository = { Repository };
})(globalThis);
