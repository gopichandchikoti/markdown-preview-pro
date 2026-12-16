/* Adds images to the current document from paste or the file picker. Images are resized, stored in IndexedDB,
   and referenced from the Markdown by id so the text stays small. */
const IMAGE_INPUT_LIMIT = 12 * 1024 * 1024;
const IMAGE_BATCH_LIMIT = 4;
function readAsDataUrl(blob:Blob):Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob);
  });
}
async function imageToData(file:File):Promise<string> {
  const limit = WorkspaceImages.MAX_DATA_URL;
  if (!WorkspaceImages.TYPES.includes(file.type)) throw new Error('unsupported');
  if (file.size > IMAGE_INPUT_LIMIT) throw new Error('tooLarge');
  if (file.type === 'image/gif') {
    if (Math.ceil(file.size / 3) * 4 + 22 > limit) throw new Error('tooLarge');
    const data = await readAsDataUrl(file);
    const blob = WorkspaceImages.rasterBlob(data);
    if (typeof createImageBitmap === 'function') (await createImageBitmap(blob)).close();
    return data;
  }
  const bytes = await FileBytes.read(file, { maxBytes:IMAGE_INPUT_LIMIT, overflowCode:'tooLarge' });
  WorkspaceImages.checkRaster(bytes, file.type);
  const bitmap = await createImageBitmap(new Blob([bytes], { type:file.type }));
  try {
    for (const [maxSide, quality] of [[1600, 0.85], [1600, 0.7], [1200, 0.7], [900, 0.6]] as const) {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d'); if (!context) throw new Error('failed');
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let data = canvas.toDataURL('image/webp', quality);
      if (!data.startsWith('data:image/webp')) data = canvas.toDataURL('image/jpeg', quality);
      if (data.length <= limit) return data;
    }
  } finally { bitmap.close(); }
  throw new Error('tooLarge');
}
function imageTarget() {
  const w = globalThis.Workspace;
  if (!w?.images || w.pendingDocument) return null;
  const session = EditorBridge.session(w);
  if (!session) return null;
  return { w, session, version:EditorBridge.editorVersion(), source:editor.value,
    start:editor.selectionStart, end:editor.selectionEnd };
}
type ImageTarget = NonNullable<ReturnType<typeof imageTarget>>;
let pickerTarget:ImageTarget|null = null;
function openImagePicker() {
  pickerTarget = imageTarget();
  if (pickerTarget) UI.input('imageFile').click();
  else showToast(Content.t('image.failed'));
}
async function commitImages(target:ImageTarget, text:string, images:readonly ImageRecord[]) {
  const { w, session, start, end, source } = target;
  const id = session.document.id;
  if (session.saving) await session.saving;
  if (w.pendingDocument || EditorBridge.editorVersion() !== target.version ||
      w.state.active !== id || w.sessions.get(id) !== session || w.statuses.get(id) === 'conflict')
    throw new Error('cancelled');
  clearTimeout(session.timer);
  w.activity++;
  w.pendingLabel = 'image.saving'; w.pendingDocument = true; w.render();
  try {
    const content = source.slice(0, start) + text + source.slice(end);
    const saved = await w.repository.saveAttached(id, session.document.revision, content, images);
    Object.assign(session, { document:saved, content, dirty:false,
      start:start + text.length, end:start + text.length, direction:'none' });
    const index = w.snapshot.documents.findIndex(d => d.id === id);
    if (index >= 0) w.snapshot.documents[index] = saved;
    w.statuses.set(id, 'saved'); w.broadcast?.();
    if (w.state.active === id) EditorBridge.restore(w);
  } finally {
    w.activity++;
    w.pendingDocument = false; w.render();
    if (session.dirty && w.statuses.get(id) === 'dirty') session.timer = setTimeout(() => EditorBridge.flush(w, id), 300);
    if (w.state.active === id) editor.focus();
  }
}
async function insertImageFiles(files:File[], target = imageTarget()) {
  if (!target) { showToast(Content.t('image.cancelled')); return; }
  if (files.length > IMAGE_BATCH_LIMIT) { showToast(Content.t('image.batchLimit')); return; }
  try {
    const images:ImageRecord[] = [];
    let text = '';
    for (const file of files) {
      const data = await imageToData(file);
      const id = WorkspaceModel.id();
      const alt = file.name.replace(/\.[^.]+$/, '').replace(/[\[\]()\\\r\n]/g, ' ').trim() || Content.t('image.alt');
      images.push({ id, data });
      text += '![' + alt + '](#img-' + id + ')\n';
    }
    if (!images.length) return;
    await commitImages(target, text, images);
    showToast(Content.t('image.added'));
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const messages:Record<string,string> = { cancelled:'image.cancelled', unsupported:'image.unsupported',
      tooLarge:'image.tooLarge', imageLimit:'image.limit', conflict:'image.cancelled', documentLimit:'editor.limit' };
    showToast(Content.t(messages[code] || 'image.failed'));
  }
}
editor.addEventListener('paste', event => {
  const files = [...(event.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
  if (!files.length) return;
  event.preventDefault(); void insertImageFiles(files);
});
UI.input('imageFile').addEventListener('change', () => {
  const input = UI.input('imageFile'); const files = [...(input.files || [])]; input.value = '';
  const target = pickerTarget; pickerTarget = null;
  if (files.length) void insertImageFiles(files, target);
});
