import { expect, it } from 'vitest'
import {
  formatCapabilityRoutingPromptSection,
  normalizeCollaborationCapabilityOverrides,
  normalizeCustomCollaborationCapabilities,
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

it('normalizes legacy string targets, model-level overrides, and custom capabilities in prompts', () => {
  const normalized = normalizeCollaborationCapabilityOverrides({
    modeling: 'codex',
    ui: { agent: 'claude', model: 'claude-opus-4-7' }
  })
  expect(normalized).toEqual({
    modeling: { agent: 'codex' },
    ui: { agent: 'claude', model: 'claude-opus-4-7' }
  })

  const custom = normalizeCustomCollaborationCapabilities([
    {
      id: 'cap-image',
      label: '图片与视觉素材',
      description: '海报与插画生成',
      agent: 'gemini',
      model: 'gemini-3-pro'
    }
  ])
  expect(custom).toHaveLength(1)

  const prompt = formatCapabilityRoutingPromptSection(
    ['claude', 'codex', 'gemini'],
    (id) => id.toUpperCase(),
    normalized,
    custom
  )
  expect(prompt).toContain('CLAUDE (claude, model: claude-opus-4-7)')
  expect(prompt).toContain('图片与视觉素材 (海报与插画生成): GEMINI (gemini, model: gemini-3-pro)')
})
