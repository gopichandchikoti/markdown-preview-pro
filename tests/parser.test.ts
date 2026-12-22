export {};
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { join } = require('node:path');

function load() {
  const context:Record<string, unknown> = { Content: { t: (key:string) => key } };
  vm.createContext(context);
  vm.runInContext(readFileSync(join(__dirname, '../src/parser.js'), 'utf8') + '\nthis.parseMD = parseMD;', context);
  return context.parseMD as (source:string) => string;
}

test('fenced code highlights keywords, strings, numbers and comments and escapes markup', () => {
  const html = load()('```js\n// note\nconst a = "x" < 42;\n```');
  assert.match(html, /<span class="tok-c">\/\/ note<\/span>/);
  assert.match(html, /<span class="tok-k">const<\/span>/);
  assert.match(html, /<span class="tok-s">"x"<\/span>/);
  assert.match(html, /<span class="tok-n">42<\/span>/);
  assert.match(html, /&lt;/);
  assert.doesNotMatch(html, /<script/i);
});

test('unknown fence languages stay plain and escaped', () => {
  assert.match(load()('```text\n<b>x</b>\n```'), /&lt;b&gt;x&lt;\/b&gt;/);
});

test('emoji shortcodes convert outside code spans only', () => {
  const html = load()('Go :rocket: and `:rocket:` now :unknown:');
  assert.match(html, /Go 🚀 and <code>:rocket:<\/code> now :unknown:/);
});

test('footnotes are numbered in order of use with a back link and no stray definition line', () => {
  const html = load()('A[^b] then B[^a]\n\n[^a]: Alpha\n[^b]: Beta');
  assert.match(html, /fn-ref-1" href="#">1<\/a>[\s\S]*fn-ref-2" href="#">2<\/a>/);
  assert.match(html, /fn-def-1"><span>Beta<\/span>/);
  assert.match(html, /fn-def-2"><span>Alpha<\/span>/);
  assert.doesNotMatch(html, /\[\^a\]:/);
});

test('code preserves literal Markdown next to real formatting and footnotes', () => {
  const html = load()('```text\n[^literal]: Keep exactly\n```\n\n`**literal**` and **bold**[^real]\n\n[^real]: Footnote');
  assert.match(html, /<code>\[\^literal\]: Keep exactly<\/code>/);
  assert.match(html, /<code>\*\*literal\*\*<\/code> and <strong>bold<\/strong>/);
  assert.match(html, /fn-def-1"><span>Footnote<\/span>/);
});

test('inline and display math become placeholders; money and escaped dollars stay text', () => {
  const parse = load();
  assert.match(parse('Energy $E = mc^2$ here'), /<span class="math-inline">E = mc\^2<\/span>/);
  assert.match(parse('It costs $5 and $10 today'), /costs \$5 and \$10/);
  assert.doesNotMatch(parse('It costs $5 and $10 today'), /math-inline/);
  assert.doesNotMatch(parse('Escaped \\$x\\$ stays'), /math-inline/);
  assert.match(parse('$$\n\\int_0^1 x^2\\,dx\n$$'), /<div class="math-block">\\int_0\^1 x\^2\\,dx<\/div>/);
  assert.match(parse('$$a<b$$'), /<div class="math-block">a&lt;b<\/div>/);
  assert.match(parse('`$a$` code'), /<code>\$a\$<\/code>/);
});

test('mermaid fences become diagram blocks with escaped source and no code chrome', () => {
  const html = load()('```mermaid\ngraph TD\n  A-->B\n```');
  assert.match(html, /<div class="mermaid-block">graph TD\n  A--&gt;B<\/div>/);
  assert.doesNotMatch(html, /copy-btn/);
});

test('local images keep their reference form for the sanitizer', () => {
  assert.match(load()('![shot](#img-0123abcd-4567)'), /<img src="#img-0123abcd-4567" alt="shot">/);
});

test('underscores inside words and addresses are text, not emphasis', () => {
  const parse = load();
  assert.match(parse('Call my_long_function_name and _really_ mean it'), /Call my_long_function_name and <em>really<\/em> mean it/);
  assert.match(parse('[docs](https://example.com/a_b_c)'), /href="https:\/\/example\.com\/a_b_c"/);
  assert.match(parse('![shot](https://example.com/my_big_image.png)'), /src="https:\/\/example\.com\/my_big_image\.png"/);
  assert.match(parse('See https://example.com/a_b_c?q=*x* now'), /href="https:\/\/example\.com\/a_b_c\?q=\*x"/);
  assert.match(parse('[a](https://x.com) and snake_case'), /<\/a> and snake_case/);
});

test('addresses in brackets, parentheses, sentences and link text stay complete', () => {
  const parse = load();
  const links = (source:string) => [...parse(source).matchAll(/<a href="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(links('<https://example.com/x?a=1&b=2>'), ['https://example.com/x?a=1&amp;b=2']);
  assert.deepEqual(links('See (https://example.com/x).'), ['https://example.com/x']);
  assert.deepEqual(links('https://en.wikipedia.org/wiki/Go_(game), then'), ['https://en.wikipedia.org/wiki/Go_(game)']);
  assert.deepEqual(links('[wiki](https://en.wikipedia.org/wiki/Go_(game) "The game")'), ['https://en.wikipedia.org/wiki/Go_(game)']);
  assert.deepEqual(links('[https://x.com](https://x.com)'), ['https://x.com']);
  assert.deepEqual(links('[![badge](https://ci.example/b.svg)](https://ci.example)'), ['https://ci.example']);
  assert.match(parse('[**bold** link](https://x.com)'), /<a [^>]+><strong>bold<\/strong> link<\/a>/);
});

test('backslash escapes show the character and spaced asterisks are not emphasis', () => {
  const parse = load();
  assert.equal(parse('\\*plain\\* \\_x\\_ \\# \\[a\\](b) \\<b\\>'), '<p>*plain* _x_ # [a](b) &lt;b&gt;</p>');
  assert.equal(parse('5 * 3 * 2'), '<p>5 * 3 * 2</p>');
  assert.match(parse('`` a`b ``'), /<code>a`b<\/code>/);
  assert.match(parse('Set $5 or `$HOME` here'), /Set \$5 or <code>\$HOME<\/code> here/);
  assert.match(parse('ends :constructor: here'), /ends :constructor: here/);
});

test('nested lists keep their levels and numbering continues around them', () => {
  const parse = load();
  assert.equal(parse('- a\n  - b\n    - c\n- d'), '<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li><li>d</li></ul>');
  assert.equal(parse('1. one\n   - x\n2. two\n\n3. three'), '<ol><li>one<ul><li>x</li></ul></li><li>two</li><li>three</li></ol>');
  assert.match(parse('1. Install\n\n   ```sh\n   npm ci\n   ```\n\n2. Run'), /^<ol><li>Install<pre>[\s\S]*<code>npm ci<\/code><\/pre><\/li><li>Run<\/li><\/ol>$/);
  assert.match(parse('1. one\n\n```sh\nx\n```\n\n2. two'), /<ol start="2"><li>two<\/li><\/ol>$/);
  assert.equal(parse('-\ta\n\t- b'), '<ul><li>a<ul><li>b</li></ul></li></ul>');
  assert.equal(parse('- a\n\n* * *\n\nend'), '<ul><li>a</li></ul><hr><p>end</p>');
});

test('fences may use tildes or more backticks to show a fence, and inline triple backticks are not a fence', () => {
  const parse = load();
  assert.match(parse('````md\n```js\nx\n```\n````\nafter'), /<code>```js\nx\n```<\/code><\/pre><p>after<\/p>$/);
  assert.match(parse('~~~\n- [ ] sample\n~~~'), /<code>- \[ \] sample<\/code>/);
  assert.equal(parse('```code``` then text'), '<p><code>code</code> then text</p>');
});

test('table cells keep escaped pipes and column alignment; quotes hold lists', () => {
  const parse = load();
  const table = parse('| a \\| b | n |\n|:-:|--:|\n| x | 1 |');
  assert.match(table, /<th class="align-center">a \| b<\/th><th class="align-right">n<\/th>/);
  assert.equal(parse('> Steps:\n> - one\n>\n> done'), '<blockquote><p>Steps:</p><ul><li>one</li></ul><p>done</p></blockquote>');
});

test('hostile nesting and long unmatched markers finish quickly without overflowing', () => {
  const parse = load();
  const started = Date.now();
  for (const mark of ['>', '> ', '- ', '*', '_', '`', '[', '![', '](', '**a ', '__a ', '~~', ' ', '(', '$a', '\\', '<https://', 'https://a)'])
    parse(mark.repeat(Math.floor(9900 / mark.length)));
  parse(Array.from({ length: 4000 }, (_, n) => ' '.repeat(n % 60) + '- x').join('\n'));
  assert.ok(Date.now() - started < 4000, 'took ' + (Date.now() - started) + ' ms');
});
