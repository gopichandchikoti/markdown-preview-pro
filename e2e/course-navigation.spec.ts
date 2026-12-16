import { test, expect } from '@playwright/test';

test('course links open nested lessons, return to the roadmap, retain progress and never navigate away', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean(globalThis.Workspace));
  await page.evaluate(async () => {
    const w = Workspace;
    const course = await w.repository.createFolder(null, 'Backend course');
    const lessons = await w.repository.createFolder(course.id, 'lessons');
    const readme = await w.repository.createDocument(course.id,
      '# Course\n\n[Start](lessons/01%20HTTP.md)\n\n[Missing](lessons/missing.md)', 'README.md');
    await w.repository.createDocument(lessons.id,
      '# HTTP\n\n[Next](02-REST.md)\n\n[Home](../README.md)\n\n- [ ] Reviewed', '01 HTTP.md');
    await w.repository.createDocument(lessons.id,
      '# REST\n\n[Previous](01%20HTTP.md)', '02-REST.md');
    await w.refresh(); w.activate(readme.id);
  });
  await page.locator('#layoutSelect').selectOption('preview');
  await page.getByRole('link', {name:'Start', exact:true}).click();
  await expect(page.locator('#preview h1')).toHaveText('HTTP');
  await expect(page.getByRole('treeitem', {name:/01 HTTP\.md/})).toBeVisible();
  await page.locator('#preview input[type=checkbox]').check();
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
  await page.getByRole('link', {name:'Next', exact:true}).click();
  await expect(page.locator('#preview h1')).toHaveText('REST');
  await page.getByRole('link', {name:'Previous', exact:true}).click();
  await expect(page.locator('#preview input[type=checkbox]')).toBeChecked();
  await page.getByRole('link', {name:'Home', exact:true}).click();
  await expect(page.locator('#preview h1')).toHaveText('Course');
  await page.getByRole('link', {name:'Missing', exact:true}).click();
  await expect(page.locator('#workspaceNotice')).toContainText('no longer exists');
  await expect(page.locator('#preview h1')).toHaveText('Course');
  expect(page.context().pages()).toHaveLength(1);
  await page.reload();
  await page.waitForFunction(() => Boolean(globalThis.Workspace));
  await expect(page.locator('#preview h1')).toHaveText('Course');
  await page.getByRole('link', {name:'Start', exact:true}).click();
  await expect(page.locator('#preview input[type=checkbox]')).toBeChecked();
});
