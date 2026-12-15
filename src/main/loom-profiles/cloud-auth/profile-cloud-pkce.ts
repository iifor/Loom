import { createHash, randomBytes } from 'node:crypto'

function base64Url(buffer: Buffer): string {
  return buffer.toString('base64').replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function createCodeVerifier(): string {
  return base64Url(randomBytes(32))
}

function createCodeChallenge(verifier: string): string {
  return base64Url(createHash('sha256').update(verifier).digest())
}

/** The secret half (verifier) stays with the host that redeems the code; the rest goes into the link. */
export function createPkceSecrets(): {
  codeVerifier: string
  codeChallenge: string
  nonce: string
  state: string
} {
  const codeVerifier = createCodeVerifier()
  return {
    codeVerifier,
    codeChallenge: createCodeChallenge(codeVerifier),
    nonce: base64Url(randomBytes(32)),
    state: base64Url(randomBytes(32))
  }
}
