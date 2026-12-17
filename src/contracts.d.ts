type EntityKind = 'folders' | 'documents';
type SaveStatus = 'saved' | 'saving' | 'dirty' | 'failed' | 'conflict';
type WorkspaceSortMode = 'custom' | 'name-asc' | 'name-desc' | 'created-desc' | 'created-asc' | 'modified-desc' |
  'modified-asc';
type ErrorDetail = Record<string, string>;
interface MarkdownImport { name:string; content:string }
type MarkdownFile = Pick<File,'name'|'size'|'stream'>;
interface WorkspaceFolder {
  id: string; parentId: string | null; name: string; createdAt: number; updatedAt: number; sortOrder: number;
}
interface WorkspaceDocument {
  id: string; folderId: string; name: string; titleMode: 'auto' | 'manual'; content: string; revision: string;
  createdAt: number; updatedAt: number; sortOrder: number;
}
interface InitializationMarker {
  schemaVersion: number; legacyImported: boolean; defaultFolderId: string | null; initialDocumentId: string | null;
}
type MetadataRecord = { key: 'initialized'; value: InitializationMarker } | { key: 'generation'; value: number };
interface WorkspaceSnapshot { folders: WorkspaceFolder[]; documents: WorkspaceDocument[]; meta: MetadataRecord[] }
interface WorkspaceView {
  tabs: string[]; active: string | null; selectedFolder: string | null; expanded: string[]; sidebar: boolean;
  layout: 'split' | 'editor' | 'preview'; split: number; sync: boolean; wrap: boolean; outline: boolean;
  /** Per-folder Explorer order, keyed by folder id; a missing entry means custom order. */
  sort: Record<string, WorkspaceSortMode>;
}
interface DocumentSession {
  document: WorkspaceDocument; content: string; start: number; end: number; direction: 'forward' | 'backward' | 'none';
  top: number; left: number; previewTop: number; dirty: boolean; timer: ReturnType<typeof setTimeout> | undefined;
  saving: Promise<boolean> | null; suggestion?: string | null; revertName?: string | null;
}
interface ContentModelShape { schemaVersion: number; defaultLocale: string; locales: Record<string, Record<string, string>> }
interface ContentAdapter { t(key: string, values?: Record<string, string | number>): string; locale: string }
interface ModelAPI {
  MAX_ITEMS: number; MAX_DEPTH: number; MAX_IMPORT_FILES:number; id(): string; fail(code: string, detail?: ErrorDetail): never;
  text(key: string, values?: Record<string, string | number>): string;
  normalizeName(value: string, file?: boolean): string;
  uniqueName<T extends {id:string;name:string}>(records: T[], parentKey: keyof T, parentId: string | null,
    desired: string, exclude?: string): string;
  untitled(documents: WorkspaceDocument[], folderId: string): string;
  validateTree(value: { folders: WorkspaceFolder[]; documents: WorkspaceDocument[]; meta?: MetadataRecord[] }): true;
  generation(state: WorkspaceSnapshot): number; marker(state: WorkspaceSnapshot): InitializationMarker;
  WorkspaceError: new(code: string, detail?: ErrorDetail) => Error & {code:string; detail?:ErrorDetail};
}
interface ImageRecord { id: string; data: string; createdAt?: number }
interface ImageAdapter {
  put(data: string, id?: string): Promise<string>; get(id: string): Promise<string | null>; all(): Promise<ImageRecord[]>;
  count(): Promise<number>;
}
declare var WorkspaceImages: { ImageStore: new (db: IDBDatabase) => ImageAdapter; validData(value: unknown): value is string;
  checkRaster(bytes:Uint8Array,type:string):void; rasterBlob(data:string):Blob;
  rewriteReferences(content:string, rewrite:(id:string)=>string):string;
  readRecord(store:IDBObjectStore,id:string):Promise<ImageRecord|undefined>;
  stageRestore(store:IDBObjectStore,images:readonly ImageRecord[],unresolved:ReadonlySet<string>,
    preservedReferences:ReadonlySet<string>):Promise<Map<string,string>>;
  stageNew(store:IDBObjectStore,images:readonly ImageRecord[]):Promise<void>;
  referencedIds(documents: ReadonlyArray<{ content: string }>): Set<string>; MAX_IMAGES: number; MAX_DATA_URL: number; TYPES: string[]; ID_PATTERN: RegExp };
interface DatabaseAPI {
  openDatabase(factory?: IDBFactory | null, name?: string): Promise<IDBDatabase>;
  transact<T>(db: IDBDatabase, mode: IDBTransactionMode, transform: (state: WorkspaceSnapshot) => T): Promise<T>;
  withImages<T>(db:IDBDatabase,mode:IDBTransactionMode,transform:(state:WorkspaceSnapshot,store:IDBObjectStore)=>Promise<T>):Promise<T>;
  readGeneration(db:IDBDatabase):Promise<MetadataRecord|undefined>;
  writeDocument(db:IDBDatabase,id:string,
    update:(doc:WorkspaceDocument|undefined,generation:MetadataRecord|undefined)=>WorkspaceDocument):Promise<WorkspaceDocument>;
}
interface RepositoryAdapter {
  db: IDBDatabase;
  db: IDBDatabase;
  initialize(readLegacy: () => string | null, names?: {folder:string;file:string;welcome?:string}): Promise<WorkspaceSnapshot>;
  snapshot(): Promise<WorkspaceSnapshot>;
  readGeneration():Promise<number>;
  change<T>(transform: (state: WorkspaceSnapshot) => T): Promise<T>;
  restoreBackup(backup:BackupData,mode:string,generation:number):Promise<void>;
  createFolder(parentId: string | null, name: string): Promise<WorkspaceFolder>;
  createDocument(folderId: string, content?: string, name?: string): Promise<WorkspaceDocument>;
  importDocuments(folderId:string|null, documents:ReadonlyArray<MarkdownImport>):Promise<WorkspaceDocument[]>;
  save(id: string, revision: string, content: string): Promise<WorkspaceDocument>;
  saveAttached(id:string,revision:string,content:string,images:readonly ImageRecord[]):Promise<WorkspaceDocument>;
  rename(kind: 'documents', id: string, name: string, revision: string): Promise<WorkspaceDocument>;
  rename(kind: 'folders', id: string, name: string, revision?: string): Promise<WorkspaceFolder>;
  rename(kind: EntityKind, id: string, name: string, revision?: string): Promise<WorkspaceFolder | WorkspaceDocument>;
  move(kind: 'documents', id: string, parentId: string, revision: string): Promise<WorkspaceDocument>;
  move(kind: EntityKind, id: string, parentId: string | null, revision?: string): Promise<WorkspaceFolder | WorkspaceDocument>;
  duplicate(id: string): Promise<WorkspaceDocument>;
  duplicateFolder(id:string):Promise<WorkspaceFolder>;
  /** Writes the complete sibling order of one kind; `moved` first re-parents that item in the same transaction. */
  reorder(kind: EntityKind, parentId: string | null, orderedIds: ReadonlyArray<string>,
    moved?: { id: string; revision?: string }): Promise<WorkspaceFolder | WorkspaceDocument | null>;
  remove(kind: EntityKind, id: string, generation: number): Promise<void>;
  removeMany(items: ReadonlyArray<{kind:EntityKind;id:string}>, generation: number): Promise<void>;
  close(): void;
}
interface SelectionRef { id: string | null; kind: EntityKind }
interface WorkspaceInstance {
  repository: RepositoryAdapter; snapshot: WorkspaceSnapshot; state: WorkspaceView; selected: SelectionRef;
  statuses: Map<string, SaveStatus>; sessions: Map<string, DocumentSession>; query: string; activity: number;
  pendingDocument:boolean;
  pendingLabel:string;
  multi:Set<string>; selectMode:boolean;
  reorderTab(id:string,target:string,after:boolean):void; images:ImageAdapter|null; kindOf(id:string):EntityKind; check(id:string, range?:boolean):void; checkAll(on:boolean):void; setSelectMode(on:boolean):void;
  active(): WorkspaceDocument | undefined; generation(): number; destination(tab?:boolean): string | null | undefined;
  persist(): void; notice(message:string): void; error(error:unknown): void;
  run(action:()=>Promise<unknown>|unknown): Promise<boolean>; refresh(): Promise<void>;
  activate(id:string, focus?:boolean): void; close(id:string): Promise<void>; newFile(tab?:boolean): Promise<void>;
  select(selection:SelectionRef): void; expand(id:string, force?:boolean): void; sidebar(visible?:boolean):void;
  sortMode(folderId:string|null): WorkspaceSortMode; setSort(folderId:string, mode:WorkspaceSortMode): void;
  render():void; updateSaveStatus(id?:string):void; broadcast?:()=>void; refreshExternal?:()=>Promise<void>;
  realSave?: RepositoryAdapter['save'];
}
interface DialogOptions {
  title:string; label?:string; value?:string; choices?:Array<{value:string;label:string}>; message?:string;
}
interface BackupData {
  format:'md-preview-pro'; version:1; metadata:{schemaVersion:1}; folders:WorkspaceFolder[]; documents:WorkspaceDocument[]; images?:ImageRecord[];
}
interface BackupAPI {
  MAX_BYTES:number; validate(value:unknown):BackupData; decode(bytes:Uint8Array):BackupData;
  readBackup(file:Pick<Blob,'size'|'stream'>):Promise<Uint8Array>;
  encode(snapshot:Pick<WorkspaceSnapshot,'folders'|'documents'>, images?:ReadonlyArray<ImageRecord>):BackupData;
  apply(state:WorkspaceSnapshot, backup:BackupData, mode:string, generation:number):void;
  bind():void; exportWorkspace():Promise<void>; exportActive():Promise<void>; download(value:string,name:string,type?:string):void;
}
declare var ContentModel: ContentModelShape;
declare var Content: ContentAdapter;
declare var WorkspaceModel: ModelAPI;
declare var WorkspaceDB: DatabaseAPI;
declare var WorkspaceMigration: {
  initialize(state:WorkspaceSnapshot, readLegacy:()=>string|null, names:{folder:string;file:string;welcome?:string}):
    {documentId:string;content:string}|undefined;
};
declare var WorkspaceRepository: { Repository: new(db:IDBDatabase)=>RepositoryAdapter };
declare var WorkspaceState: {
  read(storage?:Pick<Storage,'getItem'>):unknown;
  reconcile(value:unknown, snapshot:Pick<WorkspaceSnapshot,'folders'|'documents'>):WorkspaceView;
  write(value:WorkspaceView, storage?:Pick<Storage,'setItem'>):boolean;
};
declare var Workspace: WorkspaceInstance;
declare var WorkspaceController: {start(beforeRestore?:()=>void):Promise<WorkspaceInstance|null>; Controller:new(r:RepositoryAdapter,s:WorkspaceSnapshot)=>WorkspaceInstance};
declare var EditorBridge: {
  session(w:WorkspaceInstance,id?:string|null):DocumentSession|null;
  capture(w:WorkspaceInstance):void; restore(w:WorkspaceInstance):void; changed(w:WorkspaceInstance|undefined):void;
  editorVersion():number;
  flush(w:WorkspaceInstance,id?:string|null):Promise<boolean>; flushAll(w:WorkspaceInstance):Promise<boolean>;
  start(w:WorkspaceInstance):void; status(w:WorkspaceInstance):void; unavailable():void;
};
declare var WorkspaceDialog: {ask(options:DialogOptions):Promise<string|true|null>};
declare var WorkspaceTitle: {bind(w:WorkspaceInstance):void; update(w:WorkspaceInstance):void; schedule(w:WorkspaceInstance):void};
declare var WorkspaceShortcuts: {bind(w:WorkspaceInstance):void};
declare var WorkspaceSync: {start(w:WorkspaceInstance):void};
declare var WorkspaceBackup: BackupAPI;
declare var FileBytes: {
  read(file:Pick<Blob,'size'|'stream'>, options:{maxBytes:number;overflowCode:string}):Promise<Uint8Array<ArrayBuffer>>;
};
declare var MarkdownFiles: {
  read(files:ReadonlyArray<MarkdownFile>):Promise<MarkdownImport[]>; MAX_FILE_BYTES:number; MAX_BATCH_BYTES:number;
};
declare var WorkspaceMarkdownImport: { bind():void; open(files:ReadonlyArray<MarkdownFile>):Promise<void> };
declare var WorkspaceActions: {bind(w:WorkspaceInstance):void; cycle(w:WorkspaceInstance,direction:number):boolean; path(w:WorkspaceInstance,id:string|null):string; moveItem(w:WorkspaceInstance,id:string,destination:string|null):Promise<void>;
  placeItem(w:WorkspaceInstance,id:string,targetId:string,after:boolean):Promise<void>; nudge(w:WorkspaceInstance,id:string,offset:number):Promise<void>};
interface TabsOptions {
  container:HTMLElement;documents:WorkspaceDocument[];state:WorkspaceView;statuses:Map<string,SaveStatus>;
  activate(id:string,focus?:boolean):void;close(id:string):void;reorder(id:string,target:string,after:boolean):void;
}
declare var WorkspaceTabs: {renderTabs(options:TabsOptions):void};
interface ExplorerOptions {
  container:HTMLElement;snapshot:WorkspaceSnapshot;state:WorkspaceView;selected:SelectionRef;query:string;
  select(selection:SelectionRef):void;open(id:string):void;expand(id:string):void;
  mode:boolean;checked:ReadonlySet<string>;check(id:string,range:boolean):void;move(id:string,destination:string|null):void;
  order(folderId:string|null):WorkspaceSortMode; place(id:string,targetId:string,after:boolean):void;
}
declare var WorkspaceExplorer: {
  renderExplorer(options:ExplorerOptions):void;
  keyboard(container:HTMLElement,expand:(id:string)=>void,collapse:(id:string)=>void,select:(id:string)=>void,
    nudge:(id:string,offset:number)=>void):void;
};
declare var WorkspaceOrder: {
  SORT_MODES:ReadonlyArray<WorkspaceSortMode>; isSortMode(value:unknown):value is WorkspaceSortMode;
  compareNames(a:string,b:string):number;
  sortRecords<T extends Pick<WorkspaceFolder,'id'|'name'|'sortOrder'|'createdAt'|'updatedAt'>>(records:ReadonlyArray<T>,
    mode:WorkspaceSortMode):T[];
  children(snapshot:Pick<WorkspaceSnapshot,'folders'|'documents'>, parentId:string|null,
    mode:WorkspaceSortMode):Array<WorkspaceFolder|WorkspaceDocument>;
  nextOrder(siblings:ReadonlyArray<{sortOrder:number}>, floor?:number):number;
};
declare var StrictJSON: {parseJSON(text:string):unknown};
interface SecurityAdapter {
  sanitize(html:string):DocumentFragment; validDocument(source:unknown):source is string;
  safeUrl(value:unknown,imagesOnly?:boolean):string|null; MAX_CHARACTERS:number;
}
declare var MarkdownSecurity:SecurityAdapter;
declare var DOMPurify:typeof import('dompurify');
declare var RawRecovery:WorkspaceSnapshot|null|undefined;
declare var Recovery:{original:string;legacy:string|null}|null|undefined;
interface Window {
  Workspace:WorkspaceInstance; copied:string[]; destination:string; hacked?:boolean;
  policyViolation(directive:string):void;reportCSP(directive:string):void;
  axe: typeof import('axe-core');
  releaseDocumentCreation:()=>void;
}
