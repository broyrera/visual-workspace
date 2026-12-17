import { randomUuidV4 } from '@visual-workspace/document-engine/domain/crypto-compat'
export * from '@visual-workspace/document-engine/domain/crypto-compat'

export function installCryptoCompat(): void {
  const c = globalThis.crypto as (Crypto & { randomUUID?: () => string }) | undefined
  if (c && typeof c.randomUUID !== 'function') {
    Object.defineProperty(c, 'randomUUID', {
      value: randomUuidV4,
      configurable: true,
      writable: true,
    })
  }
}
