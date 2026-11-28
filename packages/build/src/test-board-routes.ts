import assert from 'node:assert/strict'
import type { Browser } from 'playwright'

export const testBoardRoutes = async (
  browser: Browser,
  baseUrl: string,
): Promise<void> => {
  for (const route of ['board', 'boards']) {
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${baseUrl}${route}`)
      const { preloadWorkers } = JSON.parse(
        await page.locator('script#Config').innerHTML(),
      )
      assert.ok(Array.isArray(preloadWorkers))
      assert.deepEqual(
        preloadWorkers.filter(
          (worker) =>
            worker === 'statusBarWorker' || worker === 'iconThemeWorker',
        ),
        [],
        `${route} should omit the status bar and icon theme workers from preloads`,
      )
      await page.locator('.BoardProviderGrid').waitFor()
      const heading = page.getByRole('heading', { level: 1, name: 'Boards' })
      const header = page.locator('.BoardToolbar').filter({ has: heading })
      assert.equal(
        await header.evaluate((element) =>
          getComputedStyle(element).getPropertyValue('app-region'),
        ),
        'drag',
        `${route} overview header should be draggable`,
      )
      assert.notEqual(
        await page
          .locator('.BoardProviderGrid')
          .evaluate((element) =>
            getComputedStyle(element).getPropertyValue('app-region'),
          ),
        'drag',
        `${route} provider controls should stay outside the drag region`,
      )
      await page.reload()
      await page.locator('.BoardProviderGrid').waitFor()
      await page
        .locator('.BoardProviderGrid')
        .getByRole('button')
        .first()
        .focus()
      await page.keyboard.press('F1')
      const palette = page.locator('.QuickPick')
      const search = palette.getByRole('combobox')
      await search.fill('>Main: Close Editor')
      await palette.getByText('No Results', { exact: true }).waitFor()
      await search.fill('>View: Open IDE Layout')
      await palette
        .getByRole('option', { name: 'View: Open IDE Layout' })
        .waitFor()
      await page.keyboard.press('Escape')
      await palette.waitFor({ state: 'hidden' })
      assert.deepEqual(errors, [], `${route} route should load without errors`)
    } finally {
      await context.close()
    }
  }
  process.stdout.write('Board route aliases and reload: pass\n')
}
