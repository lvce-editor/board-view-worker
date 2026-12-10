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
      await page.addInitScript(() => {
        const observer = new MutationObserver(() => {
          const workbench = document.querySelector('.Workbench')
          if (!workbench) return
          if (
            workbench.matches('.AiNativeLayout') &&
            workbench.querySelector('.BoardView')
          ) {
            observer.disconnect()
            return
          }
          if (
            getComputedStyle(workbench).visibility === 'visible' ||
            getComputedStyle(document.documentElement).backgroundColor !==
              'rgb(255, 255, 255)'
          ) {
            performance.mark('incorrect-board-startup')
            observer.disconnect()
          }
        })
        observer.observe(document, {
          attributeFilter: ['class'],
          attributes: true,
          childList: true,
          subtree: true,
        })
      })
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
      await page
        .locator('.Workbench.AiNativeLayout .BoardProviderGrid')
        .waitFor()
      assert.equal(
        await page.evaluate(
          () => performance.getEntriesByName('incorrect-board-startup').length,
        ),
        0,
        `${route} should show a white placeholder until Boards is ready`,
      )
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
      await page
        .locator('.Workbench.AiNativeLayout .BoardProviderGrid')
        .waitFor()
      assert.equal(
        await page.evaluate(
          () => performance.getEntriesByName('incorrect-board-startup').length,
        ),
        0,
        `${route} should show a white placeholder until Boards is ready`,
      )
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
      // Process and profiling tools belong to the IDE layout.
      for (const developerCommand of [
        'Developer: Crash Shared Process',
        'Developer: Open Workers View',
      ]) {
        await search.fill('>View: Open IDE Layout')
        await palette
          .getByRole('option', { name: 'View: Open IDE Layout' })
          .waitFor()
        await search.fill(`>${developerCommand}`)
        await palette.getByText('No Results', { exact: true }).waitFor()
      }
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
