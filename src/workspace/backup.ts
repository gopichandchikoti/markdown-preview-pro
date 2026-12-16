(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const M:ModelAPI = node ? require('./model') : root.WorkspaceModel;
  const JSONParser:typeof StrictJSON = node ? require('../json') : root.StrictJSON;
  const ImageApi:typeof WorkspaceImages = node ? require('./images') : (root.WorkspaceImages ?? { ID_PATTERN: /^$/, validData: () => false, MAX_IMAGES: 0, referencedIds: () => new Set<string>() } as unknown as typeof WorkspaceImages);
  const MAX_BYTES = 32 * 1024 * 1024;
  function isRecord(value:unknown):value is Record<string,unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
  function validate(value:unknown):BackupData {
    if (!isRecord(value)) return M.fail('backupLimit');
    const field = value.format !== 'md-preview-pro' ? 'format' : value.version !== 1 ? 'version' :
      !isRecord(value.metadata) || value.metadata.schemaVersion !== 1 ? 'metadata' :
        !Array.isArray(value.folders) ? 'folders' : !Array.isArray(value.documents) ? 'documents' : '';
    if (field) M.fail('backupLimit', { field });
    if (!Array.isArray(value.folders) || !Array.isArray(value.documents)) return M.fail('backupLimit');
    const records = { folders:value.folders, documents:value.documents };
    M.validateTree(records);
    const images = validateImages(value.images);
    return { format:'md-preview-pro', version:1, metadata:{schemaVersion:1}, ...(images.length ? { images } : {}),
      folders:records.folders.map((r:WorkspaceFolder) => ({ id:r.id, parentId:r.parentId, name:r.name,
        createdAt:r.createdAt, updatedAt:r.updatedAt, sortOrder:r.sortOrder })),
      documents:records.documents.map((r:WorkspaceDocument) => ({ id:r.id,folderId:r.folderId,name:r.name,
        titleMode:r.titleMode,content:r.content,revision:r.revision,createdAt:r.createdAt,
        updatedAt:r.updatedAt,sortOrder:r.sortOrder })) };
  }
  function validateImages(value:unknown):ImageRecord[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > ImageApi.MAX_IMAGES) return M.fail('backupMedia');
    const seen = new Set<string>();
    return value.map(image => {
      if (!isRecord(image) || typeof image.id !== 'string' || !ImageApi.ID_PATTERN.test(image.id) ||
          seen.has(image.id) || !ImageApi.validData(image.data)) return M.fail('backupMedia');
      seen.add(image.id);
      return { id: image.id, data: image.data };
    });
  }
  function decode(bytes:Uint8Array):BackupData {
    if (bytes.byteLength > MAX_BYTES) M.fail('backupLimit');
    try { return validate(JSONParser.parseJSON(new TextDecoder('utf-8', { fatal: true }).decode(bytes))); }
    catch (error) { if (error instanceof Error && 'code' in error) throw error; return M.fail('backupLimit'); }
  }
  function readBackup(file:Pick<Blob,'size'|'stream'>):Promise<Uint8Array> {
    const bytes:typeof FileBytes = node ? require('../files') : root.FileBytes;
    return bytes.read(file, { maxBytes:MAX_BYTES, overflowCode:'backupLimit' });
  }
  function encode(snapshot:Pick<WorkspaceSnapshot,'folders'|'documents'>, images:ReadonlyArray<ImageRecord> = []):BackupData {
    const used = ImageApi.referencedIds(snapshot.documents);
    const kept = images.filter(i => used.has(i.id)).map(i => ({ id: i.id, data: i.data }));
    return { format: 'md-preview-pro', version: 1, metadata: { schemaVersion: 1 }, ...(kept.length ? { images: kept } : {}),
      folders: structuredClone(snapshot.folders), documents: structuredClone(snapshot.documents) };
  }
  function apply(state:WorkspaceSnapshot, backup:BackupData, mode:string, expectedGeneration:number) {
    if (!['merge', 'replace'].includes(mode)) M.fail('invalidData');
    if (M.generation(state) !== expectedGeneration) M.fail('conflict');
    const validated = validate(backup);
    const folders = structuredClone(validated.folders); const documents = structuredClone(validated.documents);
    if (mode === 'replace') { state.folders = folders; state.documents = documents; }
    else {
      const ids = new Map(folders.map(f => [f.id, M.id()]));
      const mapped = (id:string):string => { const value = ids.get(id); if (!value) return M.fail('invalidParent'); return value; };
      for (const f of folders) {
        f.id = mapped(f.id); f.parentId = f.parentId === null ? null : mapped(f.parentId);
        f.name = M.uniqueName(state.folders, 'parentId', f.parentId, f.name); state.folders.push(f);
      }
      for (const d of documents) {
        d.id = M.id(); d.folderId = mapped(d.folderId); state.documents.push(d);
      }
    }
    // A restore invalidates outstanding editors even when backup revisions match an older workspace.
    for (const d of documents) d.revision = M.id();
    const marker = M.marker(state);
    marker.defaultFolderId = state.folders[0]?.id || null;
    marker.initialDocumentId = state.documents[0]?.id || null;
    M.validateTree(state);
  }
  if (node) { module.exports = { MAX_BYTES, validate, decode, readBackup, encode, apply }; return; }
  const t:ContentAdapter['t'] = (...args) => root.Content.t(...args);
  const byId = UI.html;
  function download(value:string, name:string, type = 'application/json') {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([value], { type })); link.download = name; link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  async function checkMedia(images:readonly ImageRecord[]) {
    for (const image of images) {
      try {
        const blob = ImageApi.rasterBlob(image.data);
        if (typeof createImageBitmap === 'function') (await createImageBitmap(blob)).close();
      } catch { M.fail('backupMedia'); }
    }
  }
  function withDrafts(snapshot:WorkspaceSnapshot, drafts:readonly WorkspaceDocument[]) {
    for (const draft of drafts) {
      let folder = snapshot.folders.find(f => f.id === draft.folderId)?.id || snapshot.folders[0]?.id;
      if (!folder) {
        const now = Date.now(); folder = M.id();
        snapshot.folders.push({ id:folder, parentId:null, name:t('workspace.defaultFolder'),
          createdAt:now, updatedAt:now, sortOrder:0 });
      }
      snapshot.documents.push({ ...draft, id:M.id(), folderId:folder,
        name:M.uniqueName(snapshot.documents, 'folderId', folder, draft.name), revision:M.id() });
    }
    return snapshot;
  }
  async function exportSnapshot(w:WorkspaceInstance, document?:WorkspaceDocument) {
    const drafts = [...w.sessions.values()].filter(s => s.dirty || s.saving)
      .map(s => ({ ...s.document, content:s.content }));
    return root.WorkspaceDB.withImages(w.repository.db, 'readonly', async (state, store) => {
      M.validateTree(state);
      if (document) {
        state.documents = [document];
        const folders = new Map(state.folders.map(folder => [folder.id, folder]));
        state.folders = [];
        let id:string|null = document.folderId;
        while (id !== null) {
          const folder:WorkspaceFolder|undefined = folders.get(id);
          if (!folder) return M.fail('missing');
          state.folders.unshift(folder);
          id = folder.parentId;
        }
      } else withDrafts(state, drafts);
      const images:ImageRecord[] = [];
      let mediaBytes = 0;
      for (const id of ImageApi.referencedIds(state.documents)) {
        const image = await ImageApi.readRecord(store, id);
        if (!image || !ImageApi.validData(image.data)) return M.fail('backupMissingMedia');
        mediaBytes += image.data.length;
        if (mediaBytes > MAX_BYTES) return M.fail('backupTooLarge');
        images.push(image);
      }
      return encode(state, images);
    });
  }
  function downloadBackup(value:BackupData) {
    const serialized = JSON.stringify(validate(value));
    if (new Blob([serialized]).size > MAX_BYTES) M.fail('backupTooLarge');
    download(serialized, t('backup.filename'));
  }
  async function exportActive() {
    const w = root.Workspace;
    const active = w?.active(); if (!w || !active) return;
    try {
      const backup = await exportSnapshot(w, { ...active, content:UI.area('editor').value });
      await checkMedia(backup.images ?? []);
      downloadBackup(backup);
      w.notice(t('backup.exported'));
    } catch (error) { w.error(error); }
  }
  async function exportWorkspace() {
    const w = root.Workspace;
    try {
      if (!w && root.RawRecovery) {
        download(JSON.stringify({ format: 'md-preview-pro-recovery', version: 1,
          snapshot: root.RawRecovery, activeContent: UI.area('editor').value,
          legacyContent: root.Recovery?.legacy }, null, 2), t('backup.raw')); return;
      }
      if (w) {
        const backup = await exportSnapshot(w);
        await checkMedia(backup.images ?? []);
        downloadBackup(backup);
        w.notice(t('backup.exported'));
      } else {
        const now = Date.now(); const folder = M.id();
        const snapshot:Pick<WorkspaceSnapshot,'folders'|'documents'> = { folders: [{ id: folder, parentId: null, name: t('workspace.defaultFolder'),
          createdAt: now, updatedAt: now, sortOrder: 0 }], documents: [{ id: M.id(), folderId: folder,
          name: t('workspace.defaultFile'), content: UI.area('editor').value, titleMode: 'manual', revision: M.id(),
          createdAt: now, updatedAt: now, sortOrder: 0 }] };
        const legacy = root.Recovery?.legacy;
        if (typeof legacy === 'string' && legacy !== snapshot.documents[0].content)
          snapshot.documents.push({ ...snapshot.documents[0], id: M.id(), content: legacy,
            name: M.uniqueName(snapshot.documents, 'folderId', folder, t('workspace.defaultFile')) });
        downloadBackup(validate(encode(snapshot)));
      }
    } catch {
      const recovery = { format: 'md-preview-pro-recovery', version: 1, snapshot: w?.snapshot,
        drafts: w ? [...w.sessions.values()].map(s => ({ document: s.document, content: s.content })) : [],
        activeContent: UI.area('editor').value };
      download(JSON.stringify(recovery), t('backup.raw'));
      if (w) w.notice(t('backup.partial'));
    }
  }
  function bind() {
    byId('exportWorkspace').onclick = exportWorkspace;
    byId('importWorkspace').onclick = () => byId('backupFile').click();
    byId('backupFile').onchange = async event => {
      const file = UI.input('backupFile').files?.[0]; UI.input('backupFile').value = '';
      if (!file) return;
      const w = root.Workspace;
      if (!w) { byId('workspaceNotice').textContent = t('common.unavailable'); return; }
      await w.run(async () => {
        if (w.pendingDocument || UI.dialog('workspaceDialog').open) M.fail('drafts');
        if (file.size > MAX_BYTES) M.fail('backupLimit');
        const backup = decode(await readBackup(file));
        await checkMedia(backup.images ?? []);
        if (!await root.EditorBridge.flushAll(w)) M.fail('drafts');
        await w.refresh(); const generation = w.generation();
        const missing = ImageApi.referencedIds(backup.documents);
        for (const image of backup.images ?? []) missing.delete(image.id);
        const mode = await root.WorkspaceDialog.ask({ title: t('backup.import'), label: t('backup.mode'),
          message: [t('backup.preview', { folders: backup.folders.length, documents: backup.documents.length }),
            ...(missing.size ? [t('backup.missing', { count: missing.size })] : [])].join(' '),
          choices: [{ value: 'merge', label: t('backup.merge') }, { value: 'replace', label: t('backup.replace') }] });
        if (typeof mode !== 'string') return;
        if (w.pendingDocument || [...w.sessions.values()].some(s => s.dirty || s.saving)) M.fail('drafts');
        w.pendingLabel = 'backup.restoring'; w.pendingDocument = true; w.render();
        const shell = byId('workspaceShell'); shell.inert = true;
        try {
          await w.repository.restoreBackup(backup, mode, generation);
          w.sessions.clear(); w.statuses.clear(); w.broadcast?.();
          await w.refresh();
          root.EditorBridge.restore(w); w.persist(); w.notice(t('backup.done'));
        } finally { shell.inert = false; w.pendingDocument = false; w.render(); byId('importWorkspace').focus(); }
      });
    };
    byId('persistentStorage').onclick = async () => {
      const answer = await root.WorkspaceDialog.ask({ title: t('storage.persist'), message: t('storage.persistHelp') });
      if (!answer) return;
      let granted = false;
      try { granted = Boolean(await navigator.storage?.persist?.()); } catch { granted = false; }
      byId('workspaceNotice').textContent = t(granted ? 'storage.granted' : 'storage.denied');
    };
  }
  root.WorkspaceBackup = { MAX_BYTES, validate, decode, readBackup, encode, apply, bind, exportWorkspace, exportActive, download };
})(globalThis);
