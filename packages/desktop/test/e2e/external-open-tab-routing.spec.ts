import { spawn, type ChildProcess } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { expect, test } from '@playwright/test'
import type { ElectronApplication } from 'playwright'
import { getElectronPath, launchWithMarkdown } from './helpers'

// External launches from the file manager must add tabs to the already running
// window: repeated opens, a minimized window and the second instance exiting
// all keep the same window ownership, and a target that cannot be read shows
// an error instead of an empty tab or lost content.

const projectRoot = path.resolve(__dirname, '../..')

const waitForExit = (child: ChildProcess, timeout: number): Promise<{ code: number | null }> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('The second instance did not exit in time')),
      timeout
    )
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code })
    })
  })

const startSecondInstance = async(
  app: ElectronApplication,
  file: string,
  cwd: string
): Promise<void> => {
  const userDataDir = await app.evaluate(({ app }) => app.getPath('userData'))
  const sandboxArgs = process.platform === 'linux' ? ['--no-sandbox'] : []
  const child = spawn(
    getElectronPath(),
    [projectRoot, file, '--user-data-dir', userDataDir, ...sandboxArgs],
    { cwd, env: { ...process.env, PERF_TESTING: 'true' } }
  )
  const { code } = await waitForExit(child, 15000)
  expect(code).toBe(0)
}

test('repeated external opens keep one window and restore it when minimized', async() => {
  const { app, page, filePath } = await launchWithMarkdown('# first\n')
  const directory = path.dirname(filePath)
  const second = path.join(directory, 'second.md')
  const third = path.join(directory, 'third.md')
  fs.writeFileSync(second, '# second\n', 'utf-8')
  fs.writeFileSync(third, '# third\n', 'utf-8')

  await startSecondInstance(app, 'second.md', directory)
  await expect(page.locator('.tabs-container > li', { hasText: 'second.md' })).toHaveCount(1, {
    timeout: 10000
  })

  // The second instance must never have produced another native window.
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length))
    .toBe(1)

  await app.evaluate(({ BrowserWindow }) => {
    const nativeWindow = BrowserWindow.getAllWindows()[0]
    nativeWindow.minimize()
  })
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized())
    )
    .toBe(true)

  await startSecondInstance(app, 'third.md', directory)

  // The running window owns the new tab and is brought back to the foreground.
  await expect(page.locator('.tabs-container > li', { hasText: 'third.md' })).toHaveCount(1, {
    timeout: 10000
  })
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized())
    )
    .toBe(false)
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length))
    .toBe(1)

  await app.close()
})

test('an unreadable external target reports an error without replacing existing tabs', async() => {
  const { app, page, filePath } = await launchWithMarkdown('# keep this\n')
  const directory = path.dirname(filePath)
  const broken = path.join(directory, 'broken.md')
  // A directory where a markdown file is expected fails to load as a document.
  fs.mkdirSync(broken)

  await startSecondInstance(app, 'broken.md', directory)

  await expect(page.locator('.mt-notification', { hasText: 'broken.md' })).toBeVisible({
    timeout: 10000
  })
  await expect(page.locator('.tabs-container > li', { hasText: 'broken.md' })).toHaveCount(0)
  const initialTab = page.locator('.tabs-container > li', { hasText: path.basename(filePath) })
  await expect(initialTab).toHaveCount(1)

  await app.close()
})
