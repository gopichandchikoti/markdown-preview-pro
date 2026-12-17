/* Rich preview pieces that need browser libraries: math (KaTeX), diagrams (Mermaid) and images stored in this browser.
   Libraries load lazily from our own origin, only when the document uses them. Source text stays plain until then. */
interface KatexLike { render(tex:string, element:HTMLElement, options:Record<string, unknown>):void }
interface MermaidLike {
  initialize(config:Record<string, unknown>):void;
  parse(text:string, options?:Record<string, unknown>):Promise<unknown>;
  render(id:string, text:string):Promise<{ svg:string }>;
}
const scriptLoads = new Map<string, Promise<void>>();
function loadScript(src:string):Promise<void> {
  let load = scriptLoads.get(src);
  if (!load) {
    load = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script'); script.src = src;
      script.onload = () => resolve(); script.onerror = () => { scriptLoads.delete(src); reject(new Error('load ' + src)); };
      document.head.append(script);
    });
    scriptLoads.set(src, load);
  }
  return load;
}
let katexReady:Promise<KatexLike>|null = null;
function loadKatex():Promise<KatexLike> {
  if (!katexReady) {
    if (!document.getElementById('katexStyles')) {
      const link = document.createElement('link'); link.id = 'katexStyles'; link.rel = 'stylesheet'; link.href = 'vendor/katex/katex.min.css'; document.head.append(link);
    }
    katexReady = loadScript('vendor/katex/katex.min.js').then(() => (globalThis as unknown as { katex:KatexLike }).katex);
    katexReady.catch(() => { katexReady = null; });
  }
  return katexReady;
}
let mermaidReady:Promise<MermaidLike>|null = null;
let mermaidTheme = '';
function loadMermaid():Promise<MermaidLike> {
  if (!mermaidReady) {
    mermaidReady = loadScript('vendor/mermaid/mermaid.min.js').then(() => (globalThis as unknown as { mermaid:MermaidLike }).mermaid);
    mermaidReady.catch(() => { mermaidReady = null; });
  }
  return mermaidReady;
}
const diagramCache = new Map<string, string>();
let diagramCounter = 0;
let diagramQueue:Promise<void> = Promise.resolve();
const localImageCache = new Map<string, string>();
let richObserver:IntersectionObserver|null = null;

function cacheValue(cache:Map<string,string>, key:string, value:string, maxUnits:number) {
  if (key.length + value.length > maxUnits) return;
  cache.delete(key);
  cache.set(key, value);
  let units = 0;
  for (const [k,v] of cache) units += k.length + v.length;
  for (const [k,v] of cache) {
    if (units <= maxUnits && cache.size <= 32) break;
    units -= k.length + v.length;
    cache.delete(k);
  }
}

async function enhanceMath(nodes:HTMLElement[]) {
  if (!nodes.length) return;
  await loadKatex().then(katex => {
    for (const node of nodes) {
      if (!node.isConnected || node.dataset.rendered) continue;
      node.dataset.rendered = 'true';
      const tex = node.textContent || '';
      try { katex.render(tex, node, { displayMode: node.classList.contains('math-block'), throwOnError: false, trust: false, strict: 'ignore', maxSize: 20, maxExpand: 500 }); }
      catch { node.classList.add('math-error'); }
    }
  }).catch(() => nodes.forEach(node => node.classList.add('math-error')));
}

function diagramKey(source:string) { return (document.documentElement.getAttribute('data-theme') || 'light') + '\u0000' + source; }
function renderDiagramImage(node:HTMLElement, svg:string) {
  // SVG in an image context has no active markup or external subresource loads.
  const image = document.createElement('img');
  image.alt = Content.t('enhance.diagram');
  image.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
  node.replaceChildren(image);
  node.classList.add('diagram-ready');
}
async function enhanceDiagrams(nodes:HTMLElement[]) {
  if (!nodes.length) return;
  const theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'default';
  for (const node of nodes) {
    const source = node.textContent || '';
    const cached = diagramCache.get(diagramKey(source));
    if (cached !== undefined) renderDiagramImage(node, cached);
  }
  const pending = nodes.filter(node => !node.classList.contains('diagram-ready') && !node.dataset.diagramPending);
  if (!pending.length) return;
  for (const node of pending) node.dataset.diagramPending = 'true';
  function reportError(node:HTMLElement) {
    if (!node.isConnected) return;
    node.classList.add('diagram-error'); node.setAttribute('role', 'note');
    node.dataset.error = Content.t('enhance.diagramError');
  }
  diagramQueue = diagramQueue.then(async () => {
    if (!pending.some(node => node.isConnected)) return;
    const mermaid = await loadMermaid();
    if (mermaidTheme !== theme) {
      mermaid.initialize({ startOnLoad:false, securityLevel:'strict', theme, deterministicIds:false, htmlLabels:false });
      mermaidTheme = theme;
    }
    for (const node of pending) {
      if (!node.isConnected) continue;
      const source = node.textContent || '';
      const key = (theme === 'dark' ? 'dark' : 'light') + '\u0000' + source;
      try {
        const { svg } = await mermaid.render('diagram-' + (++diagramCounter), source);
        cacheValue(diagramCache, key, svg, 1_000_000);
        if (node.isConnected && key === diagramKey(source)) renderDiagramImage(node, svg);
      } catch { reportError(node); }
    }
  }).catch(() => pending.forEach(reportError));
  await diagramQueue;
}

function enhanceLocalImages(root:HTMLElement) {
  const images = [...root.querySelectorAll<HTMLImageElement>('img[data-local-image]')];
  const store = globalThis.Workspace?.images;
  for (const image of images) {
    const id = image.dataset.localImage || '';
    const cached = localImageCache.get(id);
    if (cached) { image.src = cached; continue; }
    if (!store) { image.classList.add('image-missing'); continue; }
    store.get(id).then(data => {
      if (!data) { if (image.isConnected) { image.classList.add('image-missing'); image.title = Content.t('enhance.imageMissing'); } return; }
      cacheValue(localImageCache, id, data, 6_000_000); if (image.isConnected) image.src = data;
    }).catch(() => image.classList.add('image-missing'));
  }
}

function renderRichNodes(nodes:HTMLElement[]) {
  return Promise.all([
    enhanceMath(nodes.filter(node => !node.classList.contains('mermaid-block'))),
    enhanceDiagrams(nodes.filter(node => node.classList.contains('mermaid-block')))
  ]);
}
const RICH_SELECTOR = '.math-inline, .math-block, .mermaid-block';
function enhancePreview(root:HTMLElement) {
  richObserver?.disconnect();
  const nodes = [...root.querySelectorAll<HTMLElement>(RICH_SELECTOR)];
  if (typeof IntersectionObserver === 'undefined') void renderRichNodes(nodes);
  else if (nodes.length) {
    richObserver = new IntersectionObserver((entries, observer) => {
      const visible = entries.filter(entry => entry.isIntersecting).map(entry => entry.target)
        .filter((node):node is HTMLElement => node instanceof HTMLElement && node.isConnected);
      visible.forEach(node => observer.unobserve(node));
      void renderRichNodes(visible);
    });
    nodes.forEach(node => richObserver?.observe(node));
  }
  enhanceLocalImages(root);
}
