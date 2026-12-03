import type { IWordRange, Muya } from '@muyajs/core'
import type {
  SpellingContextMenuOpenedPayload,
  SpellingReplacementPayload
} from '@shared/types/ipc'

interface CapturedWord {
  token?: number
  range: IWordRange
}

const MAX_PENDING_MENUS = 8

/**
 * Holds the word range captured when a spell-check context menu opens.
 * Menu clicks arrive after the menu closes and may be delayed by the OS or by
 * async suggestion lookup, so the replacement is applied to this snapshot
 * rather than to whatever is selected when the IPC message is processed.
 */
export class SpellingContextMenuTracker {
  private readonly _captures = new Map<number, CapturedWord>()
  private _latest: CapturedWord | null = null
  private _invalidated = false
  private _sessionSeen = false
  private _lastAppliedToken: number | undefined

  private _remember(captured: CapturedWord): void {
    this._latest = captured
    if (captured.token === undefined) return

    this._captures.set(captured.token, captured)
    if (this._captures.size > MAX_PENDING_MENUS) {
      const oldest = this._captures.keys().next().value
      if (oldest !== undefined) this._captures.delete(oldest)
    }
  }

  capture(muya: Muya, payload?: SpellingContextMenuOpenedPayload | null): void {
    const expectedWord = typeof payload?.word === 'string' ? payload.word : undefined
    const token = typeof payload?.token === 'number' ? payload.token : undefined

    // The DOM `contextmenu` event normally captured the range moments before
    // this tokenized session arrives, using the pointer/caret itself. Prefer
    // that snapshot over re-resolving native menu coordinates.
    const latest = this._latest
    if (
      token !== undefined &&
      latest !== null &&
      latest.token === undefined &&
      (expectedWord === undefined || latest.range.word === expectedWord)
    ) {
      const adopted = { token, range: latest.range }
      this._remember(adopted)
      this._invalidated = false
      this._sessionSeen = true
      return
    }

    const range = muya.captureSpellingWord(payload?.x, payload?.y, expectedWord)
    const captured = range ? { token, range } : null

    this._invalidated = !range
    this._sessionSeen = true

    if (token === undefined) {
      this._latest = captured
      return
    }

    if (captured) {
      this._remember(captured)
      this._invalidated = false
    } else {
      this._captures.delete(token)
      this._latest = null
    }
  }

  /** Drop the snapshot when the window loses focus or the editor changes. */
  invalidate(): void {
    this._captures.clear()
    this._latest = null
    this._invalidated = true
  }

  replace(muya: Muya, payload: SpellingReplacementPayload): boolean {
    let captured: CapturedWord | null = null
    const latest = this._latest

    if (payload.token !== undefined) {
      captured = this._captures.get(payload.token) ?? null
      if (!captured && payload.token === this._lastAppliedToken) return false

      // The tokenized session IPC can trail a click. Use a tokenless DOM
      // capture only for the same menu, never for a different session.
      if (
        !captured &&
        latest &&
        (latest.token === undefined || latest.token === payload.token)
      ) {
        captured = latest
      }
    } else if (latest) {
      captured = latest
    }

    if (captured) {
      if (captured.range.word !== payload.word) return false
      // A suggestion can only be applied once, even if the IPC is delivered
      // twice or the range is still valid after the replacement.
      if (captured.token !== undefined) this._captures.delete(captured.token)
      if (this._latest === captured) this._latest = null
      if (captured.token !== undefined) this._lastAppliedToken = captured.token
      else if (payload.token !== undefined) this._lastAppliedToken = payload.token
      return muya.replaceWordRangeUnsafe(captured.range, payload.replacement)
    }

    if (this._invalidated && this._sessionSeen) return false
    // A tokenized click belongs to a real menu session. If that session is no
    // longer retained it is stale; never retarget it to the live caret.
    if (payload.token !== undefined && this._sessionSeen) return false

    // Direct IPC callers and menus opened before this tracker existed can only
    // be validated against the live caret; the engine re-checks the word there.
    const selectionResult = muya.replaceSelectionWordInlineUnsafe?.(
      payload.word,
      payload.replacement
    )
    if (selectionResult !== undefined) return selectionResult
    return muya.replaceCurrentWordInlineUnsafe(payload.word, payload.replacement)
  }
}
