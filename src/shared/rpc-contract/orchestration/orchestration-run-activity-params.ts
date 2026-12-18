import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalFiniteNumber, OptionalString, requiredString } from '../rpc-param-primitives'

export const DispatchListParams = lazyZodSchema(() =>
  z.object({
    run: OptionalString,
    callerTerminalHandle: OptionalString
  })
)

export const QuestionListParams = lazyZodSchema(() =>
  z.object({
    run: OptionalString,
    status: z.enum(['pending', 'answered', 'closed']).optional(),
    callerTerminalHandle: OptionalString
  })
)

export const RunMessagesParams = lazyZodSchema(() =>
  z.object({
    run: OptionalString,
    /** Exclusive `sequence` cursor: the previous page's `nextAfter`. */
    after: OptionalFiniteNumber,
    limit: OptionalFiniteNumber,
    callerTerminalHandle: OptionalString
  })
)

export const RunActivitySubscribeParams = lazyZodSchema(() =>
  z.object({
    run: OptionalString,
    callerTerminalHandle: OptionalString
  })
)

/** A structured chat's Loom session id; the view finds the Run that chat coordinates. */
export const CoordinatorSessionRunParams = lazyZodSchema(() =>
  z.object({
    session: requiredString('Missing --session')
  })
)

/** A Run's id; the view finds the chat that coordinates it, to answer there from history. */
export const RunCoordinatorSessionParams = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing --id')
  })
)
