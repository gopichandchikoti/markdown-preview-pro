/* Images pasted into documents are stored here, in their own IndexedDB store, and referenced from Markdown as
   ![alt](#img-ID). Text documents therefore stay small and within the per-line limit. Values are data URLs. */
(function (root) {
  'use strict';
  const STORE = 'images';
  const MAX_IMAGES = 300;
  const MAX_DATA_URL = 3_000_000;
  const ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
  const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  function wrap<T>(request:IDBRequest<T>):Promise<T> {
    return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  }
  function done(tx:IDBTransaction):Promise<void> {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('transactionFailed'));
    });
  }
  function newId() { return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12); }
  /** A data URL is accepted only when it is a bounded, base64 image of an allowed type. SVG is never accepted. */
  function validData(value:unknown):value is string {
    if (typeof value !== 'string' || value.length > MAX_DATA_URL) return false;
    const match = /^data:(image\/[a-z]+);base64,[A-Za-z0-9+/]+={0,2}$/.exec(value);
    return Boolean(match && TYPES.includes(match[1]));
  }
  function jpegSize(bytes:Uint8Array, view:DataView):[number,number]|null {
    if (view.getUint16(0) !== 0xffd8) return null;
    let offset = 2;
    while (offset + 4 <= bytes.length && bytes[offset++] === 255) {
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (offset + 2 > bytes.length || marker === 0xda || marker === 0xd9) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]
        .includes(marker) && length >= 8) return [view.getUint16(offset + 5), view.getUint16(offset + 3)];
      offset += length;
    }
    return null;
  }
  function webpSize(bytes:Uint8Array, view:DataView):[number,number]|null {
    const tag = (at:number) => String.fromCharCode(...bytes.subarray(at, at + 4));
    if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP' || view.getUint32(4, true) + 8 > bytes.length) return null;
    if (tag(12) === 'VP8X') {
      const size = (at:number) => 1 + bytes[at] + bytes[at + 1] * 256 + bytes[at + 2] * 65536;
      return [size(24), size(27)];
    }
    if (tag(12) === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    if (tag(12) === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a)
      return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
    return null;
  }
  function rasterSize(bytes:Uint8Array, type:string):[number,number]|null {
    if (bytes.length < 24) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (type === 'image/jpeg') return jpegSize(bytes, view);
    if (type === 'image/webp' && bytes.length >= 30) return webpSize(bytes, view);
    const prefix = String.fromCharCode(...bytes.subarray(0, 6));
    if (type === 'image/gif' && (prefix === 'GIF87a' || prefix === 'GIF89a'))
      return [view.getUint16(6, true), view.getUint16(8, true)];
    if (type === 'image/png' && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
        view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452)
      return [view.getUint32(16), view.getUint32(20)];
    return null;
  }
  function checkRaster(bytes:Uint8Array, type:string) {
    const size = rasterSize(bytes, type);
    if (!size || !size[0] || !size[1]) throw new Error('invalidImage');
    if (Math.max(...size) > 8192 || size[0] * size[1] > 16_000_000) throw new Error('tooLarge');
  }
  function rasterBlob(data:string) {
    if (!validData(data)) throw new Error('invalidImage');
    const type = data.slice(5, data.indexOf(';'));
    const bytes = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), char => char.charCodeAt(0));
    checkRaster(bytes, type);
    return new Blob([bytes], { type });
  }
  function readRecord(store:IDBObjectStore, id:string) {
    return wrap<ImageRecord|undefined>(store.get(id));
  }
  async function stageRestore(store:IDBObjectStore, images:readonly ImageRecord[], unresolved:ReadonlySet<string>,
    preservedReferences:ReadonlySet<string>) {
    const existing = new Set(await wrap(store.getAllKeys()));
    const reserved = new Set([...existing, ...images.map(i => i.id), ...unresolved, ...preservedReferences]);
    const ids = new Map<string,string>();
    const allocate = () => {
      let id = newId();
      while (reserved.has(id)) id = newId();
      reserved.add(id);
      return id;
    };
    for (const id of unresolved) if (existing.has(id)) ids.set(id, allocate());
    let count = existing.size;
    for (const image of images) {
      const old = existing.has(image.id) ? await readRecord(store, image.id) : undefined;
      if (old?.data === image.data) continue;
      const id = old || preservedReferences.has(image.id) ? allocate() : image.id;
      if (++count > MAX_IMAGES) throw Object.assign(new Error('imageLimit'), { code: 'imageLimit' });
      if (id !== image.id) ids.set(image.id, id);
      store.add({ ...image, id, createdAt:Date.now() });
    }
    return ids;
  }
  async function stageNew(store:IDBObjectStore, images:readonly ImageRecord[]) {
    if (await wrap(store.count()) + images.length > MAX_IMAGES) throw new Error('imageLimit');
    for (const image of images) {
      if (!ID_PATTERN.test(image.id) || !validData(image.data)) throw new Error('invalidImage');
      store.add({ ...image, createdAt:Date.now() });
    }
  }
  class ImageStore {
    db:IDBDatabase;
    constructor(db:IDBDatabase) { this.db = db; }
    private available() { return this.db.objectStoreNames.contains(STORE); }
    async count():Promise<number> { return this.available() ? wrap(this.db.transaction(STORE).objectStore(STORE).count()) : 0; }
    async put(data:string, id = newId()):Promise<string> {
      if (!this.available() || !validData(data) || !ID_PATTERN.test(id)) throw new Error('invalidImage');
      const tx = this.db.transaction(STORE, 'readwrite');
      const completion = done(tx);
      try { await stageNew(tx.objectStore(STORE), [{ id, data }]); }
      catch (error) {
        try { tx.abort(); } catch { /* The request may already have aborted it. */ }
        await completion.catch(() => undefined);
        throw error;
      }
      await completion;
      return id;
    }
    async get(id:string):Promise<string|null> {
      if (!this.available() || !ID_PATTERN.test(id)) return null;
      const record = await wrap<{ data:string }|undefined>(this.db.transaction(STORE).objectStore(STORE).get(id));
      return record && validData(record.data) ? record.data : null;
    }
    async all():Promise<ImageRecord[]> {
      if (!this.available()) return [];
      return (await wrap<ImageRecord[]>(this.db.transaction(STORE).objectStore(STORE).getAll())).filter(r => ID_PATTERN.test(r.id) && validData(r.data));
    }
  }
  function rewriteReferences(content:string, rewrite:(id:string)=>string):string {
    // Fences, math and code follow the rules in parser.ts, so only references shown as images are rewritten.
    let fence = '';
    let math = false;
    return content.split('\n').map(line => {
      const mark = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(`{3,}(?!.*`)|~{3,})/.exec(line)?.[1];
      if (fence) {
        const row = line.trim();
        if (row.length >= fence.length && row === fence[0].repeat(row.length)) fence = '';
        return line;
      }
      if (!math && mark) { fence = mark; return line; }
      if ( /^\$\$\s*$/.test(line)) { math = !math; return line; }
      if (math || /^\$\$.+\$\$\s*$/.test(line)) return line;
      return line.replace(/\\[^\n]|(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)|(?<!\$)\$(?!\s|\$)([^$\n`]*?[^\s\\$`])\$(?!\d)|(!\[[^\]]*\]\(#img-)([A-Za-z0-9-]{8,64})(\))/g,
        (match, _ticks:string|undefined, _math:string|undefined, prefix:string|undefined, id:string, suffix:string) =>
          prefix ? prefix + rewrite(id) + suffix : match);
    }).join('\n');
  }
  function referencedIds(documents:ReadonlyArray<{ content:string }>):Set<string> {
    const ids = new Set<string>();
    for (const doc of documents) rewriteReferences(doc.content, id => { ids.add(id); return id; });
    return ids;
  }
  const api = { ImageStore, validData, checkRaster, rasterBlob, readRecord, stageRestore, stageNew, rewriteReferences,
    referencedIds, MAX_IMAGES, MAX_DATA_URL, TYPES, ID_PATTERN };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WorkspaceImages = api;
})(globalThis);
