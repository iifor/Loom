import React from 'react'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { Check } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import type { RunStep } from './run-view-model'

function StepMark({ step, index }: { step: RunStep; index: number }): React.JSX.Element {
  switch (step.state) {
    case 'done':
      return (
        <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-status-success text-background">
          <Check className="size-3" aria-hidden="true" />
        </span>
      )
    case 'active':
      return (
        <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full border border-status-info-border bg-status-info-background text-status-info">
          <span className="inline-flex text-status-info">
            <LoadingSpinner className="size-3" />
          </span>
        </span>
      )
    case 'wait':
      return (
        <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-status-warning text-3xs font-bold text-background">
          !
        </span>
      )
    case 'todo':
      return (
        <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full border border-border text-3xs text-muted-foreground">
          {index + 1}
        </span>
      )
  }
}

export function locateRunSection(element: HTMLElement | null): void {
  if (!element) {
    return
  }
  element.focus({ preventScroll: true })
  element.scrollIntoView({ block: 'nearest', behavior: motionSafeScrollBehavior() })
}

export function RunStepper({
  steps,
  actionFor
}: {
  steps: RunStep[]
  actionFor: (step: RunStep, index: number) => (() => void) | undefined
}): React.JSX.Element {
  return (
    <div className="@container">
      <ol className="flex items-start gap-0 @max-4xl:flex-wrap @max-4xl:gap-x-3 @max-4xl:gap-y-2">
        {steps.map((step, index) => {
          const action = actionFor(step, index)
          const current = step.state === 'active' || step.state === 'wait'
          const compact = current ? '' : '@max-4xl:sr-only'
          return (
            <li
              key={step.key}
              aria-current={current ? 'step' : undefined}
              title={step.label}
              className={cn(
                'flex min-w-0 flex-col gap-0.5 @max-4xl:flex-none',
                current ? 'flex-[2_1_0%]' : 'flex-1'
              )}
            >
              <button
                type="button"
                disabled={!action}
                onClick={action}
                className="flex min-w-0 flex-col gap-0.5 rounded-md text-left outline-none enabled:cursor-pointer enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex w-full items-center gap-1.5">
                  <StepMark step={step} index={index} />
                  <span
                    className={cn(
                      'min-w-0 truncate text-xs font-medium @max-4xl:whitespace-normal @max-4xl:wrap-anywhere',
                      step.state === 'active' && 'text-status-info',
                      step.state === 'wait' && 'text-status-warning-text',
                      step.state === 'todo' && 'text-muted-foreground'
                    )}
                  >
                    {step.label}
                  </span>
                  {index < steps.length - 1 ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        'mx-2 h-px flex-1 @max-4xl:hidden',
                        step.state === 'done' ? 'bg-status-success/45' : 'bg-border'
                      )}
                    />
                  ) : null}
                </span>
                <span
                  className={cn(
                    'max-w-full truncate pl-6 text-2xs',
                    compact,
                    step.state === 'active' && 'text-status-info/80',
                    step.state === 'wait' && 'text-status-warning-text',
                    step.state !== 'active' && step.state !== 'wait' && 'text-muted-foreground'
                  )}
                >
                  {step.detail}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
