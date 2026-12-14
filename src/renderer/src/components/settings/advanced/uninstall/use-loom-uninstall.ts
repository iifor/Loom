import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  LoomUninstallFinishAction,
  LoomUninstallPlan,
  LoomUninstallRunStepArgs,
  LoomUninstallStep
} from '../../../../../../shared/uninstall/loom-uninstall-types'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import {
  markLoomUninstallStepFailed,
  mergeLoomUninstallStepResult,
  runLoomUninstallSteps,
  shouldRemoveHookScriptsAfterAgentRetry
} from './loom-uninstall-plan-state'

export type LoomUninstallPhase = 'idle' | 'running' | 'done'

export type LoomUninstallModel = {
  plan: LoomUninstallPlan | null
  loadFailed: boolean
  phase: LoomUninstallPhase
  runningStep: LoomUninstallStep | null
  /** `step` or `step:id` keys with a retry in flight. */
  retrying: ReadonlySet<string>
  start: () => void
  retry: (args: LoomUninstallRunStepArgs) => void
  reload: () => void
  finish: (action: LoomUninstallFinishAction) => void
}

export function loomUninstallRetryKey(step: LoomUninstallStep, id?: string): string {
  return id ? `${step}:${id}` : step
}

const failureDetail = (): string =>
  translate('settings.uninstall.stepFailed', 'Loom could not finish this step.')

/** Loads the plan on mount (the collapsed summary names every part) and drives the step runner. */
export function useLoomUninstall(): LoomUninstallModel {
  const mountedRef = useMountedRef()
  const [plan, setPlan] = useState<LoomUninstallPlan | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [phase, setPhase] = useState<LoomUninstallPhase>('idle')
  const [runningStep, setRunningStep] = useState<LoomUninstallStep | null>(null)
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(() => new Set())
  const planRef = useRef<LoomUninstallPlan | null>(null)

  const applyPlan = useCallback((next: LoomUninstallPlan): void => {
    planRef.current = next
    setPlan(next)
  }, [])

  const reload = useCallback((): void => {
    setLoadFailed(false)
    window.api.loomUninstall.getPlan().then(
      (next) => {
        if (mountedRef.current) {
          applyPlan(next)
        }
      },
      (error) => {
        console.error('[uninstall] failed to read the uninstall plan:', error)
        if (mountedRef.current) {
          setLoadFailed(true)
        }
      }
    )
  }, [applyPlan, mountedRef])

  useEffect(() => {
    reload()
  }, [reload])

  const start = useCallback((): void => {
    const initial = planRef.current
    if (!initial || phase !== 'idle') {
      return
    }
    setPhase('running')
    void runLoomUninstallSteps(
      initial,
      (args) => window.api.loomUninstall.runStep(args),
      failureDetail(),
      (next, step) => {
        if (mountedRef.current) {
          applyPlan(next)
          setRunningStep(step)
        }
      }
    ).then(() => {
      if (mountedRef.current) {
        setPhase('done')
      }
    })
  }, [applyPlan, mountedRef, phase])

  const retry = useCallback(
    (args: LoomUninstallRunStepArgs): void => {
      const run = (stepArgs: LoomUninstallRunStepArgs): void => {
        const keys = stepArgs.only?.map((id) => loomUninstallRetryKey(stepArgs.step, id)) ?? [
          loomUninstallRetryKey(stepArgs.step)
        ]
        setRetrying((prev) => new Set([...prev, ...keys]))
        const fold = (update: (current: LoomUninstallPlan) => LoomUninstallPlan): void => {
          if (mountedRef.current && planRef.current) {
            // Into the latest plan, since retries can finish out of order.
            applyPlan(update(planRef.current))
          }
        }
        window.api.loomUninstall
          .runStep(stepArgs)
          .then(
            (next) => {
              fold((current) => mergeLoomUninstallStepResult(current, next, stepArgs))
              // The run kept the scripts for the agent that failed; now nothing uses them.
              if (
                stepArgs.step === 'agent-hooks' &&
                mountedRef.current &&
                planRef.current &&
                shouldRemoveHookScriptsAfterAgentRetry(planRef.current)
              ) {
                run({ step: 'hook-scripts' })
              }
            },
            (error) => {
              console.error(`[uninstall] retry of ${stepArgs.step} failed:`, error)
              fold((current) => markLoomUninstallStepFailed(current, stepArgs, failureDetail()))
            }
          )
          .finally(() => {
            if (mountedRef.current) {
              setRetrying((prev) => new Set([...prev].filter((key) => !keys.includes(key))))
            }
          })
      }
      run(args)
    },
    [applyPlan, mountedRef]
  )

  const finish = useCallback((action: LoomUninstallFinishAction): void => {
    window.api.loomUninstall.finish(action).catch((error) => {
      console.error(`[uninstall] finish(${action}) failed:`, error)
      toast.error(translate('settings.uninstall.finishFailed', 'Loom could not do that.'))
    })
  }, [])

  return { plan, loadFailed, phase, runningStep, retrying, start, retry, reload, finish }
}
