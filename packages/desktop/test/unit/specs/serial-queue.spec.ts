import { describe, expect, it } from 'vitest'
import { SerialQueue } from '../../../src/main/app/serialQueue'

describe('SerialQueue', () => {
  it('preserves enqueue order while an earlier operation waits', async() => {
    const order: string[] = []
    const queue = new SerialQueue()
    let releaseStartup: (() => void) | null = null
    const startup = new Promise<void>((resolve) => {
      releaseStartup = resolve
    })

    const first = queue.enqueue(async() => {
      await startup
      order.push('first')
    })
    const second = queue.enqueue(() => {
      order.push('second')
    })

    await Promise.resolve()
    expect(order).toEqual([])

    releaseStartup?.()
    await Promise.all([first, second])
    expect(order).toEqual(['first', 'second'])
  })

  it('returns operation results and continues after a rejection', async() => {
    const queue = new SerialQueue()

    await expect(
      queue.enqueue(async() => {
        throw new Error('operation failed')
      })
    ).rejects.toThrow('operation failed')

    await expect(queue.enqueue(() => 'next result')).resolves.toBe('next result')
  })
})
