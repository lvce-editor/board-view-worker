import { access, cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path, { join } from 'node:path'
import { buildStandaloneBoardWorker } from './build-extension.ts'
import './build.ts'
import { root } from './root.ts'

const extensionId = 'builtin.board-view'
const ideCommand = { id: 'chat2.showIdeLayout', label: 'View: Open IDE Layout' }

interface BoardExtensionManifest {
  readonly activation?: readonly string[]
  readonly commands?: readonly { readonly id: string; readonly label: string }[]
}

const addIdeCommand = <T extends BoardExtensionManifest>(manifest: T): T => ({
  ...manifest,
  activation: [...(manifest.activation ?? []), `onCommand:${ideCommand.id}`],
  commands: [...(manifest.commands ?? []), ideCommand],
})
const serverPackagePath = join(root, 'packages', 'server', 'package.json')
const serverRequire = createRequire(serverPackagePath)
const { exportStatic } = serverRequire('@lvce-editor/shared-process')

const assertFileExists = async (file: string): Promise<void> => {
  try {
    await access(file)
  } catch {
    throw new Error(`Expected static build file to exist: ${file}`)
  }
}

const readJson = async <T>(file: string): Promise<T> => {
  const content = await readFile(file, 'utf8')
  return JSON.parse(content) as T
}

const assertBoardExtensionEntry = (
  entries: readonly Record<string, unknown>[],
  file: string,
): Record<string, unknown> => {
  const entry = entries.find((entry) => entry.id === extensionId)
  if (!entry) {
    throw new Error(`Expected ${file} to include ${extensionId}`)
  }
  return entry
}

const assertStaticBoardExtension = async (
  commitHash: string,
): Promise<void> => {
  const commitDir = path.join(root, 'dist', commitHash)
  const extensionDir = path.join(commitDir, 'extensions', extensionId)
  const extensionJsonPath = path.join(extensionDir, 'extension.json')
  const extensionsJsonPath = path.join(commitDir, 'config', 'extensions.json')
  const webExtensionsJsonPath = path.join(
    commitDir,
    'config',
    'webExtensions.json',
  )

  await assertFileExists(extensionJsonPath)

  const extensionJson =
    await readJson<Record<string, unknown>>(extensionJsonPath)
  if (typeof extensionJson.browser !== 'string' || !extensionJson.browser) {
    throw new Error(`Expected ${extensionJsonPath} to define a browser entry`)
  }
  await assertFileExists(path.join(extensionDir, extensionJson.browser))

  const extensionsJson =
    await readJson<readonly Record<string, unknown>[]>(extensionsJsonPath)
  const extensionEntry = assertBoardExtensionEntry(
    extensionsJson,
    extensionsJsonPath,
  )
  const expectedPathSuffix = `/${commitHash}/extensions/${extensionId}`
  if (
    typeof extensionEntry.path !== 'string' ||
    !extensionEntry.path.endsWith(expectedPathSuffix)
  ) {
    throw new Error(
      `Expected ${extensionsJsonPath} path for ${extensionId} to end with ${expectedPathSuffix}, got ${extensionEntry.path}`,
    )
  }

  const webExtensionsJson = await readJson<readonly Record<string, unknown>[]>(
    webExtensionsJsonPath,
  )
  assertBoardExtensionEntry(webExtensionsJson, webExtensionsJsonPath)

  const workerPath = path.join(
    commitDir,
    'packages',
    'extension-management-worker',
    'dist',
    'extensionManagementWorkerMain.js',
  )
  const worker = await readFile(workerPath, 'utf8')
  const requiredRuntimeContext = [
    `return typeof assetDir !== 'string' || assetDir.length === 0;`,
    `const getRuntimeContext = async (assetDir, platform, applicationId) => {`,
    `isHttpLocation() && isStaticHttpAssetDir(resolvedAssetDir)`,
    `platform: Web`,
  ]
  if (requiredRuntimeContext.some((snippet) => !worker.includes(snippet))) {
    throw new Error(
      `Expected ${workerPath} to include static web runtime context resolution`,
    )
  }
}

await cp(path.join(root, 'dist'), path.join(root, '.tmp', 'package'), {
  recursive: true,
  force: true,
})

process.env.PATH_PREFIX ??= '/board-view-worker'

const { commitHash } = await exportStatic({
  extensionPath: 'packages/board-view-worker',
  page: 'board',
  // Browser scenarios run from the Node harness, not the workbench test UI.
  testPath: '',
  root,
})

const staticExtensionDir = path.join(
  root,
  'dist',
  commitHash,
  'extensions',
  extensionId,
)
await cp(path.join(root, '.tmp', 'package'), staticExtensionDir, {
  recursive: true,
  force: true,
})

const html = await readFile(path.join(root, 'dist', 'index.html'), 'utf8')
// Select the board before view activation; the host otherwise restores Explorer.
const configPattern =
  /(<script id="Config" type="application\/json">)([\s\S]*?)(<\/script>)/
const configMatch = configPattern.exec(html)
if (!configMatch) {
  throw new Error('Expected static HTML to contain the runtime Config script')
}
const config = JSON.parse(configMatch[2])
if (
  !Array.isArray(config.preloadWorkers) ||
  config.preloadWorkers.some((worker: string) =>
    ['editorWorker', 'fileSystemWorker', 'syntaxHighlightingWorker'].includes(
      worker,
    ),
  )
) {
  throw new Error('Expected the application page preload configuration')
}
config.preloadWorkers = config.preloadWorkers.filter(
  (worker: string) =>
    worker !== 'statusBarWorker' && worker !== 'iconThemeWorker',
)
config.initialLayout = {
  ...config.initialLayout,
  sideBarView: 'chat2.views.board',
  sideBarVisible: true,
}
const startupFile = 'board-startup.js'
await cp(
  new URL(`./${startupFile}`, import.meta.url),
  path.join(root, 'dist', commitHash, startupFile),
)

const boardHtml = html
  .replace('<html ', '<html data-board-starting ')
  .replace(
    configPattern,
    (_, start: string, _content: string, end: string) =>
      `${start}\n${JSON.stringify(config, null, 2)}\n${end}`,
  )
  .replace(
    '</head>',
    `  <style>
      html[data-board-starting] {
        background: #fff;
        color-scheme: light;
      }

      html[data-board-starting] .Workbench {
        visibility: hidden;
      }
    </style>
    <script defer src="${config.assetDir}/${startupFile}"></script>
  </head>`,
  )
for (const route of ['boards', 'board']) {
  const boardPath = path.join(root, 'dist', route)
  await mkdir(boardPath, { recursive: true })
  await writeFile(path.join(boardPath, 'index.html'), boardHtml)
}

// The editor's installed Board extension leaves this command to Chat.
await buildStandaloneBoardWorker(
  join(staticExtensionDir, 'dist', 'boardWorkerMain.js'),
)
const extensionManifestFile = join(staticExtensionDir, 'extension.json')
const extensionManifest = await readJson<BoardExtensionManifest>(
  extensionManifestFile,
)
await writeFile(
  extensionManifestFile,
  JSON.stringify(addIdeCommand(extensionManifest), null, 2) + '\n',
)

await assertStaticBoardExtension(commitHash)

// In the focused board layout the default shortcut opens chat search.
const boardKeybindings = [
  { command: 'QuickPick.showCommands', key: 'F1' },
  { command: 'QuickPick.showCommands', key: 'CtrlCmd+Shift+P' },
]

// The standalone workbench must never activate a bundled chat extension.
for (const manifest of ['extensions.json', 'webExtensions.json']) {
  const file = path.join(root, 'dist', commitHash, 'config', manifest)
  const entries =
    await readJson<
      readonly (BoardExtensionManifest & { readonly id: string })[]
    >(file)
  await writeFile(
    file,
    JSON.stringify(
      entries
        .filter(
          (entry) =>
            entry.id !== 'builtin.chat-view-2' && entry.id !== 'builtin.chat',
        )
        .map((entry) =>
          entry.id === extensionId
            ? { ...addIdeCommand(entry), keybindings: boardKeybindings }
            : entry,
        ),
      null,
      2,
    ) + '\n',
  )
}
