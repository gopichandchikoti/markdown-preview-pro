function mdEscape(s:string) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

const MD_EMOJI:Record<string,string> = { smile:'😄', grin:'😁', joy:'😂', wink:'😉', heart:'❤️', thumbsup:'👍', thumbsdown:'👎', tada:'🎉',
  rocket:'🚀', fire:'🔥', star:'⭐', sparkles:'✨', eyes:'👀', thinking:'🤔', warning:'⚠️', white_check_mark:'✅', x:'❌', bulb:'💡',
  memo:'📝', book:'📖', bug:'🐛', wrench:'🔧', lock:'🔒', zap:'⚡', clap:'👏', pray:'🙏', wave:'👋', coffee:'☕', check:'✔️', pushpin:'📌' };
const MD_KEYWORDS:Record<string,string> = {
  js: 'async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield',
  py: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield',
  sh: 'case do done elif else esac export fi for function if in local return then until while',
  sql: 'ALL AND AS ASC BY CREATE DELETE DESC DISTINCT DROP FROM GROUP HAVING INSERT INTO JOIN LEFT LIMIT NOT NULL ON OR ORDER OUTER RIGHT SELECT SET TABLE UPDATE VALUES WHERE',
  css: 'important', json: 'true false null', go: 'break case chan const continue default defer else fallthrough for func go if import interface map package range return select struct switch type var',
  rust: 'as break const continue crate else enum fn for if impl in let loop match mod mut pub ref return self Self static struct trait true false type use where while',
  java: 'abstract boolean break case catch class const continue default do else enum extends final finally for if implements import instanceof int interface long new null package private protected public return static super switch this throw throws true false try void while' };
const MD_ALIAS:Record<string,string> = { javascript:'js', jsx:'js', ts:'js', typescript:'js', tsx:'js', node:'js', python:'py', bash:'sh', shell:'sh', zsh:'sh',
  yaml:'sh', yml:'sh', golang:'go', rs:'rust', c:'java', cpp:'java', 'c++':'java', cs:'java', csharp:'java', kotlin:'java', php:'java', html:'html', xml:'html' };
function mdHighlight(code:string, lang:string):string {
  const name = lang.toLowerCase();
  const key = Object.hasOwn(MD_ALIAS, name) ? MD_ALIAS[name] : name;
  if (!Object.hasOwn(MD_KEYWORDS, key) && key !== 'html') return mdEscape(code);
  const comment = key === 'py' || key === 'sh' ? '#[^\\n]*' : key === 'sql' ? '--[^\\n]*' : key === 'html' ? '<!--[\\s\\S]*?-->' :
    '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/';
  const words = (MD_KEYWORDS[key] || '').split(' ').filter(Boolean);
  const sql = key === 'sql';
  const pattern = new RegExp('(' + comment + ')|("(?:[^"\\\\\\n]|\\\\.)*"|\'(?:[^\'\\\\\\n]|\\\\.)*\'|`(?:[^`\\\\]|\\\\.)*`)|(\\b\\d[\\d_.]*\\b)|(\\b[A-Za-z_][A-Za-z0-9_]*\\b)', 'g');
  let out = '', last = 0, m:RegExpExecArray|null;
  while ((m = pattern.exec(code))) {
    out += mdEscape(code.slice(last, m.index)); last = m.index + m[0].length;
    const text = mdEscape(m[0]);
    if (m[1]) out += '<span class="tok-c">' + text + '</span>';
    else if (m[2]) out += '<span class="tok-s">' + text + '</span>';
    else if (m[3]) out += '<span class="tok-n">' + text + '</span>';
    else if (words.includes(sql ? m[4].toUpperCase() : m[4])) out += '<span class="tok-k">' + text + '</span>';
    else out += text;
  }
  return out + mdEscape(code.slice(last));
}

interface MdRow { text:string; line:number }
interface MdNotes { defs:Map<string,string>; order:string[] }
interface MdBlock { html:string; next:number }
type MdReader = (rows:readonly MdRow[], at:number, notes:MdNotes, depth:number) => MdBlock|null;
/** Quotes and lists deeper than this are shown flat, so hostile nesting cannot exhaust the stack. */
const MD_MAX_DEPTH = 12;
const MD_RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const MD_TASK = /^\[([ xX])\][ \t]+(.*)$/;

// Code, math and escapes win from left to right, so none of them is read inside another.
const MD_LITERAL = new RegExp('\\\\(&(?:amp|lt|gt);|[!-/:-@[-`{-~])' +
  '|(?<!`)(`+)(?!`)(.+?)(?<!`)\\2(?!`)' +
  '|(?<!\\$)\\$(?!\\s|\\$)([^$\\n`]*?[^\\s\\\\$`])\\$(?!\\d)', 'g');
const MD_DESTINATION = '\\(([^()\\n]*(?:\\([^()\\n]*\\)[^()\\n]*)*)\\)';
const MD_IMAGE = new RegExp('!\\[([^\\]]*)\\]' + MD_DESTINATION, 'g');
const MD_LINK = new RegExp('(?<!!)\\[((?:[^\\[\\]]|\\[[^\\[\\]]*\\])+)\\]' + MD_DESTINATION, 'g');
const MD_ADDRESS = /&lt;((?:https?:\/\/|mailto:)(?:(?!&[lg]t;)[^\s\u0000])+)&gt;|(?<![\w"=])https?:\/\/(?:(?!&[lg]t;)[^\s<\u0000])+/g;

/** A sentence's punctuation and an unmatched closing bracket are not part of a bare address. */
function mdTrimAddress(address:string):string {
  let extra = address.split(')').length - address.split('(').length;
  let end = address.length;
  while (end > 0) {
    const last = address[end - 1];
    if (last === ')' && extra > 0) extra--;
    else if (!'.,:!?\'"*_~'.includes(last)) break;
    end--;
  }
  return address.slice(0, end);
}

function mdInline(source:string, notes:MdNotes):string {
  const literals:string[] = [];
  const protect = (html:string) => '\u0000' + (literals.push(html) - 1) + '\u0000';
  const restore = (text:string):string => text.replace(/\u0000(\d+)\u0000/g, (_all, n) => restore(literals[Number(n)] || ''));
  const open = (href:string) => protect('<a href="' + href + '" target="_blank" rel="noopener">');
  /** The address without <>, title or quotes that could end the attribute; null when it holds markup. */
  const destination = (raw:string):string|null => {
    const address = restore(raw).trim().replace(/\s+(?:"[^"]*"|'[^']*')$/, '').replace(/^&lt;(.*)&gt;$/, '$1');
    return address && !address.includes('<') ? address.replace(/"/g, '%22') : null;
  };
  let line = source.replace(MD_LITERAL, (_all, escaped, _ticks, code, tex) => {
    if (escaped) return protect(escaped);
    if (tex) return protect('<span class="math-inline">' + tex + '</span>');
    return protect('<code>' + (/^ .*[^ ].* $/.test(code) ? code.slice(1, -1) : code) + '</code>');
  });
  line = line.replace(/\[\^([\w-]+)\]/g, (all, id) => {
    if (!notes.defs.has(id)) return all;
    if (!notes.order.includes(id)) notes.order.push(id);
    const n = notes.order.indexOf(id) + 1;
    return protect('<sup class="fn-sup"><a class="fn-ref fn-ref-' + n + '" href="#">' + n + '</a></sup>');
  });
  line = line.replace(MD_IMAGE, (all, alt, raw) => {
    const src = destination(raw);
    return src ? protect('<img src="' + src + '" alt="' + restore(alt).replace(/<[^>]*>/g, '').replace(/"/g, '&quot;') + '">') : all;
  });
  line = line.replace(MD_LINK, (all, text, raw) => {
    const href = destination(raw);
    return href ? open(href) + text.replace(MD_ADDRESS, (address:string) => protect(address)) + protect('</a>') : all;
  });
  line = line.replace(MD_ADDRESS, (all, bracketed) => {
    if (bracketed) return open(bracketed.replace(/"/g, '%22')) + protect(bracketed.replace(/^mailto:/, '') + '</a>');
    const address = mdTrimAddress(all);
    return open(address.replace(/"/g, '%22')) + protect(address + '</a>') + all.slice(address.length);
  });
  line = line.replace(/:([a-z0-9_]+):/g, (all, name) => Object.hasOwn(MD_EMOJI, name) ? MD_EMOJI[name] : all);
  return restore(mdEmphasis(line));
}

function mdEmphasis(line:string):string {
  return line.replace(/\*\*\*(?=\S)(.+?)(?<=\S)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/(?<![\p{L}\p{N}_])___(?=[^\s_])(.+?)(?<=\S)___(?![\p{L}\p{N}_])/gu, '<strong><em>$1</em></strong>')
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<![\p{L}\p{N}_])__(?=[^\s_])(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, '<strong>$1</strong>')
    .replace(/(?<!\*)\*(?![\s*])(.+?)(?<![\s*])\*(?!\*)/g, '<em>$1</em>')
    .replace(/(?<![\p{L}\p{N}_])_(?![\s_])(.+?)(?<![\s_])_(?![\p{L}\p{N}_])/gu, '<em>$1</em>')
    .replace(/~~(?=\S)(.+?)~~/g, '<del>$1</del>');
}

function mdIndent(text:string):number {
  let width = 0;
  for (const char of text) { if (char === ' ') width++; else if (char === '\t') width += 4; else break; }
  return width;
}
function mdOutdent(text:string, width:number):string {
  let at = 0;
  for (let left = width; left > 0 && (text[at] === ' ' || text[at] === '\t'); at++) left -= text[at] === '\t' ? 4 : 1;
  return text.slice(at);
}
function mdFence(text:string) {
  const m = /^[ \t]*(`{3,}|~{3,})[ \t]*([\w+#.-]*)(.*)$/.exec(text);
  return !m || (m[1][0] === '`' && m[3].includes('`')) ? null : { mark:m[1], lang:m[2] };
}
function mdFenceEnds(text:string, mark:string):boolean {
  const row = text.trim();
  return row.length >= mark.length && row === mark[0].repeat(row.length);
}
function mdItem(text:string) {
  if (MD_RULE.test(text)) return null;
  const m = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/.exec(text);
  if (!m) return null;
  const indent = mdIndent(m[1]);
  const gap = mdIndent(m[3]);
  return { indent, content:indent + m[2].length + (gap > 4 ? 1 : gap), text:m[4],
    number:/\d/.test(m[2]) ? parseInt(m[2], 10) : null };
}

const mdCode:MdReader = (rows, at) => {
  const fence = mdFence(rows[at].text);
  if (!fence) return null;
  let end = at + 1;
  while (end < rows.length && !mdFenceEnds(rows[end].text, fence.mark)) end++;
  const indent = mdIndent(rows[at].text);
  const code = rows.slice(at + 1, end).map(row => mdOutdent(row.text, indent)).join('\n');
  const next = end + 1;
  if (fence.lang.toLowerCase() === 'mermaid') return { html:'<div class="mermaid-block">' + mdEscape(code) + '</div>', next };
  const label = fence.lang ? '<span class="lang-label">' + mdEscape(fence.lang) + '</span>' : '';
  return { html:'<pre>' + label + '<button class="copy-btn">' + mdEscape(Content.t('editor.copy')) +
    '</button><code>' + mdHighlight(code, fence.lang) + '</code></pre>', next };
};
/** A $$ line starts a block that ends at the next $$ line (or one-line $$ x $$). */
const mdMath:MdReader = (rows, at) => {
  const oneLine = /^\$\$(.+)\$\$\s*$/.exec(rows[at].text);
  if (oneLine) return { html:'<div class="math-block">' + mdEscape(oneLine[1].trim()) + '</div>', next:at + 1 };
  if (!/^\$\$\s*$/.test(rows[at].text)) return null;
  const end = rows.findIndex((row, n) => n > at && /^\$\$\s*$/.test(row.text));
  return end < 0 ? null : { html:'<div class="math-block">' +
    mdEscape(rows.slice(at + 1, end).map(row => row.text).join('\n')) + '</div>', next:end + 1 };
};
const mdHeading:MdReader = (rows, at, notes) => {
  const m = /^ {0,3}(#{1,6})\s+(.+)/.exec(rows[at].text);
  return m && { html:'<h' + m[1].length + '>' + mdInline(mdEscape(m[2]), notes) + '</h' + m[1].length + '>', next:at + 1 };
};
const mdQuote:MdReader = (rows, at, notes, depth) => {
  if (depth >= MD_MAX_DEPTH) return null;
  let next = at;
  while (next < rows.length && /^ {0,3}>/.test(rows[next].text)) next++;
  if (next === at) return null;
  const body = rows.slice(at, next).map(row => ({ ...row, text:row.text.replace(/^ {0,3}> ?/, '') }));
  const alert = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(body[0].text);
  if (!alert) return { html:'<blockquote>' + mdBlocks(body, notes, depth + 1) + '</blockquote>', next };
  const type = alert[1].toLowerCase();
  body[0].text = alert[2];
  return { html:'<div class="md-alert md-alert-' + type + '"><div class="md-alert-title">' +
    mdEscape(Content.t('alert.' + type + '.icon')) + ' ' + mdEscape(Content.t('alert.' + type + '.label')) +
    '</div>' + mdBlocks(body, notes, depth + 1) + '</div>', next };
};
const mdTable:MdReader = (rows, at, notes) => {
  if (!rows[at].text.includes('|') || !/^\s*\|?\s*[-:]+[-|:\s]+\s*$/.test(rows[at + 1]?.text ?? '')) return null;
  const cells = (row:string) => row.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/)
    .map(cell => cell.trim().replace(/\\\|/g, '|'));
  const aligns = cells(rows[at + 1].text).map(c => !c.endsWith(':') ? '' :
    ' class="align-' + (c.startsWith(':') ? 'center' : 'right') + '"');
  const render = (tag:string, row:string) => '<tr>' + cells(row).map((cell, n) =>
    '<' + tag + (aligns[n] || '') + '>' + mdInline(mdEscape(cell), notes) + '</' + tag + '>').join('') + '</tr>';
  let html = '<table><thead>' + render('th', rows[at].text) + '</thead><tbody>';
  let next = at + 2;
  for (; next < rows.length && rows[next].text.includes('|'); next++) html += render('td', rows[next].text);
  return { html:html + '</tbody></table>', next };
};
/** Items indented by two or more columns belong to the item above, whatever its marker width. */
const mdList:MdReader = (rows, at, notes, depth) => {
  const first = mdItem(rows[at].text);
  if (!first) return null;
  const inside = depth < MD_MAX_DEPTH ? first.indent + 2 : Infinity;
  let html = ''; let next = at;
  for (let row = at; row < rows.length;) {
    const item = mdItem(rows[row].text);
    if (!item || item.indent >= inside || (item.number === null) !== (first.number === null)) break;
    const start = row + 1;
    next = start;
    for (let n = start; n < rows.length; n++) {
      if (!rows[n].text.trim()) continue;
      if (mdIndent(rows[n].text) < inside) break;
      next = n + 1;
    }
    const body = rows.slice(start, next).map(r => ({ ...r, text:mdOutdent(r.text, item.content) }));
    html += mdListItem({ text:item.text, line:rows[row].line }, body, notes, depth);
    row = next;
    while (row < rows.length && !rows[row].text.trim()) row++;
  }
  const task = MD_TASK.test(first.text) ? ' class="task-list"' : '';
  const open = first.number === null ? '<ul' + task : '<ol' + task + (first.number === 1 ? '' : ' start="' + first.number + '"');
  return { html:open + '>' + html + (first.number === null ? '</ul>' : '</ol>'), next };
};
function mdListItem(first:MdRow, body:readonly MdRow[], notes:MdNotes, depth:number):string {
  const task = MD_TASK.exec(first.text);
  // The class carries the source line, so ticking the box can only change the line it was drawn from.
  if (task) return '<li class="task-item"><input type="checkbox" class="task-' + first.line + '"' + (task[1] === ' ' ? '' : ' checked') +
    '> <span>' + mdInline(mdEscape(task[2]), notes) + '</span>' + mdBlocks(body, notes, depth + 1) + '</li>';
  const block = depth < MD_MAX_DEPTH && (mdFence(first.text) || mdItem(first.text) || /^(?:#{1,6}\s|>|\$\$)/.test(first.text));
  return '<li>' + (block ? mdBlocks([first, ...body], notes, depth + 1) :
    mdInline(mdEscape(first.text), notes) + mdBlocks(body, notes, depth + 1)) + '</li>';
}
const mdRule:MdReader = (rows, at) => MD_RULE.test(rows[at].text) ? { html:'<hr>', next:at + 1 } : null;
const mdParagraph = (rows:readonly MdRow[], at:number, notes:MdNotes):MdBlock =>
  ({ html:rows[at].text.trim() ? '<p>' + mdInline(mdEscape(rows[at].text), notes) + '</p>' : '', next:at + 1 });
const MD_READERS:readonly MdReader[] = [mdCode, mdMath, mdRule, mdHeading, mdQuote, mdTable, mdList];
function mdBlocks(rows:readonly MdRow[], notes:MdNotes, depth:number):string {
  let html = '';
  for (let at = 0; at < rows.length;) {
    let block:MdBlock|null = null;
    for (const read of MD_READERS) if ((block = read(rows, at, notes, depth))) break;
    block ??= mdParagraph(rows, at, notes);
    html += block.html; at = block.next;
  }
  return html;
}

function parseMD(src:string):string {
  /* Footnote definitions are collected first so references can be numbered in order of use. */
  const notes:MdNotes = { defs:new Map(), order:[] };
  let mark = '';
  const rows = src.replace(/\r\n/g, '\n').replace(/\u0000/g, '').split('\n').map((text, line) => ({ text, line })).filter(row => {
    if (mark) { if (mdFenceEnds(row.text, mark)) mark = ''; return true; }
    mark = mdFence(row.text.replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/, ''))?.mark ?? '';
    const m = mark ? null : row.text.match(/^\[\^([\w-]+)\]:\s+(.*)/);
    if (m) notes.defs.set(m[1], m[2]);
    return !m;
  });
  let html = mdBlocks(rows, notes, 0);
  // A note may refer to another one, which joins the end of the list while it is written.
  let list = '';
  for (let k = 0; k < notes.order.length; k++) {
    list += '<li class="fn-def fn-def-' + (k + 1) + '"><span>' + mdInline(mdEscape(notes.defs.get(notes.order[k]) || ''), notes) +
      '</span> <a class="fn-back fn-back-' + (k + 1) + '" href="#">↩</a></li>';
  }
  if (list) html += '<hr class="fn-rule"><ol class="footnotes">' + list + '</ol>';
  return html;
}
