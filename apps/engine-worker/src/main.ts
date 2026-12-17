import { once } from 'node:events'
import { mapZodIssues } from '@visual-workspace/document-engine'
import { handle, OperationError } from './handlers.ts'
import { exceedsJSONDepth, MAX_FRAME_BYTES, requestSchema, responseHeader } from './protocol.ts'

const failure = (raw: unknown, code: string, message: string, issues?: unknown[]) => ({
  ...responseHeader(raw), ok: false, error: { code, message, ...(issues ? { issues } : {}) },
})

async function write(response: unknown, raw: unknown) {
  let line = JSON.stringify(response)
  if (Buffer.byteLength(line) > MAX_FRAME_BYTES) {
    line = JSON.stringify(failure(raw, 'frame_too_large', 'Worker reply exceeds the frame size limit.'))
  }
  if (!process.stdout.write(line + '\n')) await once(process.stdout, 'drain')
}

async function processFrame(frame: Buffer) {
  let raw: unknown
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(frame)
    if (exceedsJSONDepth(text)) {
      await write(failure(null, 'nesting_too_deep', 'Worker request exceeds the nesting limit.'), null)
      return
    }
    raw = JSON.parse(text)
  } catch {
    await write(failure(null, 'invalid_json', 'Worker request must be UTF-8 JSON.'), null)
    return
  }

  const request = requestSchema.safeParse(raw)
  if (!request.success) {
    await write(failure(raw, 'invalid_request', 'Worker request does not match protocol v1.', mapZodIssues(request.error.issues)), raw)
    return
  }
  let result: unknown
  try {
    result = await handle(request.data)
  } catch (error) {
    if (error instanceof OperationError) {
      await write(failure(raw, error.code, error.message, error.issues), raw)
    } else {
      console.error('Engine operation failed', request.data.operation, request.data.correlationId)
      await write(failure(raw, 'engine_failure', 'Engine operation failed.'), raw)
    }
    return
  }
  await write({ ...responseHeader(raw), ok: true, result }, raw)
}

async function run() {
  let parts: Buffer[] = []
  let length = 0
  let oversized = false
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    let start = 0
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start)
      const part = chunk.subarray(start, newline < 0 ? chunk.length : newline)
      length += part.length
      if (length > MAX_FRAME_BYTES) {
        oversized = true
        parts = []
      } else if (part.length) {
        parts.push(part)
      }
      if (newline < 0) break
      if (oversized) await write(failure(null, 'frame_too_large', 'Worker request exceeds the frame size limit.'), null)
      else await processFrame(Buffer.concat(parts, length))
      parts = []
      length = 0
      oversized = false
      start = newline + 1
    }
  }
}

run().catch(() => {
  console.error('Engine worker stopped after a pipe failure')
  process.exitCode = 1
})
