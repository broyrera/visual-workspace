/** Serialize writes and coalesce queued changes while an existing write is in flight. */
export function createSaveQueue<T>(write: (value: T) => Promise<void>, report: (error?: unknown) => void, delay = 120) {
  let pending: { value: T } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let inFlight: Promise<void> | undefined
  function flush(): Promise<void> {
    clearTimeout(timer)
    if (inFlight) return inFlight
    if (!pending) return Promise.resolve()
    inFlight = Promise.resolve().then(async () => {
      while (pending) {
        const { value } = pending
        pending = undefined
        try {
          await write(value)
          if (!pending) report()
        } catch (error) {
          if (!pending) report(error ?? new Error('Save failed'))
        }
      }
    }).finally(() => { inFlight = undefined })
    return inFlight
  }
  return {
    schedule(value: T) {
      pending = { value }
      clearTimeout(timer)
      timer = setTimeout(() => void flush(), delay)
    },
    flush,
  }
}
