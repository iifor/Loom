import { expect, it } from 'vitest'
import {
  resolveCapabilityAgent,
  resolveCrossModelVerifier
} from './collaboration-capability-routing'

it('routes modeling to codex, ui to claude, and general/coordinator to gemini when all are available', () => {
  const available = ['claude', 'codex', 'gemini']
  expect(resolveCapabilityAgent('coordinator', available)).toEqual({
    capability: 'coordinator',
    agent: 'gemini',
    fallbackUsed: false
  })
  expect(resolveCapabilityAgent('modeling', available)).toEqual({
    capability: 'modeling',
    agent: 'codex',
    fallbackUsed: false
  })
  expect(resolveCapabilityAgent('ui', available)).toEqual({
    capability: 'ui',
    agent: 'claude',
    fallbackUsed: false
  })
})

it('falls back cleanly when preferred provider is unavailable and picks cross-model verifier', () => {
  expect(resolveCapabilityAgent('ui', ['codex', 'gemini'])).toEqual({
    capability: 'ui',
    agent: 'gemini',
    fallbackUsed: true
  })
  expect(resolveCrossModelVerifier(['claude', 'codex'], ['claude', 'codex', 'gemini'])).toBe(
    'gemini'
  )
  expect(resolveCrossModelVerifier(['claude'], ['claude', 'codex'])).toBe('codex')
  expect(resolveCrossModelVerifier(['claude'], ['claude'])).toBe('claude')
})
