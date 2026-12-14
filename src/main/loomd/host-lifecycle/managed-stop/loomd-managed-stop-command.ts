// Exit 0 means JSON was printed; read its outcome. Exit 64 is invalid input, 1 is failure without exit proof.
import {
  LOOMD_CANCEL_MANAGED_STOP_FLAG,
  LOOMD_COMPLETE_MANAGED_STOP_FLAG,
  LOOMD_MANAGED_STOP_REQUEST_FILE_FLAG,
  LoomdManagedStopRequestSchema,
  type LoomdManagedStopCancellation,
  type LoomdManagedStopCompletion,
  type LoomdManagedStopRequest
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'
import { cancelLoomdManagedStop } from './loomd-managed-stop-cancellation'
import { readLoomdCompletedStopReceipt } from './loomd-completed-stop-receipt'
import { readLoomdManagedStopRequest } from './loomd-managed-stop-request'
import { ZodError } from 'zod'
import {
  completeLoomdManagedStop,
  type LoomdManagedStopCompletionOptions
} from './loomd-managed-stop-completion'

export async function runLoomdManagedStopCommand(
  argv: readonly string[],
  options: LoomdManagedStopCompletionOptions = {}
): Promise<LoomdManagedStopCompletion> {
  const request = parseRequestArgument(argv, LOOMD_COMPLETE_MANAGED_STOP_FLAG)
  const verdict = await completeLoomdManagedStop(request, options)
  const retirement =
    verdict === 'exited' && request.retireIdleDaemon
      ? readLoomdCompletedStopReceipt(request)?.retirement
      : undefined
  const completion: LoomdManagedStopCompletion = {
    ...request,
    kind: 'loomd_managed_stop_completion',
    verdict,
    receiptPersisted: verdict === 'exited',
    ...(retirement ? { retirement } : {})
  }
  process.stdout.write(`${JSON.stringify(completion)}\n`)
  return completion
}

export function runLoomdManagedStopCancelCommand(
  argv: readonly string[]
): LoomdManagedStopCancellation {
  const request = parseRequestArgument(argv, LOOMD_CANCEL_MANAGED_STOP_FLAG)
  const cancellation: LoomdManagedStopCancellation = {
    ...request,
    kind: 'loomd_managed_stop_cancellation',
    outcome: cancelLoomdManagedStop(request)
  }
  process.stdout.write(`${JSON.stringify(cancellation)}\n`)
  return cancellation
}

function parseRequestArgument(argv: readonly string[], flag: string): LoomdManagedStopRequest {
  if (argv[0] !== flag) {
    throw new Error('loomd_managed_stop_invalid_arguments')
  }
  if (argv[1] === LOOMD_MANAGED_STOP_REQUEST_FILE_FLAG) {
    if (argv.length !== 3 || !argv[2]) {
      throw new Error('loomd_managed_stop_invalid_arguments')
    }
    return readLoomdManagedStopRequest(argv[2])
  }
  if (argv.length !== 2 || !argv[1]) {
    throw new Error('loomd_managed_stop_invalid_arguments')
  }
  return LoomdManagedStopRequestSchema.parse(JSON.parse(argv[1]))
}

export const LOOMD_MANAGED_STOP_EXIT_VERDICT = 0
export const LOOMD_MANAGED_STOP_EXIT_FAILED = 1
export const LOOMD_MANAGED_STOP_EXIT_USAGE = 64

export async function runLoomdManagedStopCommandAndExit(argv: readonly string[]): Promise<void> {
  let code = LOOMD_MANAGED_STOP_EXIT_VERDICT
  try {
    if (argv[0] === LOOMD_CANCEL_MANAGED_STOP_FLAG) {
      runLoomdManagedStopCancelCommand(argv)
    } else {
      await runLoomdManagedStopCommand(argv)
    }
  } catch (error) {
    console.error('loomd: managed stop failed:', error)
    code =
      error instanceof ZodError ||
      error instanceof SyntaxError ||
      (error instanceof Error && error.message === 'loomd_managed_stop_invalid_arguments')
        ? LOOMD_MANAGED_STOP_EXIT_USAGE
        : LOOMD_MANAGED_STOP_EXIT_FAILED
  }
  // Drain stdout before exit: callers read the result to EOF.
  process.stdout.write('', () => process.exit(code))
}
