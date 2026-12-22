# MD Preview Pro architecture

## Contents

1. Scope and boundaries
2. Overview and decisions
3. Source ownership
4. Data model and migration
5. Repository contracts
6. Screens, navigation and editor state
7. Autosave, synchronization and failures
8. Backup and restore
9. Security, privacy and egress
10. Design and accessibility
11. Content contract
12. Build, tests and delivery
13. Requirements traceability and dated evidence
14. Limits and extension rules
15. Standard v2.6.0 applicability review
16. Production review enhancements

## 1. Scope and boundaries

Enhance the existing browser editor for a single browser profile’s local Markdown workspace. Preserve
toolbar, themes, search, outline, tasks, statistics, downloads, HTML copy and image consent. No accounts,
backend database, cloud/AI/telemetry, native filesystem integration, installation package, payments or
cross-device synchronization. Native adapters, HTTP mutation APIs and service operations are N/A.
The loopback Node server serves allowlisted files from the built `public/` artifact. Build and verify
with Node 22.23.5 or a later Node 22 patch. The npm lock supplies runtime and development dependencies.
Product version 1.0.0 is owned by package.json; database schema and backup version are separately v1.

## 2. Overview and decisions

```mermaid
flowchart LR
  UI[Explorer and tabs] --> C[Workspace controller]
  E[Existing editor workflows] --> B[Active-document bridge]
  B --> R[Transactional repository]
  C --> R
  R --> DB[(IndexedDB v1)]
  S[BroadcastChannel and polling] --> C
  DB --> BK[Validated JSON backup]
  E --> P[Bounded parser]
  P --> D[DOMPurify]
  D --> DOM[Detached safe DOM and preview]
```

Diagram source is provided; a Mermaid parser was not run. No diagram-render validation is claimed.

ADR-1: preserve the HTML interface and parser/design tokens, with all handwritten application, tooling
and test source converted to strict TypeScript per user direction. TypeScript 7.0.2 emits browser classic
scripts and Node CommonJS into ignored dist/. src/contracts.d.ts owns typed entities, repository/session
contracts and integration globals; src/dom.ts checks static DOM elements at runtime. No React/Next.js
framework is needed for the local-only workflow. The former 542-line app.js is now a small state entry.
All new handwritten TypeScript modules stay below 300 lines. Original CSS remains a legacy size exception.

ADR-2: IndexedDB is the source of truth, with an atomic v1 seed/legacy marker. localStorage remains for
appearance/UI state and the retained legacy source. UUID revision tokens plus workspace generations
protect against stale writes, destructive confirmations and restore races. Whole snapshots simplify
integrity checks at current scope; large-workspace CPU/memory optimization is deferred pending profiling.

ADR-3: suggest filenames deterministically and require explicit acceptance. This avoids unstable names
while typing and makes title ownership clear. A manual/accepted/dismissed title is never auto-overwritten.
Revert is offered in the current session. No AI/network costs; no service dependency or account lock-in.
Exit strategy: single Markdown downloads and versioned JSON backups.

ADR-4: conflicts preserve local drafts in memory and keep the committed remote revision. Recovery makes
a new document; there is no last-writer-wins content overwrite. External deletion of dirty documents also
keeps the draft available for recovery. Unsaved drafts are included as separate backup records.

ADR-5: import local Markdown by drag/drop or the equivalent native file picker. Reuse the repository,
tab controller, sanitizer and editor rather than adding a framework or filesystem bridge. Read and
validate a bounded batch before one atomic import transaction, never replace an existing document.
Preserve normalized original filenames with manual title ownership and numbered collision suffixes.
This copies files into IndexedDB; native file handles, write-back and directory imports are out of scope.

## 3. Source ownership

| Owner | Capability |
|---|---|
| src/app.ts | Shared legacy editor state and save dispatch |
| src/editor/render.ts | Safe preview, image consent, stats, cursor and outline |
| src/editor/commands.ts | Formatting, search, tasks, clipboard, downloads, clear |
| src/editor/layout.ts | Themes, wrap/sync/outline toggles and desktop splitter |
| src/editor/bridge.ts | Per-document sessions, autosave, status and lifecycle recovery |
| src/editor/start.ts | Existing command whitelist and editor listeners |
| src/workspace/db.ts | IndexedDB v1 open/upgrade/blocked/versionchange and transaction completion |
| src/workspace/migration.ts | Atomic fresh/legacy initialization |
| src/workspace/model.ts | Entity/name/tree limits and collision policies |
| src/workspace/repository.ts | CRUD, CAS revisions and atomic subtree deletion |
| src/workspace/workspace-state.ts | Validated lightweight view preferences |
| src/workspace/controller.ts | Active tabs, selection, Explorer state and UI composition |
| src/workspace/explorer.ts, tabs.ts, dialog.ts | Accessible DOM controls and focus behavior |
| src/workspace/actions.ts | Reviewed create/rename/move/duplicate/delete workflows |
| src/workspace/title.ts, shortcuts.ts | Offline suggestions and delivered keyboard events |
| src/workspace/sync.ts | Invalidation, refresh and explicit conflict resolution |
| src/workspace/backup.ts | Validated export/import and explicit storage permission |
| src/files.ts | Bounded byte streams shared by both import formats |
| src/workspace/markdown-files.ts | Markdown filename, UTF-8, byte/batch and document validation |
| src/workspace/markdown-import.ts | File drop/picker feedback, transaction and tab activation |
| src/parser.ts, security.ts | Compact parser (block readers, then inline rules) and maintained DOMPurify boundary |
| src/json.ts, content.ts | Duplicate-key JSON validation and typed content adapter |
| tools/server.ts | Exact runtime allowlist, loopback listener and response headers |
| tools/vendor.ts, content.ts, check.ts | Locked vendor prep, model bundling and recursive checks |
| public/index.html, styles.css, workspace.css | App shell, existing tokens/prose and responsive workspace extensions |

## 4. Data model and migration

Database `md-preview-pro-workspace`, physical IndexedDB schema v4. The initialization marker and portable
backup each use version 1. Upgrades create the stores in the upgrade transaction. Version 3 introduced
images and v4 removed the retired versions store. IDs are opaque stable strings. UTC millisecond
timestamps and nonnegative sort orders are validated. Files always reference a folder.

| Store | Fields / invariant |
|---|---|
| folders | id, parentId, name, createdAt, updatedAt, sortOrder; acyclic, maximum 64 levels |
| documents | id, folderId, name, titleMode auto/manual, content, revision, timestamps, sortOrder |
| workspaceMeta | initialized with schemaVersion/defaultFolderId/initialDocumentId/legacyImported; generation |
| images | id, bounded raster data URL, createdAt. Capacity is 300 records across writes |

Maximum 10,000 entities combined. Sibling names are case-insensitive and unique per kind. Folder/file
names may coincide. Names are NFC, trimmed, at most 100 characters; unsafe path/control/device names are
rejected. Files normalize the .md extension. Duplication adds a numbered suffix and new UUID; folder duplication atomically remaps the entire
subtree to independent folder/document IDs while preserving content. Ordinary
writes preserve the original 200,000 character / 10,000 line / 10,000 character-per-line limits.

Explorer order (src/workspace/order.ts) is deterministic. Each folder lists its folders, then its files.
Custom order, the default, sorts by stored sortOrder, then natural name (Intl.Collator `en`, numeric,
base sensitivity: Day 2 before Day 10), then ID. Name A-Z/Z-A and created/modified newest/oldest
modes fall back to natural name, custom order and ID. Original/imported order and custom order are one
mode: reordering rewrites sortOrder. A folder's mode is device UI state (WorkspaceView.sort, keyed by
folder ID; custom is stored as no entry; unknown folders/modes are dropped on load). Top-level folders
always use custom order. New, moved and duplicated items go after their siblings
(max(now, largest sibling sortOrder + 1)). A Markdown batch is ranked by natural name; tabs still open in
picked order. Folder duplication keeps every inner sortOrder. Backups already carry sortOrder, so
export, merge and replace keep order; existing data displays correctly without reimport.
Reordering (drag before/after, Alt+Up/Down) writes the visible order. A folder shown by name or date
switches to custom order and says so.

Initialization reads md-preview-pro-content only when the transactional initialized marker is absent.
A null check distinguishes missing from empty. One My Notes folder and one guide or imported Untitled 1.md
are inserted with the marker in one readwrite transaction; serialized multi-window initialization cannot
create duplicates. Legacy content is neither trimmed nor bounded during migration. A subsequent read
verifies the imported content. Abort rolls back both records and marker. The legacy key is never removed
or updated by this workspace. md-preview-theme is preserved. Fresh reloads do not create more documents.

## 5. Repository contracts

Tree mutations validate before and after their transforms. An ordinary save reads one document and one
generation record. Restore and image insertion include the images store in the write transaction.
Transactional callbacks await only IndexedDB requests issued in that transaction. Image decoding and
confirmation happen before opening it. Transactions resolve on completion and reject on abort.

CreateDocument validates its content and folder reference. Save requires the exact current revision;
rename/move of documents also require the current revision. Each successful write creates a new UUID
revision. Folder moves validate the complete resulting graph, preventing self/descendant moves. Delete
requires the workspace generation captured before confirmation and removes subtree files atomically.
Restore uses the same generation protection and changes imported revisions to invalidate old editors.
Failures use internal semantic error codes; UI resolves bounded actionable model messages. Validation
errors may carry a detail (record name, clipped to 80 printable characters, and field). When the model has
an `error.<code>.detail` message, the notice names the record, for example a backup file name without .md
(code missingExtension) or a field with an invalid value.

Reorder(kind, parentId, orderedIds, moved?) must list every current same-kind sibling exactly once; a
stale or partial list is refused as conflict, so a window cannot hide items another window added.
With moved, the item is re-parented in the same transaction after the usual revision check (documents
get a new revision). Reordering alone changes no revision or updatedAt.

ImportDocuments accepts a destination folder ID (or null for My Notes) and 1-32 name/content pairs.
The repository validates document limits, names, references and total entity limits, assigns new IDs
and revisions, and resolves collisions inside the transaction. Failure rolls back every imported
document and any fallback folder. Serialized competing imports cannot replace each other's documents.
It changes no schema or legacy migration markers; existing files, drafts and revisions are retained.

## 6. Screens, navigation and editor state

Toolbar → shared tab strip → status/layout/suggestion feedback → editor/preview, with Explorer on the
left and the existing optional outline on the right. On narrow widths Explorer is a dismissible drawer;
main content is inert while it covers the workspace. Resizing/orientation changes refresh that boundary.
New File uses the selected folder and starts with the guide. The + button falls back to the active
file’s parent, then My Notes. Reopening a file reuses its tab. Closing a tab retains its file. Explicit
empty tabs remain empty on reload; stale references reconcile to a valid document when available.

Sessions map document ID to body, base revision, selection/direction, horizontal/vertical editor scroll,
preview scroll and dirty/saving state. Capture before switching; restore then render the selected body.
All existing actions use the active textarea. Task indexing excludes fenced code. Closing a tab awaits
its write and keeps failed/conflicting drafts open. Undo and caret/scroll persistence across reloads are
not promised. UI preferences persist tab order/active/selection/expansion, sidebar, theme, layout, split,
wrap, sync and outline. Narrow windows initially close Explorer. Preference failure is reported.

## 7. Autosave, synchronization and failures

300 ms debounced save; drain on tab close, pagehide and hidden visibility. beforeunload warns about dirty
sessions as a last defense. Saved is displayed only after transaction completion. A failed or oversized
write keeps the body in memory with retry/export. A single storage Retry captures the latest edited
fallback at the transition to the reopened workspace. It saves the recovery copy through the bounded
batch import path under a new ID. A failed copy stays in memory with a dedicated Markdown download and
save action. Blocked opens report failure after a bounded wait. Versionchange closes old connections.

BroadcastChannel carries invalidation only, never document bodies. Focus and two-second visible-window
polling first read only the durable generation record. A changed generation triggers a snapshot read.
In-flight saves/activity prevent stale refresh
results from replacing newer editor sessions. Dirty editors compare their base token to remote tokens;
CAS remains the final transaction guard. Local recovery writes a new document without overwriting the
remote original. Reload remote requires explicit confirmation; external deletion can also be recovered.
Channels/timers close on pagehide; BFCache restoration reloads persisted state. No remote server exists.

Quota/denial/aborted transactions are actionable errors, never false success. Invalid startup data is
left in place and raw records are offered as recovery JSON where reads still work. Raw recovery data may
need manual inspection. Browser corruption/eviction or process termination cannot be made lossless by
JavaScript; a crash before a commit can lose the last debounce interval or failed in-memory draft.

## 8. Backup and restore

Versioned UTF-8 JSON: format md-preview-pro, version 1, metadata.schemaVersion 1, folder and document
arrays and optional image records. Normal export reads the tree and its required images together in one
read-only transaction and includes recovery copies of outstanding drafts. Unreadable media or an export
above the import bound yields a separately named manual text recovery file. Users can export one note
and its attachments from the command palette. Recovery export remains available if initialization fails.

Import bounds file.size and actual streamed bytes at 32 MiB before retaining each chunk,
cancels the reader on failure, and limits retained chunks to 65,536. It rejects invalid UTF-8/JSON, duplicate JSON keys,
excessive JSON nesting, bad IDs/types/names/references/cycles/counts. Oversized legacy bodies may be
restored within the backup byte bound without parsing them. Only contract fields are copied. Counts and
Merge/Replace choices precede confirmation. Merge remaps imported tree IDs and resolves root-folder
collisions. Version 1 archives with unresolved references disclose the count in the preview. Imports
reject duplicate image IDs, invalid MIME/signatures, excessive decoded dimensions and failed browser
decodes. Conflicting media IDs receive new IDs and only imported Markdown image destinations are
rewritten. Replace checks the generation again inside the four-store transaction. It pauses local
editing during commit and retains old attachment blobs for open windows. References to the same ID
and identical stored data reuse the existing record. The 300-record cap includes retained blobs.

Individual `.md` imports accept UTF-8 text, including empty files, BOM and original line endings.
The shared reader rejects metadata/actual-byte overflow before retaining chunks and cancels failed
reads. Limits are 800,000 bytes per file, 8 MiB total, 32 files; existing parser/document limits also
apply. Wrong extensions, unsafe names, binary controls and invalid UTF-8 refuse the whole batch before
storage changes. Directory drops are refused. Read failures, busy/modal state and failed writes report
localized errors without claiming success. No content is sent off-device. Imported previews use the
existing sanitizer/image-consent path; unconsented images make no requests. Native text/link drops
retain their existing behavior. The picker provides keyboard/touch access to the same pipeline.

The import controller captures the current draft, pauses editing/formatting during the read/commit,
opens all committed files in shared tabs (last active), then restores editor focus. It targets the
selected folder or active file's parent, falling back to My Notes if the workspace has no folders.
Names remain manual, so a heading suggestion cannot silently rename an imported file.
Browser API references checked 2026-11-17: [file drag/drop](https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API/File_drag_and_drop),
[Blob streams](https://developer.mozilla.org/en-US/docs/Web/API/Blob/stream),
and [strict UTF-8 decoding](https://developer.mozilla.org/en-US/docs/Web/API/TextDecoder/TextDecoder).

## 9. Security, privacy and egress

Assets: document text, local workspace metadata and preferences. Actors: profile owner, other software
using the profile, untrusted imported/Markdown content and remote link/image hosts. Trust boundaries:
local browser storage, parser output, imported bytes and explicit outbound navigation/media consent.
No identity/role system exists; profile users can read local data. No server write endpoints exist.

Flow remains source → bounded parser → DOMPurify allowlist → detached DOM → preview. HTML copy shares
that sanitizer. Scripts, event handlers, SVG, embedded documents, forms, unsafe inputs, clobbering IDs/
names and unsafe URL schemes are removed. Tasks/code controls use delegated listeners. Every remote
image loses src before insertion. An explicit per-image action can assign a validated HTTP(S) URL.
Clipboard HTML uses image descriptions. Standalone HTML embeds local images, uses placeholders for
remote or missing images and declares an image-only data URL policy. Mermaid output is displayed in an
SVG image context with strict renderer configuration. Print uses the preview and its consent state.
Links permit HTTP(S)/mailto/relative URLs without credentials and use noopener/noreferrer.
DOMPurify is locked at 3.5.1 (fixes advisory GHSA-hrxw-jjj6-2g2j, which made `npm audit` fail CI on
3.4.x). Since 3.5, sanitize can return null for input it cannot parse; the preview then fails closed with
an empty fragment, never raw markup.

| Data | Destination | Purpose / trigger | Retention / control |
|---|---|---|---|
| Bodies/folders | Same-origin IndexedDB | Local edits and explicit operations | Browser site data; explicit delete/restore/export |
| Preferences/legacy body | Same-origin localStorage | UI/theme and retained migration input | Browser site data; legacy retained for recovery |
| Invalidation only | Same-origin BroadcastChannel | Automatic workspace refresh | No message history retained by the app |
| Markdown/JSON/HTML | Download/clipboard | Explicit user action | Destination owns its copy |
| Image URL/IP | Chosen HTTP(S) image host | Per-image Load remote image | Host-controlled; no referrer |
| Link URL/IP | Followed host | Explicit navigation | Destination-controlled; no referrer |

The server keeps an exact asset allowlist, Host checks, GET/HEAD-only methods, loopback binding and
no-store. `vercel.json` supplies the static headers used by the local server and configures `public/`
as the build output. The CSP disallows inline script, framing and outbound API connections. It permits
inline styles for layout and KaTeX. Public hosting remains unverified for this revision. Sanitizer tests are scoped controls,
not ASVS/security certification. Relevant ASVS 5.0 concerns: encoding/sanitization, URL/file validation,
configuration and client data protection; a full control-ID audit was not performed.

## 10. Design and accessibility

Existing compact tokens, local system fonts and split editor are retained. Compared directions: (a) a
dense Explorer + shared tabs extending the current editor; (b) a spacious notebook/card dashboard. Choose
(a) for authoring continuity, information density and smaller DOM/CSS changes. No third-party visual
assets were copied; reference patterns were reimplemented with the app’s existing icons/styles.

References inspected 2026-11-17:
- [VS Code UI](https://code.visualstudio.com/docs/editing/getting-started/userinterface): Explorer/editor hierarchy; strong desktop fit.
- [Obsidian tabs](https://help.obsidian.md/tabs): reusable tabs and persisted layout; adapt mobile to scrolling buttons rather than copying its UI.
- [WAI tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/): roving focus, Home/End and keyboard alternatives; native buttons minimize overhead.
- [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB) and
  [BroadcastChannel](https://developer.mozilla.org/en-US/docs/Web/API/BroadcastChannel): transactional/versionchange and same-origin invalidation boundaries.

Explorer has tree/group/treeitem semantics and arrow navigation. Tabs use aria-owns to own tab controls
while per-tab close buttons remain independent accessible controls outside tablist ownership. Active
tabs have visible styling and scroll into view. Dialogs use native modal focus/cancel behavior. Editor
Escape then Tab/Shift+Tab exits indentation behavior. Ctrl/Cmd+0 is not intercepted; browser-reserved
Tab/N/W/digit shortcuts are conditional, with in-app alternatives. Splitter has separator value metadata;
mobile stacks panels. Buttons have visible focus; reduced motion disables animation. Current English
copy ships; RTL/translated layouts, screen readers, touch hardware and 200% browser zoom need broader QA.

## 11. Content contract

public/markdown-preview-pro.model.json is the only authored content source, including toolbar labels,
metadata, accessibility text, errors, placeholders, stats, alert labels/icons and export names. Build
rejects duplicate keys, schema errors, missing locale keys and mismatched named placeholders; it bundles
src/content-data.ts from the same model. Runtime uses this local validated copy (no external load); no
separate fallback dictionary exists. Unsupported device locale uses the default English dictionary.
Named interpolation and Intl.PluralRules avoid sentence concatenation. Tests cover unknown locales,
parity/placeholder failures and preference corruption. More languages/language-switch UI are not shipped.

## 12. Build, tests and delivery

npm ci installs the locked dependencies. npm run build compiles TypeScript 7.0.2, bundles model data,
and prepares the static artifact in public/. It copies the locked DOMPurify, KaTeX and Mermaid assets
and their license files into public/vendor. The loopback server serves built bytes from public/ and
reads its core allowlist from the shell. The restart helper propagates a bind failure on an occupied
port. It leaves the existing listener reachable.
npm run typecheck runs tsc --noEmit with strict/noEmitOnError. npm run check typechecks, syntax-checks
compiled files and validates HTML content references.
npm test runs domain/security tests using Node and dev-only fake-indexeddb. npm run e2e uses fresh
Playwright contexts with synthetic data and real browser IndexedDB. The fixture server is owned/cleaned
up by Playwright, with no reuse of unknown port 4175 services. npm audit checks dependency advisories.
axe-core is injected only through a test-intercepted same-origin URL; CSP is never disabled for tests.

CI uses frozen install, pinned action SHAs, read-only permissions, timeout, audit, verify and Chromium
E2E. Hosted CI runs are recorded below separately from local evidence. There is no deploy/publish/release job or native package.
The CI job reports the stable check name `build`, which protected `main` requires from GitHub Actions.
The 2026-11-17 PR check regression reproduced a missing `build` context while both `verify` runs passed.
Restoring the job identifier fixes that contract without changing protection settings or verification steps.
Renaming this check requires coordinating its required-check contract; successful checks under another
name do not satisfy it. See [GitHub's troubleshooting guidance](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks).
The user subsequently authorized a new feature branch, committing/pushing all changes, and opening a PR.
Merging, deployment and publication remain unauthorized. No user-profile storage was modified by tests.
The feature/local-first-workspace-typescript and feature/markdown-file-drop branches opt out of automatic Vercel Git deployment via
vercel.json, following [Vercel’s branch configuration](https://vercel.com/docs/project-configuration/git-configuration)
checked 2026-11-17. This preserves the existing published demo while source review proceeds.

## 13. Requirements traceability and dated evidence

Baseline: revision 5e8c6d850ca31584151031d29d07112e491a209a, Windows, Node 22.13.1/npm 10.9.2.
The working tree already contained uncommitted security refactoring, tests, docs, CI and vendor assets;
these were preserved. Historical 2026-11-07 clean-tree/test statements describe the earlier audit only.
This evidence covers the initial workspace rollout on 2026-11-17.

| Capability | Acceptance | Owner | Status / evidence | Risk |
|---|---|---|---|---|
| Phase 0 audit | Inspect code/docs/state; preserve work | Repo and this guide | Passed: baseline ci/verify, 4 Node + 2 Edge tests, zero audit findings | Existing work was dirty |
| Phase 1 data | Lossless/idempotent migration, CRUD/CAS/rollback | db/model/migration/repository | Passed before UI: 10 new data tests + 4 security tests | Browser durability limits |
| Phase 2 UI | Nested Explorer and shared tabs | controller/actions/explorer/tabs | Passed isolated browser gate before editor integration | No large-workspace profiling |
| Phase 3 editor | 20 files, 3 levels, 12 tabs, independent edits/caret/scroll | editor bridge | Passed 4 browser journeys before naming | Undo not persisted |
| Phase 4 naming | Offline suggestions, collisions/manual ownership, shortcuts | title/shortcuts | Passed unit and 5 browser journeys before sync | Browser-reserved shortcuts |
| Phase 5 reliability | External sync, conflicts, quota/retry | sync/bridge | Passed 7 browser journeys before backup | Uncommitted crash loss possible |
| Phase 6 backup/QA | Round trip, invalid import, migration/storage and responsive QA | backup/tests/e2e | Final evidence below | 32 MiB import bound |
| Markdown drop/picker | Original filename tab, preview, durable copy, safe batch failure/collisions | files/markdown-files/markdown-import/repository | Verified: 6 Node and 6 browser journeys | UTF-8/size limits; no native write-back |
| Explorer ordering (P0) | Deterministic natural order, 7 modes, per-folder choice, drag/keyboard reorder, order kept by import/duplicate/move/backup, named backup errors | order/explorer/actions/repository/model/backup | Verified 2026-12-15: regression failed on main c98b578 (storage order), then 24 new Node and 6 new Edge tests passed, including the real 35-document course backup (env-gated) | Sort choice is per device; root folders use custom order only |

Markdown import enhancement, 2026-11-17: baseline 0b9782d, integrated with origin/main a83674a after
the earlier workspace PR was merged and main moved the static shell/styles into public/. Standard
engineering complexity; recommended GPT-6.1 Sol High, with no model-switch tool or delegation used.
Slices: reproduce missing drop behavior; implement bounded decoding/atomic repository import and
verify data failure/rollback; wire drop/picker/tabs and inspect responsive UI; run wider gates.
The initial single-file browser regression failed with no imported tab before implementation.
npm run verify then passed strict build/types/syntax/content checks, all 30 Node tests and the secret
scan; npm run e2e passed 26 Edge journeys, including the six new import journeys. Moderate npm audit
reported zero vulnerabilities. The shared stream change also passed existing backup regressions.
Import checks cover original/duplicate names, empty/Unicode/CRLF/BOM text, actual and aggregate byte
limits, rejected batches, concurrent collision allocation, fallback-folder rollback, quota failure,
draft preservation and reload, keyboard picker, drag feedback, 320px reflow, sanitizer and image consent.
Current synthetic screenshots were inspected at 320/1366px; axe/keyboard checks also passed at 768px.
After integration with main, the complete suites passed again. The restarted loopback app separately
passed drop -> original filename tab -> safe preview -> reload with retained content and no page errors
in a fresh Edge profile. README screenshots were refreshed from the inspected synthetic test contexts.
OS-level file-manager dragging, physical touch pickers, screen readers and non-Edge platforms remain
unverified locally. No schema migration, account/service, paid dependency, or hosted release is needed.

Final local verification after the TypeScript conversion: npm run build, npm run verify (including
strict typecheck and 24 Node tests), npm run e2e (20 Edge tests), and npm audit --audit-level=moderate
(zero findings) all passed on 2026-11-17. The final rerun includes malformed record-shape rejection and a streamed-import regression. The first axe scan found missing
splitter values and invalid tablist ownership; both were corrected and scans then passed at 320, 768
and 1366 CSS pixels with reduced motion. Inspected synthetic screenshots live in docs/assets/.
An overlapping verification attempt encountered the task-owned occupied test port; tests were rerun
serially. A helper subprocess lacked Edge environment variables; normal repo-shell Edge runs succeeded.

Unit-only coverage measurement (Node experimental coverage, src content/json/security/workspace subset)
reported 81.83% lines, 81.01% branches and 84.55% functions before final extra negative tests and the TypeScript conversion. Browser-only
branches are not represented and whole-app coverage is not measured. This is a scoped exception to
inherited 90% targets; follow up with combined browser/Node coverage rather
than treating syntax/axe/E2E as full coverage. Complexity/duplication/SAST/license automation and field
Web Vitals remain unconfigured/unmeasured. No coverage thresholds were lowered.

## 14. Limits and extension rules

Storage is origin/profile-local, unencrypted, finite and subject to browser/user deletion. No cloud
backup, native sync, permanent durability, cross-device behavior or accessibility certification is
claimed. Worst-case parser/workspace latency, battery/memory, physical-mobile and non-Edge platforms
remain unmeasured. Browser tests simulate quota/denial; they do not physically fill a disk or prove
private-mode behavior in every browser. Persistent-storage permission remains optional browser policy.

Extend entities through transactional repository invariants, bump IndexedDB schema for migrations, and
add interrupted/concurrent upgrade tests. Extend editor commands through the active bridge. Keep parser
output untrusted and HTML copy on the same sanitizer path. Update locked DOMPurify with its upstream
Apache-2.0/MPL-2.0 license, regenerate vendor artifacts and rerun negative tests. Add every runtime asset
to the exact server allowlist. Change the content model and rebuild rather than hand-editing generated
content data. Follow README recovery/backup guidance before destructive user-data operations.

Parser contract, 2026-12-21: `parseMD` tries block readers in order (code, math, rule, heading, quote, table,
list), and quotes and lists nest to 12 levels before they are shown flat. Each task box carries its source line
as a `task-N` class; `toggleTask` checks that line again before changing it, so a stale box changes nothing.
`rewriteReferences` in images.ts follows the same fence, code and math rules and must change with the parser.
Nine regression tests failed on the previous parser and pass now. In Edge on one PC, a 199 kB list of 9,999
lines parsed in 44 ms and sanitized in about 260 ms; other devices are unmeasured.

Security/revision mutation checks, 2026-11-17: temporarily removing the URL-scheme guard failed the
unsafe-destination test; removing the save revision guard failed the concurrent-save test. Each original
TypeScript file was restored byte-for-byte and recompiled before final regression verification.

## 15. Standard v2.6.0 applicability review

The user supplied the updated Universal Application Agent Standard during final verification. The
repository AGENTS.md and supplied shared copy are byte-identical at 61,877 bytes after adding the
user-requested sync-main-first operating rule. Project-only .codex/config.toml
sets project_doc_max_bytes to 98,304; global configuration is unchanged. The file fits this budget.
The running conversation explicitly read the complete rulebook; automatic loading after a restart
depends on Codex project trust and was not claimed as observed.

Repository synchronization checked 2026-11-17: after fetching origin, `git pull --no-rebase origin main`
reported Already up to date on feature/markdown-file-drop. `git merge-base --is-ancestor origin/main HEAD`
confirmed that latest main revision a83674aa49da613fef2e8854152d7db8c1204af2 was incorporated. Future
work must update from remote main before edits, preserving local work and published branch history.

Task classification: complex/high risk because migration, concurrent editors and recovery can affect
user text. Recommended model under this standard: GPT-6.1 Sol, Max. No current-agent model-switch tool
is exposed; work continued in the existing capable runtime without invoking another model or agents.

| Control area | Applicability / evidence / remaining risk |
|---|---|
| Modules and contracts | Single browser workspace with explicit typed domain/repository/editor boundaries; no backend API or distributed services required |
| Concurrency/idempotency | Actual IndexedDB browser tests plus revision/generation CAS, atomic migration marker and stale delete/restore refusal |
| Query loading and scaling | Three bounded object-store reads per snapshot; no SQL/N+1 API. 10,000 entities/64 levels; full snapshots have unbenchmarked large-workspace cost |
| Import resource limits | Actual streamed byte count checked before retaining data; cancellation and synthetic dishonest-size overflow test. The new regression failed before the helper was implemented, then passed |
| Critical workflow regressions | Migration, edit/save/reload, multi-window conflict, file operations and backup restore. Auth/payments/inventory are N/A |
| Secret scanning | tools/secrets.ts scans nonignored working files and available reachable Git blobs; path/rule IDs only, 4 MiB per text file/blob. Synthetic positive/negative tests pass. Four token/private-key signature families; no entropy/general-secret completeness claim |
| Error tracking/monitoring | Local-only visible save/conflict/retry feedback; no telemetry or paid monitoring. Hosted alert routing and production ownership are outside this change |
| Durable jobs/retries | No deferred service jobs. Debounce requests a durable transaction and never substitutes for committed state; crash-before-commit loss remains explicit |
| Environments | Fresh Playwright profiles and synthetic origin-local IndexedDB; no remote database credentials, seeds or migrations |
| Spend controls | No new paid services, cloud requests or AI APIs. Existing demo hosting/budget settings are unchanged; review branch automatic Vercel deployment is disabled |
| Hosted release/rollback | Not authorized. Existing demo remains a previous published version; no release/rollback readiness is claimed |
| Runtime patches | Tests use Node 22.13.1/npm 10.9.2, TypeScript 7.0.2 and installed Edge. CI selects current Node 22. The workstation Node patch is old; package audit does not cover it. The [Node security release index](https://nodejs.org/en/blog/vulnerability/) and [November release](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases) were reviewed on 2026-11-17. Update the workstation to a current supported Node patch before non-loopback/production use; global runtimes were not changed |

Platform matrix: browser-only desktop/tablet/phone layouts; Windows Edge at 320/768/1366 CSS px with
keyboard and reduced motion verified. GitHub CI Chromium/Linux is verified only after its actual run.
macOS/Safari, Firefox, physical touch devices, screen readers, high-contrast modes and browser zoom
remain unverified. The loopback server is read-only static HTTP; HTTPS/HTTP2, outbound proxying, SQL,
webhooks, queues and account identity are not implemented and do not justify new infrastructure.

Final new-standard verification on 2026-11-17: npm run verify passed strict compilation/checks,
23 Node tests and the working-tree/reachable-history secret scan (zero findings, zero skipped files).
npm run e2e passed all 20 Edge journeys after streamed import changes. Moderate npm audit reported
zero vulnerabilities. An independently running loopback instance passed an isolated browser smoke
for edit → task toggle → Saved → reload, with exact content retained and no page errors.

Hosted Chromium on the initial review commit 3d5bc82 exposed a new-file transition race: input could
reach the preceding document while creation awaited IndexedDB. A deliberately delayed creation test
reproduced the enabled editor before the fix. The controller now pauses editing and formatting until
the new document is active, reports Creating document, and restores access on failure. Sync refresh
defers during the transition. E2E_PORT supports an isolated test server while the user’s local app runs.
The additional regression asserts both the original and new document bodies by stable ID.

Hosted Linux/Chromium verification for timing-fix commit 08c3ab8 succeeded on both
[PR CI](https://github.com/gopichandchikoti/markdown-preview-pro/actions/runs/44218007571) and
[push CI](https://github.com/gopichandchikoti/markdown-preview-pro/actions/runs/44218002902).
Final acceptance also added atomic folder-subtree duplication with a unit independence check and a
real-browser Explorer journey. The final expanded local suites contain 24 Node and 20 Edge tests.

## 16. Production review enhancements

November 30, 2026. Synced with `origin/main` at `c98b578bbf6901fc54085daff9e953e61e6b9b59`.
The reliability work is on `enhancement/workspace-recovery`. The responsive design has its own
local checkout based on the same revision. Both use synthetic browser storage and loopback serving.

| Capability | Acceptance | Owner | Local evidence | Remaining risk |
|---|---|---|---|---|
| Storage Retry | Preserve original ID, revision and body. Save a genuine fallback edit once as a new note | editor/bridge, workspace/controller and repository | Edge reproduced the overwritten guide on main. Four regressions cover untouched guide and legacy text, edits while Retry opens, empty drafts, failure download and retry | Uncommitted drafts live in browser memory |
| Restore and backup | Four-store commit or rollback, retained original media and export of dirty drafts | workspace/backup, repository, db and images | Edge reproduced the prior destructive merge and false success. The candidate preserves collision bytes, rolls back on a live transaction abort, rejects stale confirmation and restores a dirty draft with an image in a fresh context | Stored detached attachments count toward capacity. Each portable backup is bounded at 32 MiB |
| Attachment insertion | Stable document and selection through conversion. Atomic image/reference commit and capacity admission | editor/image-insert, repository and images | Edge reproduced a wrong-tab paste on main. The candidate cancels it without changing either note or the image store. Two real IndexedDB connections admit one attachment at 299 stored images | Automatic reclamation depends on establishing open-window and recoverable-draft ownership |
| Preview and HTML | Per-image remote consent, inert standalone export and a stable filename | editor/commands, palette and enhance | Edge observed a request when opening the baseline HTML. The candidate made zero requests before consent and one after the preview action. A delayed export retained the original filename and image across a tab switch. Literal code and footnote regressions passed | Clipboard uses image descriptions. A diagram may export as source when its rendered image is unavailable |
| Static delivery | Serve built bytes and applicable headers, include licenses, and refuse to stop unrelated listeners | vercel.json and tools | Asset tests compare served files with the public artifact and exercise an occupied Node listener. Browser tests exercise the shared header policy on loopback | Hosting configuration and rollback access require owner verification |

The ordinary save path now reads one document and its generation record. Unchanged sync checks fetch
only the generation. Input changes update save status without replacing unrelated explorer or tab
nodes. The guide defers KaTeX and Mermaid until the examples enter the preview. Browser tests
observed no library requests on the cold first fold and successful rendering after scrolling.
Diagram and local-image caches retain up to 32 entries each, with separate aggregate string budgets.
Print requests rich rendering with a three-second bound and keeps the source fallback.

The synthetic Edge probe on Windows with an AMD Ryzen 7 7840HS used a flat tree with 7,992-character
documents. Timings below are single lab samples. Fetch counts denote records returned by full
`documents.getAll()` calls. At 2,000 documents the baseline's background poll overlapped the explicit
probe, so its fetch count and elapsed time are not directly comparable.

| Documents | Five idle checks before → after | Twelve input events before → after | Save before → after |
|---|---|---|---|
| 20 | 100 → 0 records | 72.8 → 41.7 ms | 5.1 → 2.9 ms |
| 402 | 2,010 → 0 records | 200.1 → 46.4 ms | 109.8 → 9.2 ms |
| 2,000 | 4,000 → 0 observed records | 872.4 → 45.1 ms | 636.9 → 9.0 ms |

The 2,000-document probe also timed synchronous switch and filter handlers at 124.4 ms and 21.5 ms on
the candidate. Tree rendering and filter indexing remain follow-up work for larger profiles.
No field Web Vitals or physical-device performance were measured.

References checked November 30 for transaction lifetime, raster decoding, SVG image processing,
hosting configuration and the tested Node patch. [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction)
[ImageBitmap](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap)
[SVG image processing](https://www.w3.org/TR/svg-integration/#referencing_modes)
[Vercel headers](https://vercel.com/docs/project-configuration/vercel-json#headers)
[Node 22.23.5](https://nodejs.org/en/blog/release/v22.23.5)

Verification ran on Windows, TypeScript 7.0.2, Node 22.23.5 and npm 10.9.2. A fresh local clone of
the baseline with the candidate patch passed `npm ci` and `npm run verify` with 113 Node tests,
strict compilation, resolved content keys, and zero scanner findings or skipped paths. Moderate
`npm audit` reported zero vulnerabilities. Two builds in the same clean-dependency checkout
matched SHA-256 for all 65 built public files. The served-asset gate covered the shell's origin
scripts, optional renderers, font delivery and vendor licenses.
The complete Edge 158.0.4370.45 suite passed 41 tests. Chrome for Testing 159.0.8154.6 passed 14
focused storage, privacy, image and performance regressions. An isolated combination with the
compact layout passed 14 more Edge checks. The combination kept both sets of content keys and
used the compact layout's shared layout handler with the reliability checkout's recovery flow.
Firefox, WebKit, physical-device and screen-reader verification remain open.

The same-origin v4 fixture retained IDs, revisions, CRLF text, open tabs, theme, split width and image
bytes on upgrade. Reopening with the previous build retained the candidate edit and exported its
image. A long document with code, tables, KaTeX and Mermaid produced eight headless Edge print pages.
The rollback probe used synthetic storage and locally served artifacts. Production rollback access
and deployed response headers remain unverified.

V8's Node-side workspace subset reported 67.25% lines, 82.93% branches and 81.03% functions across
the loaded modules. The measurement excludes browser execution and changed-code isolation.
Browser workflow checks cover paths that this subset omits. Coverage remains below the inherited
targets for measured scope.
