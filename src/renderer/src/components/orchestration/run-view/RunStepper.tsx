import React from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import type { RunStep } from './run-view-model'

function StepMark({ step, index }: { step: RunStep; index: number }): React.JSX.Element {
  switch (step.state) {
    case 'done':
      return (
        <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-foreground text-background">
          <Check className="size-3" aria-hidden="true" />
        </span>
      )
    case 'active':
      return <LoadingSpinner className="size-[18px]" />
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

export function RunStepper({ steps }: { steps: RunStep[] }): React.JSX.Element {
  return (
    <ol className="flex items-start gap-0">
      {steps.map((step, index) => (
        <li
          key={step.key}
          aria-current={step.state === 'active' || step.state === 'wait' ? 'step' : undefined}
          className="flex min-w-0 flex-1 flex-col gap-1"
        >
          <div className="flex items-center gap-2">
            <StepMark step={step} index={index} />
            <span
              className={cn(
                'text-sm font-medium whitespace-nowrap',
                step.state === 'todo' && 'text-muted-foreground'
              )}
            >
              {step.label}
            </span>
            {index < steps.length - 1 ? (
              <span
                aria-hidden="true"
                className={cn(
                  'mx-2 h-px flex-1',
                  step.state === 'done' ? 'bg-foreground' : 'bg-border'
                )}
              />
            ) : null}
          </div>
          <span
            className={cn(
              'truncate pl-[26px] text-xs',
              step.state === 'wait' ? 'text-status-warning-text' : 'text-muted-foreground'
            )}
          >
            {step.detail}
          </span>
        </li>
      ))}
    </ol>
  )
}
