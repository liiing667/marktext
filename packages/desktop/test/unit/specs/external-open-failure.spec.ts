import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A failed external open must surface an error in the target window while
// leaving every existing tab and its unsaved content untouched. The session
// host only appends a document after the file is read, so failure handling
// must not create an empty placeholder tab either.

const webContentsSend = vi.fn()
const openFile = vi.fn()

vi.mock('electron', async() => {
  const { EventEmitter } = await import('node:events')
  class BrowserWindow extends EventEmitter {
    id = 9
    webContents = Object.assign(new EventEmitter(), {
      send: webContentsSend,
      setIgnoreMenuShortcuts: vi.fn()
    })

    loadURL = vi.fn()
    setSheetOffset = vi.fn()
    isDestroyed = (): boolean => false
  }
  return { BrowserWindow, ipcMain: { emit: vi.fn() } }
})
vi.mock('electron-log', () => ({ default: { error: vi.fn(), warn: vi.fn() } }))
vi.mock('common/localShortcut', () => ({ electronLocalshortcut: { register: vi.fn() } }))
vi.mock('main_renderer/config', () => ({
  TITLE_BAR_HEIGHT: 24,
  editorWinOptions: {},
  isLinux: false,
  isOsx: false
}))
vi.mock('main_renderer/windows/utils', () => ({
  zoomIn: vi.fn(),
  zoomOut: vi.fn()
}))
vi.mock('main_renderer/contextMenu/editor', () => ({ showEditorContextMenu: vi.fn() }))
vi.mock('main_renderer/spellchecker', () => ({ switchLanguage: vi.fn() }))
vi.mock('main_renderer/i18n', () => ({
  t: (key: string, params?: Record<string, string>): string =>
    key === 'dialog.openFileFailed' ? `Cannot open "${params?.filename ?? ''}"` : key
}))

import EditorWindow from 'main_renderer/windows/editor'
import type Accessor from 'main_renderer/app/accessor'

// WindowLifecycle.READY / QUITTED from main_renderer/windows/base; kept numeric
// here so the base window module does not have to be mocked.
const LIFECYCLE_READY = 2
const LIFECYCLE_QUITTED = 3

const makeAccessor = () =>
  ({
    env: { debug: false, paths: { userDataPath: '/tmp/marktext-test' } },
    preferences: {
      getAll: () => ({}),
      getPreferredEol: () => 'lf'
    },
    menu: { addEditorMenu: vi.fn(), updateLineEndingMenu: vi.fn() },
    sessionHost: {
      registerEditor: vi.fn(),
      prepareNewWindow: vi.fn(async() => ({ snapshot: { id: 'prepared' } })),
      bindEditor: vi.fn(),
      isRendererInitialized: () => false,
      report: vi.fn(),
      openFile
    }
  }) as unknown as Accessor

describe('external open failure handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('notifies in the target window without surfacing the generic session failure', async() => {
    const failure = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    openFile.mockRejectedValueOnce(failure)
    const editor = new EditorWindow(makeAccessor())
    editor.lifecycle = LIFECYCLE_READY

    editor.openTab('/locked/secret.md')
    await vi.waitFor(() => expect(webContentsSend).toHaveBeenCalled())

    const [channel, payload] = webContentsSend.mock.calls[0]
    expect(channel).toBe('mt::show-notification')
    expect(payload).toMatchObject({
      title: 'Cannot open "secret.md"',
      type: 'error',
      message: 'EACCES: permission denied'
    })
    // The dedicated notification replaces the misleading "save your documents"
    // report that implies recovery storage failed.
    expect(
      (editor as unknown as { _accessor: { sessionHost: { report: ReturnType<typeof vi.fn> } } })
        ._accessor.sessionHost.report
    ).not.toHaveBeenCalled()
  })

  it('does not notify from a quitted window teardown', () => {
    openFile.mockRejectedValueOnce(new Error('boom'))
    const editor = new EditorWindow(makeAccessor())
    editor.lifecycle = LIFECYCLE_QUITTED

    editor.openTab('/late/file.md')

    expect(openFile).not.toHaveBeenCalled()
    expect(webContentsSend).not.toHaveBeenCalled()
  })
})
