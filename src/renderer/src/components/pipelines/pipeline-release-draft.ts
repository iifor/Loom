import type { PipelineReleaseConfig } from '../../../../shared/pipelines/pipeline-release'

type Step = { id: string; params: Record<string, string> }

export type PipelineReleaseDraft = {
  on: boolean
  /** No id leaves only Loom's own checks. */
  check: Step
  deploy: Step
  verify: 'none' | 'browser' | 'capability'
  verifyStep: Step
  url: string
  steps: string
}

const noStep: Step = { id: '', params: {} }

export function pipelineReleaseDraft(config: PipelineReleaseConfig | null): PipelineReleaseDraft {
  const step = (from: PipelineReleaseConfig['check']): Step =>
    from ? { id: from.capabilityId, params: from.params } : noStep
  const verify = config?.verify ?? null
  return {
    on: config !== null,
    check: step(config?.check ?? null),
    deploy: step(config?.deploy ?? null),
    verify: verify?.kind ?? 'none',
    verifyStep: step(verify?.kind === 'capability' ? verify : null),
    url: verify?.kind === 'browser' ? verify.url : '',
    steps: verify?.kind === 'browser' ? verify.steps : ''
  }
}

const configStep = ({ id, params }: Step) => ({ capabilityId: id, params })

/** Undefined while something it needs is missing. */
export function pipelineReleaseConfigOf(
  draft: PipelineReleaseDraft
): PipelineReleaseConfig | null | undefined {
  if (!draft.on) {
    return null
  }
  const { check, deploy, verify, verifyStep } = draft
  const url = draft.url.trim()
  const steps = draft.steps.trim()
  if (
    !deploy.id ||
    (verify === 'capability' && !verifyStep.id) ||
    (verify === 'browser' && (!/^https?:\/\/[^/]/i.test(url) || !URL.canParse(url) || !steps))
  ) {
    return undefined
  }
  return {
    check: check.id ? configStep(check) : null,
    deploy: configStep(deploy),
    verify:
      verify === 'none'
        ? null
        : verify === 'browser'
          ? { kind: 'browser', url, steps }
          : { kind: 'capability', ...configStep(verifyStep) }
  }
}
