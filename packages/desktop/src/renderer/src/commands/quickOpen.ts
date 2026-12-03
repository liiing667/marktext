import bus from '../bus'
import { delay } from '@/util'
import FileSearcher from '@/node/fileSearcher'
import type { EditorState } from '@/store/editor'
import getCommandDescriptionById from './descriptions'
import notice from '@/services/notification'
import { t } from '../i18n'
import type { RecentDocument } from '@shared/types/ipc'

const SPECIAL_CHARS = /[\[\]\\^$.\|\?\*\+\(\)\{\}\/]{1}/g // eslint-disable-line no-useless-escape
// Keep query characters literal in ripgrep's glob syntax; `*` stays a wildcard.
const GLOB_SPECIAL_CHARS = /[{}[\]?\\]/g
const PATH_SEPARATOR = /[\\/]/

interface QuickOpenSubcommand {
  id: string
  description?: string
  title?: string
  group?: string
  removable?: boolean
}

interface RootInfo {
  pathname: string
  key?: string
  status?: string
  watchToken?: string
}

interface FolderState {
  projectTree: { pathname: string } | null
  availableRoots?: RootInfo[]
  roots?: RootInfo[]
  treeVersion?: number
  FILE_LABEL?: (pathname: string) => string
}
type RootState = { editor: EditorState; project: FolderState; [key: string]: unknown }

type CancelFn = (() => void) | null

class QuickOpenCommand {
  id: string
  description: string
  placeholder: string
  shortcut: string | null
  noResultsText: string
  subcommands: QuickOpenSubcommand[]
  subcommandSelectedIndex: number
  private _editorState: EditorState
  private _folderState: FolderState
  private _directorySearcher: FileSearcher
  private _cancelFn: CancelFn
  private _sequence = 0
  private _recentDocuments: RecentDocument[] = []
  private _recentPaths = new Set<string>()

  constructor(rootState: RootState) {
    this.id = 'file.quick-open'
    this.description = getCommandDescriptionById('file.quick-open')
    this.placeholder = t('commandPalette.placeholders.searchFileToOpen')
    this.shortcut = null
    this.noResultsText = t('commandPalette.noRecentFiles')

    this.subcommands = []
    this.subcommandSelectedIndex = -1

    this._editorState = rootState.editor
    this._folderState = rootState.project

    this._directorySearcher = new FileSearcher()
    this._cancelFn = null
  }

  search = async(query: string): Promise<QuickOpenSubcommand[]> => {
    const sequence = ++this._sequence
    const projectKey = this._projectKey()
    this._cancelFn?.()
    this._cancelFn = null
    if (!query) {
      this._assertCurrent(sequence, projectKey)
      this.subcommands = this._buildSubcommands()
      return this.subcommands
    }
    const timeout = delay(300)
    this._cancelFn = () => timeout.cancel()
    try {
      await timeout
    } catch {
      throw new Error('')
    }
    this._assertCurrent(sequence, projectKey)
    const result = await this._doSearch(query, projectKey)
    this._assertCurrent(sequence, projectKey)
    return result
  }

  run = async(): Promise<void> => {
    this._sequence++
    this._cancelFn?.()
    this._cancelFn = null
    const { _editorState } = this
    this.noResultsText = t('commandPalette.noRecentFiles')
    this._recentDocuments = await this._getRecentDocuments()
    this._recentPaths = new Set(this._recentDocuments.map((document) => document.pathname))

    if (
      !this._rootInfos().length &&
      _editorState.tabs.length === 0 &&
      this._recentDocuments.length === 0
    ) {
      throw new Error(null as unknown as string)
    }

    this.subcommands = this._buildSubcommands()
  }

  execute = async(): Promise<void> => {
    // Timeout to hide the command palette and then show again to prevent issues.
    await delay(100)
    bus.emit('show-command-palette', this)
  }

  executeSubcommand = async(id: string): Promise<void> => {
    const { windowId } = window.marktext!.env!
    window.electron.ipcRenderer.send('mt::open-file-by-window-id', windowId, id)
  }

  removeItem = (id: string): void => {
    this.subcommands = this.subcommands.filter((item) => item.id !== id)
    this._recentDocuments = this._recentDocuments.filter((document) => document.pathname !== id)
    this._recentPaths.delete(id)
    window.electron.ipcRenderer.send('mt::remove-recently-used-document', id)
  }

  unload = (): void => {
    this._sequence++
    this._cancelFn?.()
    this._cancelFn = null
    this.subcommands = []
    this._recentDocuments = []
    this._recentPaths.clear()
  }

  _roots = (): string[] => this._searchRoots()

  private _rootInfos = (): RootInfo[] => {
    const { roots, availableRoots, projectTree } = this._folderState
    if (Array.isArray(roots)) {
      return roots.length ? roots : (projectTree ? [projectTree] : [])
    }
    if (Array.isArray(availableRoots)) {
      return availableRoots.length ? availableRoots : (projectTree ? [projectTree] : [])
    }
    return projectTree ? [projectTree] : []
  }

  private _searchRoots = (): string[] =>
    this._rootInfos()
      .filter(root => !root.status || root.status === 'ready')
      .map(root => root.pathname)

  private _projectKey = (): string => {
    const version = typeof this._folderState.treeVersion === 'number' ? this._folderState.treeVersion : ''
    const roots = this._rootInfos().map(
      root => `${root.pathname}|${root.key ?? ''}|${root.status ?? ''}|${root.watchToken ?? ''}`
    )
    return `${version}|${roots.join('|')}`
  }

  private _assertCurrent = (sequence: number, projectKey: string): void => {
    if (sequence !== this._sequence || projectKey !== this._projectKey()) throw new Error('')
  }

  private _isPathInProject = (pathname: string): boolean => {
    const roots = this._rootInfos()
    return !roots.length ||
      roots.some(root =>
        window.fileUtils.isChildOfDirectory(root.pathname, pathname) ||
        (!!root.key && window.fileUtils.isChildOfDirectory(root.key, pathname))
      )
  }

  private _getRecentDocuments = async(): Promise<RecentDocument[]> => {
    try {
      const documents = await window.electron.ipcRenderer.invoke('mt::get-recently-used-documents')
      return documents.filter((document) => !document.isDirectory)
    } catch {
      return []
    }
  }

  private _buildSubcommands = (): QuickOpenSubcommand[] => {
    const group = t('commandPalette.recentlyOpened')
    const items: QuickOpenSubcommand[] = []
    const seen = new Set<string>()

    const push = (pathname: string, removable: boolean): void => {
      if (!pathname || seen.has(pathname)) return
      seen.add(pathname)
      items.push({
        id: pathname,
        group,
        ...(removable ? { removable: true } : {}),
        ...this._getPath(pathname)
      })
    }

    this._recentDocuments
      .filter(document => this._isPathInProject(document.pathname))
      .forEach((document) => push(document.pathname, true))
    this._editorState.tabs.forEach((tab) => {
      if (tab.pathname && this._isPathInProject(tab.pathname)) {
        push(tab.pathname, this._recentPaths.has(tab.pathname))
      }
    })

    return items
  }

  _doSearch = (
    query: string,
    projectKey = this._projectKey()
  ): QuickOpenSubcommand[] | Promise<QuickOpenSubcommand[]> => {
    this._cancelFn = null
    const { _editorState } = this
    const sequence = this._sequence
    const hasProjectRoot = this._rootInfos().length > 0
    const rootPaths = this._searchRoots()
    const recentGroup = t('commandPalette.recentlyOpened')
    const fileGroup = t('commandPalette.fileResults')
    const re = this._createRegex(query)
    const matchPath = PATH_SEPARATOR.test(query)
    const items: QuickOpenSubcommand[] = []
    const seen = new Set<string>()
    const pathMatches: Array<{ pathname: string; removable: boolean }> = []

    const push = (pathname: string, group: string, removable: boolean): void => {
      if (!pathname || seen.has(pathname)) return
      seen.add(pathname)
      items.push({
        id: pathname,
        group,
        ...(removable ? { removable: true } : {}),
        ...this._getPath(pathname)
      })
    }

    const addRecentMatch = (pathname: string, removable: boolean): void => {
      if (matchPath) {
        if (re.test(pathname)) push(pathname, recentGroup, removable)
      } else if (re.test(window.path.basename(pathname))) {
        push(pathname, recentGroup, removable)
      } else if (re.test(pathname)) {
        pathMatches.push({ pathname, removable })
      }
    }

    this._recentDocuments
      .filter(document => this._isPathInProject(document.pathname))
      .forEach((document) => addRecentMatch(document.pathname, true))

    for (const tab of _editorState.tabs) {
      if (tab.pathname && this._isPathInProject(tab.pathname)) {
        addRecentMatch(tab.pathname, this._recentPaths.has(tab.pathname))
      }
    }

    pathMatches.forEach(({ pathname, removable }) => push(pathname, recentGroup, removable))

    if (!hasProjectRoot) {
      return items
    }

    if (!rootPaths.length) {
      return Promise.reject(new Error(t('sideBar.search.noSearchableFolders')))
    }

    return new Promise<QuickOpenSubcommand[]>((resolve, reject) => {
      let canceled = false
      let cancelReason: 'user' | 'limit' | null = null
      let settled = false
      const finish = (fn: () => void): void => {
        if (settled) return
        settled = true
        this._cancelFn = null
        fn()
      }
      let searcher: (Promise<void> & { cancel?: () => void }) | null = null

      const invalidate = (): void => {
        if (settled) return
        canceled = true
        try {
          searcher?.cancel?.()
        } catch {
          // The search has already stopped; settling the stale promise is enough.
        }
        finish(() => reject(new Error('')))
      }

      const isStale = (): boolean => sequence !== this._sequence || projectKey !== this._projectKey()

      searcher = this._directorySearcher
        .search(rootPaths, '', {
          didMatch: (result: unknown) => {
            if (settled || canceled) return
            if (isStale()) {
              invalidate()
              return
            }
            const pathname = result as string
            if (!this._isPathInProject(pathname)) return
            push(pathname, fileGroup, false)
          },
          didSearchPaths: (numPathsFound: unknown) => {
            if (settled || canceled) return
            if (isStale()) {
              invalidate()
              return
            }
            // Cancel when more than 30 files were found. User should specify the search query.
            if ((numPathsFound as number) > 30) {
              canceled = true
              cancelReason = 'limit'
              notice.notify({ title: this.description, type: 'info', message: t('search.searchLimited', { count: 30 }) })
              searcher?.cancel?.()
            }
          },

          inclusions: this._getInclusions(query)
        })
        .then(() => {
          if (settled) return
          if (sequence !== this._sequence || projectKey !== this._projectKey()) {
            invalidate()
            return
          }
          if (cancelReason === 'user') {
            finish(() => reject(new Error('')))
          } else {
            finish(() => resolve(items))
          }
        })
        .catch((error: unknown) => {
          if (settled) return
          if (sequence !== this._sequence || projectKey !== this._projectKey()) {
            invalidate()
            return
          }
          if (cancelReason === 'limit') {
            finish(() => resolve(items))
            return
          }
          finish(() => {
            if (items.length) {
              notice.notify({ title: this.description, type: 'warning', message: t('sideBar.search.partialSearch') })
              resolve(items)
            } else reject(error)
          })
        })

      if (settled) {
        searcher?.cancel?.()
      } else {
        this._cancelFn = () => {
          this._cancelFn = null
          canceled = true
          cancelReason = 'user'
          invalidate()
        }
      }
    })
  }

  private _createRegex = (query: string): RegExp =>
    new RegExp(
      query.replace(SPECIAL_CHARS, (p) => {
        if (p === '*') return '.*'
        return p === '\\' ? '\\\\' : `\\${p}`
      }),
      'i'
    )

  _getInclusions = (query: string): string[] => {
    const escapedQuery = query.replace(GLOB_SPECIAL_CHARS, (char) => `\\${char}`)
    // NOTE: This will fail on `foo.m` because we search for `foo.m.md`.
    if (window.fileUtils.hasMarkdownExtension(query)) {
      return [`*${escapedQuery}`]
    }

    const inclusions: string[] = []
    for (let i = 0; i < window.fileUtils.MARKDOWN_INCLUSIONS.length; ++i) {
      inclusions[i] = `*${escapedQuery}` + window.fileUtils.MARKDOWN_INCLUSIONS[i]
    }
    return inclusions
  }

  _getPath = (pathname: string): { title?: string; description: string } => {
    if (this._folderState.FILE_LABEL) return { description: this._folderState.FILE_LABEL(pathname), title: pathname }
    const rootPath = this._folderState.projectTree?.pathname
    if (!rootPath || !window.fileUtils.isChildOfDirectory(rootPath, pathname)) {
      return { title: pathname, description: pathname }
    }

    const p = window.path.relative(rootPath, pathname)
    const item: { title?: string; description: string } = { description: p }
    if (p.length > 50) {
      item.title = p
    }
    return item
  }
}

export default QuickOpenCommand
