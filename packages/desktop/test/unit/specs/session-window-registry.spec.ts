import { beforeEach, describe, expect, it, vi } from 'vitest'

const electronMocks = vi.hoisted(() => ({
  appQuit: vi.fn(),
  appOn: vi.fn(),
  ipcOn: vi.fn(),
  ipcHandle: vi.fn(),
  ipcEmit: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => '/tmp/mt-session-registry-test',
    on: electronMocks.appOn,
    quit: electronMocks.appQuit
  },
  ipcMain: {
    on: electronMocks.ipcOn,
    handle: electronMocks.ipcHandle,
    emit: electronMocks.ipcEmit
  },
  BrowserWindow: class {},
  dialog: {},
  screen: {
    getAllDisplays: () => [],
    getPrimaryDisplay: () => ({ id: '1', workArea: { x: 0, y: 0, width: 1, height: 1 } })
  }
}))
vi.mock('electron-log', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))
vi.mock('lodash/debounce', () => ({
  default: (fn: (...args: unknown[]) => void) => {
    const debounced = vi.fn(fn) as ReturnType<typeof vi.fn> & {
      cancel: () => void
      flush: () => void
    }
    debounced.cancel = vi.fn()
    debounced.flush = vi.fn()
    return debounced
  }
}))
vi.mock('../../../src/main/applicationState/storage', () => ({
  ApplicationStateStore: class {
    load = vi.fn(async() => ({ status: 'defaulted', value: { session: { windows: [] } } }))
  },
  RecoveryStore: class {}
}))
vi.mock('../../../src/main/i18n', () => ({ t: (key: string) => key }))
vi.mock('../../../src/main/filesystem/markdown', () => ({
  loadMarkdownFile: vi.fn(),
  loadCliMarkdownFile: vi.fn(),
  writeMarkdownFile: vi.fn()
}))
vi.mock('../../../src/main/filesystem/documentWrites', () => ({
  documentWrites: {
    clearOwner: vi.fn(),
    capture: vi.fn(),
    setReadOnly: vi.fn(),
    write: vi.fn(),
    withBlockedWrites: vi.fn()
  }
}))
vi.mock('../../../src/main/filesystem/sidebarMove', () => ({
  confirmAndMoveSidebarItem: vi.fn()
}))

import { SessionHost } from '../../../src/main/applicationState/sessionHost'

const makeEditor = (
  id: string,
  nativeId: number,
  sessionReady: Promise<void> = Promise.resolve()
) => {
  const destroy = vi.fn()
  return {
    sessionStateId: id,
    id: nativeId,
    sessionReady,
    lifecycle: 2,
    browserWindow: {
      id: nativeId,
      isDestroyed: () => false,
      webContents: { send: vi.fn() }
    },
    projectRoots: { clear: vi.fn() },
    destroy
  }
}

describe('session window registry cleanup', () => {
  let menu: { removeWindowMenu: ReturnType<typeof vi.fn> }
  let host: SessionHost

  beforeEach(() => {
    vi.clearAllMocks()
    menu = { removeWindowMenu: vi.fn() }
    host = new SessionHost({
      preferences: { getAll: () => ({}), getPreferredEol: () => 'lf' },
      menu,
      windowManager: { withIgnoredFileDeletions: vi.fn() }
    } as never)
  })

  it('reaps editors without durable session membership', () => {
    const editor = makeEditor('orphan', 101)
    ;(host as unknown as { _editors: Map<string, unknown> })._editors.set('orphan', editor)

    ;(host as unknown as { _reapUnregisteredEditors: () => void })._reapUnregisteredEditors()

    expect(editor.destroy).toHaveBeenCalledOnce()
    expect(menu.removeWindowMenu).toHaveBeenCalledWith(101)
    expect((host as unknown as { _editors: Map<string, unknown> })._editors.has('orphan')).toBe(
      false
    )
  })

  it('does not reap an editor that still has session membership', () => {
    const editor = makeEditor('live', 102)
    const editors = (host as unknown as { _editors: Map<string, unknown> })._editors
    editors.set('live', editor)
    ;(host as unknown as { _service: { getWindow: (id: string) => unknown } })._service = {
      getWindow: (id) => (id === 'live' ? { id } : null)
    }

    ;(host as unknown as { _reapUnregisteredEditors: () => void })._reapUnregisteredEditors()

    expect(editor.destroy).not.toHaveBeenCalled()
    expect(editors.has('live')).toBe(true)
  })

  it('closes a failed unregistered window through safe disposal and then quits', async() => {
    const failure = Promise.reject(new Error('session binding failed'))
    const editor = makeEditor('ghost', 103, failure)
    ;(host as unknown as { _editors: Map<string, unknown> })._editors.set('ghost', editor)

    await host.closeWindow(editor as never)

    expect(editor.destroy).toHaveBeenCalledOnce()
    expect(menu.removeWindowMenu).toHaveBeenCalledWith(103)
    expect(electronMocks.appQuit).toHaveBeenCalledOnce()
  })

  it('cleans up an unregistered editor reported by creation or binding failure', () => {
    const editor = makeEditor('creation-failure', 104)
    const editors = (host as unknown as { _editors: Map<string, unknown> })._editors
    editors.set('creation-failure', editor)

    host.handleEditorFailure(editor as never, new Error('creation failed'))

    expect(editor.destroy).toHaveBeenCalledOnce()
    expect(editors.has('creation-failure')).toBe(false)
  })
})
