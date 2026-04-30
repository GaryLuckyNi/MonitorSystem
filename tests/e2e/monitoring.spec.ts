import { expect, test } from '@playwright/test';

test.describe.serial('monitoring workflow', () => {
  test('issues page captures and resolves grouped errors', async ({ page }) => {
    await page.goto('/issues');

    await page.getByRole('button', { name: '制造异步错误' }).click();
    await page.getByRole('button', { name: '制造异步错误' }).click();
    await page.getByRole('button', { name: '查询' }).first().click();

    await expect(page.getByText('异步任务执行失败：payment status is undefined').first()).toBeVisible();
    await page.getByText('异步任务执行失败：payment status is undefined').first().click();
    await expect(page.getByRole('heading', { name: 'Breadcrumbs' })).toBeVisible();

    await page.getByPlaceholder('负责人，例如 frontend-oncall').fill('playwright-bot');
    await page.getByRole('button', { name: '已解决' }).click();
    await expect(page.getByText('状态：resolved')).toBeVisible();
  });

  test('overview and releases pages render data', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.alert-strip')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '最新问题分组' })).toBeVisible();

    await page.goto('/releases');
    await expect(page.getByRole('heading', { name: 'Release 与 Sourcemap 归档' })).toBeVisible();
    await expect(page.locator('tbody tr').first()).toBeVisible();

    await page.goto('/testing');
    await expect(page.getByText('Playwright + AI 自动化测试')).toBeVisible();
  });
});
