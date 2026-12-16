export {};
const { mkdirSync, copyFileSync } = require('node:fs');
import { join } from 'node:path';
const root = join(__dirname, '../..');
const output = join(root, 'public/vendor');
mkdirSync(output, { recursive: true });
copyFileSync(join(root, 'node_modules/dompurify/dist/purify.min.js'), join(output, 'purify.min.js'));
copyFileSync(join(root, 'node_modules/dompurify/LICENSE'), join(output, 'DOMPurify-LICENSE'));
// Optional rich-preview libraries: loaded lazily by the browser only when a document uses math or diagrams.
const { readdirSync } = require('node:fs');
mkdirSync(join(output, 'katex/fonts'), { recursive: true });
mkdirSync(join(output, 'mermaid'), { recursive: true });
copyFileSync(join(root, 'node_modules/katex/dist/katex.min.js'), join(output, 'katex/katex.min.js'));
copyFileSync(join(root, 'node_modules/katex/dist/katex.min.css'), join(output, 'katex/katex.min.css'));
copyFileSync(join(root, 'node_modules/katex/LICENSE'), join(output, 'katex/KaTeX-LICENSE'));
for (const font of readdirSync(join(root, 'node_modules/katex/dist/fonts')).filter((name:string) => name.endsWith('.woff2')))
  copyFileSync(join(root, 'node_modules/katex/dist/fonts', font), join(output, 'katex/fonts', font));
copyFileSync(join(root, 'node_modules/mermaid/dist/mermaid.min.js'), join(output, 'mermaid/mermaid.min.js'));
copyFileSync(join(root, 'node_modules/mermaid/LICENSE'), join(output, 'mermaid/Mermaid-LICENSE'));
