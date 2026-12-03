import { SessionLifecycle } from '../types/applicationState'
import type {
  ApplicationState,
  WindowGeometryState,
  WindowLayoutState
} from '../types/applicationState'

export const createDefaultWindowGeometry = (): WindowGeometryState => ({
  normalBounds: { x: 0, y: 0, width: 1200, height: 800 },
  maximized: false,
  displayId: null
})

export const createDefaultLayout = (
  preferences: { tocPosition: 'left' | 'right'; sourceCodeModeEnabled: boolean } = {
    tocPosition: 'left',
    sourceCodeModeEnabled: false
  }
): WindowLayoutState => ({
  sidebar: {
    visible: false,
    activeView: 'files',
    preferredWidthPx: 280,
    openedFiles: { expanded: true, preferredHeightPx: 112 }
  },
  outline: { visible: true, position: preferences.tocPosition, preferredWidthPx: 220 },
  tabBar: { visible: false },
  modes: { sourceCode: preferences.sourceCodeModeEnabled, focus: false, typewriter: false }
})

export const createEmptyApplicationState = (
  sessionId: string,
  nowMs: number
): ApplicationState => ({
  schemaVersion: 1,
  revision: 0,
  updatedAtMs: nowMs,
  session: {
    id: sessionId,
    lifecycle: SessionLifecycle.RUNNING,
    windows: [],
    activeWindowId: null,
    lastWindow: null
  },
  lastActiveWorkspaceId: null,
  recentWorkspaces: [],
  recentEmptyWindowLayout: null
})
