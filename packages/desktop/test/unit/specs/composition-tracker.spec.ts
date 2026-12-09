import { describe, expect, it, vi } from 'vitest'
import { createCompositionTracker } from '@/util/compositionTracker'

describe('createCompositionTracker — IME finalization on mode switch', () => {
  it('starts inactive and reports composition state', () => {
    const tracker = createCompositionTracker()
    expect(tracker.active).toBe(false)

    tracker.handleCompositionStart()
    expect(tracker.active).toBe(true)

    tracker.handleCompositionEnd()
    expect(tracker.active).toBe(false)
  })

  it('does nothing when no composition is active', () => {
    const tracker = createCompositionTracker()
    const input = document.createElement('textarea')
    const blur = vi.spyOn(input, 'blur')

    tracker.commit(input)
    expect(blur).not.toHaveBeenCalled()
  })

  it('blurs the input once and resets when committing an active composition', () => {
    const tracker = createCompositionTracker()
    const input = document.createElement('textarea')
    const blur = vi.spyOn(input, 'blur')

    tracker.handleCompositionStart()
    tracker.commit(input)

    expect(blur).toHaveBeenCalledTimes(1)
    expect(tracker.active).toBe(false)

    // A second commit after reset must not blur again.
    tracker.commit(input)
    expect(blur).toHaveBeenCalledTimes(1)
  })

  it('tolerates a missing input element without throwing', () => {
    const tracker = createCompositionTracker()
    tracker.handleCompositionStart()
    expect(() => tracker.commit(null)).not.toThrow()
    expect(tracker.active).toBe(true)
  })
})
