import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

test('mobile: a closed outline takes no height, so the editor and preview fill the workspace with no blank band', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => Boolean(globalThis.Workspace));
  const long = Array.from({ length: 40 }, (_, i) => `## Section ${i + 1}\n\nParagraph ${i + 1} fills the preview.\n`).join('\n');
  await page.locator('#editor').fill(long);
  await expect(page.locator('#preview h2')).toHaveCount(40);
  const layout = await page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const content = box('.content'), preview = box('#previewPanel'), outline = box('#outlinePanel');
    return { outlineHeight: outline.height, gapBelowPreview: Math.round(content.bottom - preview.bottom) };
  });
  expect(layout.outlineHeight).toBe(0);
  expect(layout.gapBelowPreview).toBeLessThanOrEqual(1);

  await page.locator('#outlineBtn').click();
  const open = await page.evaluate(() => Math.round(document.querySelector('#outlinePanel')!.getBoundingClientRect().height));
  expect(open).toBeGreaterThan(0);
  expect(open).toBeLessThanOrEqual(120);
  await expect(page.locator('#outlineContent button').first()).toBeVisible();
});

async function phoneLayout(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const title = document.querySelector<HTMLElement>('#titleSuggestion')!;
    const titleHeight = title.hidden ? 0 : box('#titleSuggestion').height;
    const row = (s: string) => { const b = box(s); return Math.round(b.top + b.height / 2); };
    return {
      pageOverflow: document.documentElement.scrollWidth - innerWidth,
      toolbarHeight: Math.round(box('.toolbar').height),
      chromeAbove: Math.round(box('#editorPanel').top - titleHeight),
      editor: Math.round(box('#editorPanel').height),
      preview: Math.round(box('#previewPanel').height),
      actionsRow: [row('#markdownOpen'), row('#saveStatus'), row('#layoutSelect')],
      offscreen: ['#markdownOpen', '#layoutSelect', '#explorerToggle', '#documentTabs']
        .filter(s => { const b = box(s); return b.width === 0 || b.left < 0 || b.right > innerWidth; }),
    };
  });
}

const FONTS = [['system', ''], ['wide monospace', '*{font-family:"Courier New", monospace !important}']] as const;
for (const size of [{ width: 390, height: 844 }, { width: 360, height: 740 }])
for (const [fontName, css] of FONTS) {
  test(`phone ${size.width}x${size.height} (${fontName}): one toolbar row and room for both panes`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/'); await page.waitForFunction(() => Boolean(globalThis.Workspace?.snapshot));
    if (css) await page.addStyleTag({ content: css });
    const layout = await phoneLayout(page);
    expect(layout.pageOverflow).toBeLessThanOrEqual(0);
    expect(layout.offscreen).toEqual([]);
    expect(layout.toolbarHeight).toBeLessThanOrEqual(52);
    expect(layout.chromeAbove).toBeLessThanOrEqual(150);
    expect(Math.max(...layout.actionsRow) - Math.min(...layout.actionsRow)).toBeLessThanOrEqual(3);
    expect(Math.min(layout.editor, layout.preview)).toBeGreaterThanOrEqual(size.height >= 800 ? 250 : 210);
  });
}

test('phone: every toolbar control stays reachable by keyboard, and the Explorer button stays in view', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => Boolean(globalThis.Workspace?.snapshot));
  const last = page.locator('.toolbar .tool-group-danger .tool-btn');
  await last.focus();
  const seen = await page.evaluate(() => {
    const bar = document.querySelector('.toolbar')!.getBoundingClientRect();
    const inView = (s: string) => { const b = document.querySelector(s)!.getBoundingClientRect(); return b.left >= bar.left - 1 && b.right <= bar.right + 1; };
    return { last: inView('.toolbar .tool-group-danger .tool-btn'), toggle: inView('#explorerToggle') };
  });
  expect(seen).toEqual({ last: true, toggle: true });
  await page.locator('#explorerToggle').click();
  await expect(page.locator('#explorer')).toBeVisible();
});

test('phone 320px with wide monospace text: the page never scrolls sideways and the save row stays one line', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 850 });
  await page.goto('/'); await page.waitForFunction(() => Boolean(globalThis.Workspace?.snapshot));
  await page.addStyleTag({ content: '*{font-family:"Courier New", monospace !important}' });
  await page.locator('#editor').fill('# Narrow\n\n- [ ] Item');
  await expect(page.locator('#preview h1')).toHaveText('Narrow');
  const layout = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    saveRow: Math.round(document.querySelector('.tab-bar + .workspace-feedback')!.getBoundingClientRect().height),
    offPage: [...document.querySelectorAll('body *')].filter(e => !e.closest('.toolbar') && !e.closest('.explorer') && !e.closest('dialog'))
      .filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > innerWidth + 1; }).map(e => e.id || e.tagName),
  }));
  expect(layout.overflow).toBeLessThanOrEqual(0);
  expect(layout.offPage).toEqual([]);
  expect(layout.saveRow).toBeLessThanOrEqual(48);
});
