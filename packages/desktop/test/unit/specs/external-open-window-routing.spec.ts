import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'

// External launches (file-manager association, `marktext file.md`) must always
// add tabs to the running window. Before the startup window is registered a
// second-instance event used to race the cold start and create a duplicate
// window, stranding tabs across windows and risking unsaved work.

const appEvents = new EventEmitter()
const ipcOn = vi.fn()
const startMock = vi.fn()
const reportMock = vi.fn()
const openTabsFromPaths = vi.fn()
const bringToFront = vi.fn()

vi.mock('electron', () => ({
  app: Object.assign(appEvents, {
    isReady: vi.fn(() => true),
    getPath: vi.fn(() => '/tmp/marktext-test'),
    getLocale: vi.fn(() => 'en'),
    getAppPath: vi.fn(() => '/app'),
    commandLine: { appendSwitch: vi.fn() },
    setJumpList: vi.fn()
  }),
  BrowserWindow: class {},
  clipboard: {},
  nativeTheme: { on: vi.fn(), once: vi.fn(), themeSource: '', shouldUseDarkColors: false },
  ipcMain: { on: ipcOn, handle: vi.fn() }
}))
vi.mock('electron-log', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }))
vi.mock('common/filesystem/paths', () => ({ isChildOfDirectory: () => false }))
vi.mock('main_renderer/config', () => ({ isLinux: false, isOsx: false, isWindows: false }))
vi.mock('main_renderer/cli/parser', () => ({
  default: vi.fn(() => ({ _: [] })),
  userArguments: vi.fn((argv: string[]) => argv)
}))
vi.mock('main_renderer/filesystem', () => ({ normalizeAndResolvePath: (p: string) => p }))
vi.mock('main_renderer/filesystem/markdown', () => ({
  // Mirror the real resolver: markdown paths pass through, others are rejected.
  normalizeCliMarkdownPath: (pathname: string) =>
    pathname.endsWith('.md') ? { path: pathname, isDir: false } : null,
  normalizeMarkdownPath: (pathname: string) =>
    pathname.endsWith('.md') ? { path: pathname, isDir: false } : null
}))
vi.mock('main_renderer/filesystem/trash', () => ({ confirmAndTrashItem: vi.fn() }))
vi.mock('main_renderer/keyboard', () => ({ registerKeyboardListeners: vi.fn() }))
vi.mock('main_renderer/menu/actions/theme', () => ({ selectTheme: vi.fn() }))
vi.mock('main_renderer/menu/templates', () => ({ dockMenu: [] }))
vi.mock('main_renderer/spellchecker', () => ({ default: vi.fn() }))
vi.mock('main_renderer/utils/imagePathAutoComplement', () => ({ watchers: new Map() }))
vi.mock('main_renderer/utils/internalIpc', () => ({ onInternalChannel: vi.fn() }))
vi.mock('main_renderer/windows/setting', () => ({ default: class {} }))
vi.mock('main_renderer/windows/projectRoots', () => ({
  resolveExistingPath: (p: string) => p
}))
vi.mock('main_renderer/windows/base', () => ({
  WindowType: { BASE: 'base', EDITOR: 'editor', SETTINGS: 'settings' }
}))
vi.mock('main_renderer/i18n', () => ({ setLanguage: vi.fn(), t: (key: string) => key }))
vi.mock('common/i18n', () => ({ matchSupportedLanguage: () => 'en' }))
vi.mock('main_renderer/app/nativeTheme', () => ({
  getNativeThemeSource: () => 'light',
  isDarkApplicationTheme: () => false
}))

interface MockEditorInstance {
  openTabsFromPaths: typeof openTabsFromPaths
  bringToFront: typeof bringToFront
}
const editorWindowInstances: MockEditorInstance[] = []
vi.mock('main_renderer/windows/editor', () => ({
  default: class MockEditorWindow {
    public readonly projectRoots = { roots: [] }
    public readonly type = 'editor'
    public id = 1
    public constructor() {
      editorWindowInstances.push({ openTabsFromPaths, bringToFront })
    }
    public createWindow(): { id: number } {
      return { id: 1 }
    }
    public openTabsFromPaths(...args: unknown[]): void {
      openTabsFromPaths(...args)
    }
    public bringToFront(): void {
      bringToFront()
    }
  }
}))

import App from 'main_renderer/app'
import type Accessor from 'main_renderer/app/accessor'

const makeAccessor = () => {
  const activeEditor = {
    type: 'editor',
    projectRoots: { roots: [] },
    openTabsFromPaths,
    bringToFront
  }
  const windows = new Map([[1, activeEditor]])
  return {
    preferences: {
      getItem: vi.fn((key: string) =>
        key === 'openFilesInNewWindow' ? false : key === 'language' ? 'en' : undefined
      ),
      getAll: vi.fn(() => ({})),
      setItem: vi.fn()
    },
    windowManager: {
      windows,
      windowCount: 1,
      getActiveWindow: vi.fn(() => activeEditor),
      getActiveEditorId: vi.fn(() => 1),
      findBestWindowToOpenIn: vi.fn((fileList: string[]) => [{ windowId: 1, fileList }]),
      get: vi.fn(() => activeEditor),
      add: vi.fn(),
      closeWatcher: vi.fn()
    },
    menu: { setActiveWindow: vi.fn() },
    sessionHost: { start: startMock, report: reportMock }
  } as unknown as Accessor
}

const emitSecondInstance = (files: string[]): void => {
  const argv = ['marktext', ...files]
  appEvents.emit('second-instance', {}, argv, '/', { argv })
}

describe('external file opening window routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    editorWindowInstances.length = 0
    startMock.mockReset()
    startMock.mockImplementation(async(_paths, create) => {
      create({ snapshot: { id: 'session-1' } })
    })
  })

  afterEach(() => {
    appEvents.removeAllListeners()
  })

  it('buffers cold-start second-instance files into the single startup window', async() => {
    const controller = new App(makeAccessor(), { _: ['/start/one.md'] })
    controller.init()

    // The renderer is still booting: no window must be created yet, but the
    // external target has to be retained instead of triggering a new window.
    emitSecondInstance(['/start/two.md'])
    expect(startMock).not.toHaveBeenCalled()

    controller.ready()
    expect(startMock).toHaveBeenCalledTimes(1)
    const startupPaths = startMock.mock.calls[0][0] as Array<{ path: string }>
    expect(startupPaths.map((item) => item.path)).toEqual(['/start/one.md'])

    await vi.waitFor(() => expect(openTabsFromPaths).toHaveBeenCalledTimes(1))
    expect(openTabsFromPaths).toHaveBeenCalledTimes(1)
    const queued = openTabsFromPaths.mock.calls[0][0] as string[]
    expect(queued).toEqual(['/start/two.md'])
    // A single editor window owns both the startup and the externally opened tab.
    expect(editorWindowInstances).toHaveLength(1)
  })

  it('routes repeated external opens into the same running window as tabs', async() => {
    const controller = new App(makeAccessor(), { _: [] })
    controller.init()
    controller.ready()
    await vi.waitFor(() => expect(startMock).toHaveBeenCalledTimes(1))
    openTabsFromPaths.mockClear()

    emitSecondInstance(['/running/a.md'])
    emitSecondInstance(['/running/b.md', '/running/c.md'])

    expect(openTabsFromPaths).toHaveBeenCalledTimes(2)
    expect(openTabsFromPaths.mock.calls[0][0]).toEqual(['/running/a.md'])
    expect(openTabsFromPaths.mock.calls[1][0]).toEqual(['/running/b.md', '/running/c.md'])
    expect(editorWindowInstances).toHaveLength(0)
    // Every external activation restores a minimized or backgrounded window.
    expect(bringToFront).toHaveBeenCalledTimes(2)
  })

  it('ignores non-markdown second-instance targets without dropping existing requests', async() => {
    const controller = new App(makeAccessor(), { _: [] })
    controller.init()
    controller.ready()
    await vi.waitFor(() => expect(startMock).toHaveBeenCalledTimes(1))
    openTabsFromPaths.mockClear()
    bringToFront.mockClear()

    emitSecondInstance(['/running/notes.txt', '/running/keep.md'])

    expect(openTabsFromPaths).toHaveBeenCalledOnce()
    expect(openTabsFromPaths.mock.calls[0][0]).toEqual(['/running/keep.md'])
  })
})
