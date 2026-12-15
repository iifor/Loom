import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalPositiveInt, OptionalString, requiredString } from '../rpc-param-primitives'

export const TaskSendBackParams = lazyZodSchema(() =>
  z.object({
    task: requiredString('Missing --task'),
    to: requiredString('Missing --to'),
    reason: requiredString('Missing --reason'),
    maxRounds: OptionalPositiveInt,
    run: OptionalString,
    callerTerminalHandle: OptionalString
  })
)
