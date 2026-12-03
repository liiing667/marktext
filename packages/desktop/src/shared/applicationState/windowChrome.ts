import { createDefaultWindowGeometry } from './defaults'
import { getActiveSessionWindow } from './session'
import type {
  ApplicationState,
  WindowChromeOrigin,
  WindowGeometryState,
  WindowLayoutState,
  WindowSnapshot
} from '../types/applicationState'

/** Legacy snapshots predate origins and are the last authoritative source we have. */
export const chromeOriginIsAuthoritative = (
  origin: WindowChromeOrigin | undefined
): boolean => origin === undefined || origin === 'restored' || origin === 'user'

/** Window chrome copied into a freshly opened window; layout and geometry stay paired. */
export interface RememberedWindowChrome {
  layout: WindowLayoutState
  geometry: WindowGeometryState
}

const newest = (windows: readonly WindowSnapshot[]): WindowSnapshot | undefined =>
  windows.reduce<WindowSnapshot | undefined>(
    (latest, window) =>
      !latest || window.lastActivatedAtMs > latest.lastActivatedAtMs ? window : latest,
    undefined
  )

/**
 * Resolves the window chrome a cold launch may adopt. `undefined` preserves the
 * legacy absence of origins; restored and user chrome outrank defaults written by
 * an ordinary or second-instance open.
 */
export const resolveRememberedWindowChrome = (
  state: ApplicationState,
  preferences: { restoreLayoutState: boolean }
): RememberedWindowChrome | null => {
  if (!preferences.restoreLayoutState) return null
  const windows = state.session.windows.length
    ? state.session.windows
    : state.session.lastWindow
      ? [state.session.lastWindow]
      : []
  const active = getActiveSessionWindow(windows, state.session.activeWindowId)
  const fullyAuthoritative = windows.filter(
    (window) =>
      chromeOriginIsAuthoritative(window.layoutOrigin) &&
      chromeOriginIsAuthoritative(window.geometryOrigin)
  )
  const layoutAuthoritative = windows.filter((window) =>
    chromeOriginIsAuthoritative(window.layoutOrigin)
  )
  const geometryAuthoritative = windows.filter((window) =>
    chromeOriginIsAuthoritative(window.geometryOrigin)
  )
  const preferred = fullyAuthoritative.length
    ? fullyAuthoritative
    : layoutAuthoritative.length
      ? layoutAuthoritative
      : geometryAuthoritative
  const source =
    (active &&
      preferred.find((window) => window.id === active.id)) ||
    newest(preferred) ||
    undefined
  if (source)
    return {
      layout: structuredClone(source.layout),
      geometry: structuredClone(source.geometry)
    }
  // Cached records outrank a fresh default window from an ordinary open.
  const recent =
    state.recentWorkspaces.find(
      (entry) => entry.workspace.id === state.lastActiveWorkspaceId
    ) ?? state.recentWorkspaces[0]
  const empty = state.recentEmptyWindowLayout
  if (empty && (!recent || empty.updatedAtMs >= recent.updatedAtMs))
    return {
      layout: structuredClone(empty.layout),
      geometry: structuredClone(empty.geometry ?? createDefaultWindowGeometry())
    }
  if (recent)
    return {
      layout: structuredClone(recent.layout),
      geometry: structuredClone(recent.geometry ?? createDefaultWindowGeometry())
    }
  const fallback = active ?? windows[0]
  return fallback
    ? {
      layout: structuredClone(fallback.layout),
      geometry: structuredClone(fallback.geometry)
    }
    : null
}
