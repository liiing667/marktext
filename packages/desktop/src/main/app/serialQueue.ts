/**
 * Orders main-process operations that observe the same window registry.
 * A rejected operation does not poison the tail used by later requests.
 */
export class SerialQueue {
  private _tail: Promise<void> = Promise.resolve()

  enqueue<T>(operation: () => Promise<T> | T): Promise<T> {
    const result = this._tail.then(operation)
    this._tail = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }
}
