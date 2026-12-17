(function (root) {
  'use strict';
  const t:ContentAdapter['t'] = (...args) => root.Content.t(...args);
  const ask = (options:DialogOptions) => root.WorkspaceDialog.ask(options);
  const byId = UI.html;
  async function operation(w:WorkspaceInstance, action:string) {
    const selected = w.selected;
    const record = w.snapshot[selected.kind].find(r => r.id === selected.id);
    if (!record) return;
    if (selected.kind === 'documents' && root.EditorBridge && !await root.EditorBridge.flush(w, record.id)) return;
    const current = w.snapshot[selected.kind].find(r => r.id === selected.id); if (!current) return;
    if (action === 'rename') {
      const name = await ask({ title: t('workspace.rename'), label: t('workspace.fileName'), value: current.name });
      if (typeof name !== 'string') return;
      const renamed = await w.repository.rename(selected.kind, current.id, name, 'revision' in current ? current.revision : undefined);
      const session = w.sessions.get(current.id); if (session && 'folderId' in renamed) session.document = renamed;
    }
    if (action === 'move') {
      const choices = w.snapshot.folders.map(f => ({ value: f.id, label: path(w, f.id) }));
      if (selected.kind === 'folders') choices.unshift({ value: '', label: t('workspace.root') });
      const destination = await ask({ title: t('workspace.move'), label: t('workspace.destination'), choices });
      if (typeof destination !== 'string') return;
      const moved = await w.repository.move(selected.kind, current.id, destination || null, 'revision' in current ? current.revision : undefined);
      const session = w.sessions.get(current.id); if (session && 'folderId' in moved) session.document = moved;
    }
    if (action === 'duplicate') {
      if (selected.kind === 'folders') {
        const copy = await w.repository.duplicateFolder(current.id); await w.refresh();
        w.select({ kind:'folders', id:copy.id }); w.expand(copy.id, true);
      } else {
        const copy = await w.repository.duplicate(current.id); await w.refresh(); w.activate(copy.id);
      }
    }
    if (action === 'delete') {
      if (root.EditorBridge && !await root.EditorBridge.flushAll(w)) return;
      await w.refresh(); const generation = w.generation();
      if (!await ask({ title: t('workspace.delete'), message: t('workspace.deleteConfirm', { name: current.name }) })) return;
      await w.repository.remove(selected.kind, current.id, generation);
      for (const [id, session] of w.sessions) if (!session.dirty) w.sessions.delete(id);
    }
    await w.refresh(); root.EditorBridge?.restore(w); w.persist(); w.broadcast?.();
  }
  async function removeMany(w:WorkspaceInstance) {
    const picked = [...w.multi].map(id => ({ kind: w.kindOf(id), id })).filter(i => w.snapshot[i.kind].some(r => r.id === i.id));
    const folders = new Set(picked.filter(i => i.kind === 'folders').map(i => i.id));
    const top = picked.filter(i => { let parent = i.kind === 'folders' ? w.snapshot.folders.find(f => f.id === i.id)?.parentId :
      w.snapshot.documents.find(d => d.id === i.id)?.folderId;
      while (parent) { if (folders.has(parent)) return false; parent = w.snapshot.folders.find(f => f.id === parent)?.parentId; }
      return true; });
    if (!top.length) return;
    if (root.EditorBridge && !await root.EditorBridge.flushAll(w)) return;
    await w.refresh(); const generation = w.generation();
    const only = top.length === 1 ? w.snapshot[top[0].kind].find(r => r.id === top[0].id) : null;
    if (!await ask({ title: t('workspace.deleteSelected'), message: only ? t('workspace.deleteConfirm', { name: only.name }) :
      t('workspace.deleteManyConfirm', { count: top.length }) })) return;
    await w.repository.removeMany(top, generation);
    for (const [id, session] of w.sessions) if (!session.dirty) w.sessions.delete(id);
    w.setSelectMode(false); await w.refresh(); root.EditorBridge?.restore(w); w.persist(); w.broadcast?.();
  }
  /** Drag-and-drop move: same flush, revision check and refresh as the Move dialog, minus the dialog. */
  async function moveItem(w:WorkspaceInstance, id:string, destination:string|null) {
    const kind = w.kindOf(id); const current = w.snapshot[kind].find(r => r.id === id); if (!current) return;
    if ('folderId' in current ? current.folderId === destination : current.parentId === destination) return;
    if (kind === 'documents' && (!destination || (root.EditorBridge && !await root.EditorBridge.flush(w, id)))) return;
    const fresh = w.snapshot[kind].find(r => r.id === id); if (!fresh) return;
    const moved = await w.repository.move(kind, id, destination, 'revision' in fresh ? fresh.revision : undefined);
    const session = w.sessions.get(id); if (session && 'folderId' in moved) session.document = moved;
    if (destination) w.expand(destination, true);
    await w.refresh(); root.EditorBridge?.restore(w); w.persist(); w.broadcast?.();
  }
  const parentOf = (record:WorkspaceFolder|WorkspaceDocument) => 'folderId' in record ? record.folderId : record.parentId;
  /** Same-kind siblings in the order the Explorer shows them. */
  const shownSiblings = (w:WorkspaceInstance, kind:EntityKind, parent:string|null) =>
    root.WorkspaceOrder.children(w.snapshot, parent, w.sortMode(parent)).filter(r => ('folderId' in r) === (kind === 'documents'));
  /** Drag or keyboard reorder. Writes the order on screen with the item in its new place, so a folder shown by
      name or date switches to custom order and nothing jumps. Moving to another folder uses the same flush and
      revision check as Move. */
  async function placeItem(w:WorkspaceInstance, id:string, targetId:string, after:boolean) {
    const kind = w.kindOf(id);
    const target = w.snapshot[kind].find(r => r.id === targetId); const current = w.snapshot[kind].find(r => r.id === id);
    if (!target || !current || id === targetId) return;
    const parent = parentOf(target); const moving = parentOf(current) !== parent;
    if (moving && kind === 'documents' && root.EditorBridge && !await root.EditorBridge.flush(w, id)) return;
    const fresh = w.snapshot[kind].find(r => r.id === id); if (!fresh) return;
    const ids = shownSiblings(w, kind, parent).map(r => r.id).filter(other => other !== id);
    const at = ids.indexOf(targetId); if (at < 0) return;
    ids.splice(at + (after ? 1 : 0), 0, id);
    const moved = await w.repository.reorder(kind, parent, ids,
      moving ? { id, revision: 'revision' in fresh ? fresh.revision : undefined } : undefined);
    const session = w.sessions.get(id); if (session && moved && 'folderId' in moved) session.document = moved;
    const folder = w.snapshot.folders.find(f => f.id === parent);
    const switched = Boolean(folder && w.sortMode(folder.id) !== 'custom');
    if (folder && switched) w.setSort(folder.id, 'custom');
    await w.refresh(); root.EditorBridge?.restore(w); w.persist(); w.broadcast?.();
    w.notice(t('workspace.moved', { name: fresh.name, position: ids.indexOf(id) + 1, count: ids.length }) +
      (folder && switched ? ' ' + t('workspace.sort.switched', { folder: folder.name }) : ''));
  }
  /** Alt+Up and Alt+Down move the focused item one place among its siblings. */
  async function nudge(w:WorkspaceInstance, id:string, offset:number) {
    const kind = w.kindOf(id); const current = w.snapshot[kind].find(r => r.id === id); if (!current) return;
    const shown = shownSiblings(w, kind, parentOf(current));
    const index = shown.findIndex(r => r.id === id); const target = shown[index + offset];
    if (!target) { w.notice(t('workspace.movedEdge', { name: current.name, position: index + 1, count: shown.length })); return; }
    await placeItem(w, id, target.id, offset > 0);
  }
  function path(w:WorkspaceInstance, id:string|null) {
    const names = [];
    while (id) { const f = w.snapshot.folders.find(f => f.id === id); if (!f) break;
      names.unshift(f.name); id = f.parentId; }
    return names.join(' / ');
  }
  function bind(w:WorkspaceInstance) {
    byId('tabNew').onclick = () => w.run(() => w.newFile(true));
    for (const id of ['explorerNew', 'emptyNew']) byId(id).onclick = () => w.run(() => w.newFile());
    byId('folderNew').onclick = () => w.run(async () => {
      const name = await ask({ title: t('workspace.newFolder'), label: t('workspace.folderName') });
      if (typeof name !== 'string') return;
      const folder = await w.repository.createFolder(w.state.selectedFolder, name);
      await w.refresh(); w.select({ kind: 'folders', id: folder.id }); w.expand(folder.id, true); w.broadcast?.();
    });
    for (const action of ['rename', 'move', 'duplicate', 'delete'])
      byId('action-' + action).onclick = () => w.run(() => operation(w, action));
    byId('selectToggle').onclick = () => w.setSelectMode(!w.selectMode);
    UI.input('selectAll').onchange = () => w.checkAll(UI.input('selectAll').checked);
    byId('deleteSelected').onclick = () => w.run(() => removeMany(w));
    byId('explorerFilter').oninput = event => { w.query = UI.input('explorerFilter').value; w.render(); };
    byId('explorerToggle').onclick = () => w.sidebar();
    byId('explorerClose').onclick = () => { w.sidebar(false); byId('explorerToggle').focus(); };
    byId('explorer').addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (w.selectMode) { w.setSelectMode(false); byId('selectToggle').focus(); return; }
      w.sidebar(false); byId('explorerToggle').focus();
    });
    // Key repeats queue up, so each Alt+Arrow press starts from the order the previous one wrote.
    let nudging:Promise<unknown> = Promise.resolve();
    root.WorkspaceExplorer.keyboard(byId('explorerTree'), id => w.expand(id, true), id => w.expand(id, false), id => {
      const kind = w.snapshot.folders.some(f => f.id === id) ? 'folders' : 'documents'; w.select({ kind, id });
    }, (id, offset) => { nudging = nudging.then(() => w.run(() => nudge(w, id, offset))); });
    UI.select('explorerSort').onchange = () => {
      const folder = w.state.selectedFolder; const mode = UI.select('explorerSort').value;
      if (folder && root.WorkspaceOrder.isSortMode(mode)) w.setSort(folder, mode);
    };
    byId('previousTab').onclick = () => cycle(w, -1); byId('nextTab').onclick = () => cycle(w, 1);
  }
  function cycle(w:WorkspaceInstance, direction:number) {
    if (!w.state.tabs.length) return false;
    w.activate(w.state.tabs[(w.state.tabs.indexOf(w.state.active || '') + direction + w.state.tabs.length) %
      w.state.tabs.length], true); return true;
  }
  root.WorkspaceActions = { bind, cycle, path, moveItem, placeItem, nudge };
})(globalThis);
