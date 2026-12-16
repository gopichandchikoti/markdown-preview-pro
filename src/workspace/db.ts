(function (root) {
  'use strict';
  const STORES = ['folders', 'documents', 'workspaceMeta'] as const;
  const DB_VERSION = 4; // v3 adds images as an independent store; v4 removes the retired versions store; v1 records are never rewritten.
  function requestResult<T>(request:IDBRequest<T>):Promise<T> {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  function openDatabase(factory:IDBFactory|null = root.indexedDB, name = 'md-preview-pro-workspace'):Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      if (!factory) { reject(new Error('storageUnavailable')); return; }
      const request = factory.open(name, DB_VERSION);
      let settled = false;
      const timer = setTimeout(() => { settled = true; reject(new Error('storageBlocked')); }, 10000);
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const store of STORES) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: store ===
          'workspaceMeta' ? 'key' : 'id' });
        if (db.objectStoreNames.contains('versions')) db.deleteObjectStore('versions'); // removed feature
        if (!db.objectStoreNames.contains('images')) db.createObjectStore('images', { keyPath: 'id' });
      };
      request.onerror = () => { clearTimeout(timer); reject(request.error); };
      request.onblocked = () => { /* Other tabs close on versionchange and the upgrade then continues; the timer reports a tab that never does. */ };
      request.onsuccess = () => {
        clearTimeout(timer);
        if (settled) { request.result.close(); return; }
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
    });
  }
  function transact<T>(db:IDBDatabase, mode:IDBTransactionMode, transform:(state:WorkspaceSnapshot)=>T):Promise<T> {
    return run(db, mode, transform);
  }
  function withImages<T>(db:IDBDatabase, mode:IDBTransactionMode,
    transform:(state:WorkspaceSnapshot,store:IDBObjectStore)=>Promise<T>):Promise<T> {
    return run(db, mode, (state, tx) => transform(state, tx.objectStore('images')), true);
  }
  // Async callbacks may await only requests issued by this transaction.
  function run<T>(db:IDBDatabase, mode:IDBTransactionMode,
    transform:(state:WorkspaceSnapshot,tx:IDBTransaction)=>T|Promise<T>, media = false):Promise<T> {
    const tx = db.transaction(media ? [...STORES, 'images'] : STORES, mode);
    return complete(tx, async () => {
      const [folders, documents, meta] = await Promise.all([
        requestResult<WorkspaceFolder[]>(tx.objectStore('folders').getAll()),
        requestResult<WorkspaceDocument[]>(tx.objectStore('documents').getAll()),
        requestResult<MetadataRecord[]>(tx.objectStore('workspaceMeta').getAll())
      ]);
      const state = { folders, documents, meta };
      const before = mode === 'readonly' ? null : structuredClone(state);
      const result = await transform(state, tx);
      if (before) writeChanges(tx, before, state);
      return result;
    });
  }
  function writeChanges(tx:IDBTransaction, before:WorkspaceSnapshot, state:WorkspaceSnapshot) {
    const keyOf = (record:WorkspaceFolder|WorkspaceDocument|MetadataRecord) => 'key' in record ? record.key : record.id;
    for (const [index, key] of (['folders', 'documents', 'meta'] as const).entries()) {
      const store = tx.objectStore(STORES[index]);
      const previous = new Map(before[key].map(r => [keyOf(r), JSON.stringify(r)]));
      for (const record of state[key]) {
        const id = keyOf(record);
        if (previous.get(id) !== JSON.stringify(record)) store.put(record);
        previous.delete(id);
      }
      for (const id of previous.keys()) store.delete(id);
    }
  }
  function complete<T>(tx:IDBTransaction, operation:()=>Promise<T>):Promise<T> {
    return new Promise((resolve, reject) => {
      let result:T;
      let failure:unknown;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || new Error('transactionFailed'));
      operation().then(value => { result = value; }).catch(error => {
        failure = error;
        try { tx.abort(); }
        catch { reject(error); }
      });
    });
  }
  function readGeneration(db:IDBDatabase) {
    const tx = db.transaction('workspaceMeta');
    return complete(tx, () => requestResult<MetadataRecord|undefined>(tx.objectStore('workspaceMeta').get('generation')));
  }
  function writeDocument(db:IDBDatabase, id:string,
    update:(doc:WorkspaceDocument|undefined, generation:MetadataRecord|undefined)=>WorkspaceDocument) {
    const tx = db.transaction(['documents', 'workspaceMeta'], 'readwrite');
    return complete(tx, async () => {
      const documents = tx.objectStore('documents');
      const meta = tx.objectStore('workspaceMeta');
      const [doc, generation] = await Promise.all([
        requestResult<WorkspaceDocument|undefined>(documents.get(id)),
        requestResult<MetadataRecord|undefined>(meta.get('generation'))
      ]);
      const saved = update(doc, generation);
      documents.put(saved); meta.put(generation);
      return saved;
    });
  }
  const api = { openDatabase, transact, withImages, readGeneration, writeDocument };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WorkspaceDB = api;
})(globalThis);
