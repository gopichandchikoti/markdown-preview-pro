function insertFormat(before:string, after:string) {
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const selected = editor.value.substring(start, end);
  const text = selected || Content.t('editor.text');
  editor.setRangeText(before + text + after, start, end, 'select');
  editor.focus();
  if (!selected) {
    editor.selectionStart = start + before.length;
    editor.selectionEnd = start + before.length + text.length;
  }
  debouncedRender(); saveContent();
}

function insertPrefix(prefix:string) {
  const start = editor.selectionStart;
  const val = editor.value;
  const lineStart = val.lastIndexOf('\n', start - 1) + 1;
  editor.setRangeText(prefix, lineStart, lineStart, 'end');
  editor.focus();
  debouncedRender(); saveContent();
}

function insertCodeBlock() {
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const selected = editor.value.substring(start, end) || Content.t('editor.code');
  editor.setRangeText('\n```\n' + selected + '\n```\n', start, end, 'end');
  editor.focus();
  debouncedRender(); saveContent();
}

function insertTable() {
  const tpl = Content.t('editor.table');
  const pos = editor.selectionStart;
  editor.setRangeText(tpl, pos, pos, 'end');
  editor.focus();
  debouncedRender(); saveContent();
}

function insertLink() {
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const selected = editor.value.substring(start, end) || Content.t('editor.link');
  editor.setRangeText('[' + selected + '](url)', start, end, 'end');
  editor.focus();
  debouncedRender(); saveContent();
}

function insertHR() {
  const pos = editor.selectionStart;
  editor.setRangeText('\n---\n', pos, pos, 'end');
  editor.focus();
  debouncedRender(); saveContent();
}

function toggleSearch() {
  const overlay = UI.html('searchOverlay');
  overlay.classList.toggle('active');
  if (overlay.classList.contains('active')) {
    UI.input('searchInput').focus();
  } else {
    UI.input('searchInput').value = '';
    UI.html('searchCount').textContent = '';
    editor.focus();
  }
}

function findInEditor() {
  const query = UI.input('searchInput').value;
  if (!query) { UI.html('searchCount').textContent = ''; return; }
  const text = editor.value;
  const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  const matches = text.match(regex);
  UI.html('searchCount').textContent = matches ? Content.t('editor.found', { count: matches.length }) : Content.t('editor.noMatches');
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx >= 0) {
    editor.focus();
    editor.setSelectionRange(idx, idx + query.length);
  }
}

// ══════════════════════════════════════════════
// Copy code
// ══════════════════════════════════════════════
function copyCode(btn:HTMLButtonElement) {
  const code = btn.parentElement?.querySelector('code')?.textContent;
  if (code === undefined || code === null) return;
  navigator.clipboard.writeText(code).then(() => {
    btn.textContent = Content.t('editor.copied');
    setTimeout(() => btn.textContent = Content.t('editor.copy'), 1500);
  }).catch(() => showToast(Content.t('editor.clipboardError')));
}

// ══════════════════════════════════════════════
// Task toggle
// ══════════════════════════════════════════════
function toggleTask(checkbox:HTMLInputElement) {
  if (editor.disabled) { checkbox.checked = !checkbox.checked; return; }
  // The parser puts the source line in the box's class; the line is checked again before it is changed.
  const lines = editor.value.split('\n');
  const number = Number(/(?:^|\s)task-(\d+)/.exec(checkbox.className)?.[1] ?? NaN);
  const task = lines[number]?.match(/^(.*?(?:[-*+]|\d[.)])[ \t]+\[)([ xX])\]/);
  if (!task || (task[2] !== ' ') === checkbox.checked) { checkbox.checked = !checkbox.checked; return; }
  const at = lines.slice(0, number).reduce((sum, line) => sum + line.length + 1, 0) + task[1].length;
  editor.setRangeText(checkbox.checked ? 'x' : ' ', at, at + 1, 'preserve');
  debouncedRender(); saveContent();
}

// ══════════════════════════════════════════════
// Export / Copy / Clear
// ══════════════════════════════════════════════
function exportMarkdown() {
  const w = globalThis.Workspace;
  const content = w ? globalThis.EditorBridge.session(w)?.content ?? editor.value : editor.value;
  const blob = new Blob([content], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = globalThis.Workspace?.active()?.name || Content.t('workspace.defaultFile');
  a.click();
  URL.revokeObjectURL(a.href);
  showToast(a.download);
}

function replaceExportImage(image:HTMLImageElement, key:string) {
  const placeholder = document.createElement('span');
  placeholder.textContent = image.alt || Content.t('image.alt');
  placeholder.title = Content.t(key);
  image.replaceWith(placeholder);
}
function exportFragment(source:string) {
  const fragment = MarkdownSecurity.sanitize(parseMD(source));
  fragment.querySelectorAll<HTMLImageElement>('img[data-remote-src]')
    .forEach(image => replaceExportImage(image, 'export.remoteOmitted'));
  // Without the preview's styles the language label would read as part of the code.
  fragment.querySelectorAll('button, .lang-label').forEach(element => element.remove());
  fragment.querySelectorAll('input[type=checkbox]').forEach(box => box.setAttribute('disabled', ''));
  const headings = headingAnchors(fragment);
  fragment.querySelectorAll<HTMLAnchorElement>('a[href]').forEach(link => {
    const anchor = linkedAnchor(link);
    if (!anchor) return;
    const heading = headings.get(anchor);
    if (heading) heading.id = anchor;
    link.setAttribute('href', '#' + encodeURIComponent(anchor));
    link.removeAttribute('target'); link.removeAttribute('rel');
  });
  return fragment;
}
function copyHTML() {
  if (!MarkdownSecurity.validDocument(editor.value)) { showToast(Content.t('editor.limit')); return; }
  const holder = document.createElement('div');
  const fragment = exportFragment(editor.value);
  fragment.querySelectorAll<HTMLImageElement>('img[data-local-image]')
    .forEach(image => replaceExportImage(image, 'export.clipboardImageOmitted'));
  holder.append(fragment);
  navigator.clipboard.writeText(holder.innerHTML).then(() => showToast(Content.t('editor.htmlCopied')))
    .catch(() => showToast(Content.t('editor.clipboardError')));
}

function clearEditor() {
  if (editor.value && !confirm(Content.t('editor.clearConfirm'))) return;
  editor.value = '';
  render(); saveContent();
}

function showToast(msg:string) {
  const t = UI.html('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2000);
}
