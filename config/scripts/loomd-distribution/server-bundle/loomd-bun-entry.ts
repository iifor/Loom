import process from 'node:process'
import {
  isLoomInternalChildName,
  LOOM_INTERNAL_CHILD_FLAG
} from '../../../../src/shared/runtime/loomd-internal-child'

async function bootLoomdBunBinary(): Promise<void> {
  if (process.argv[2] === LOOM_INTERNAL_CHILD_FLAG) {
    const childName = process.argv[3] ?? ''
    const remainingArgs = process.argv.slice(4)
    if (!isLoomInternalChildName(childName)) {
      process.stderr.write(`Unknown internal Loom child target: ${childName}\n`)
      process.exit(1)
    }
    if (childName === 'cli') {
      process.argv = [process.argv[0] ?? process.execPath, process.execPath, ...remainingArgs]
      const cliCwd =
        typeof process.env.LOOM_CLI_CWD === 'string' && process.env.LOOM_CLI_CWD.length > 0
          ? process.env.LOOM_CLI_CWD
          : process.cwd()
      if (remainingArgs[0] === 'mcp' && remainingArgs[1] === 'stdio-bridge') {
        const { main } = await import('../../../../src/cli/index')
        await main(remainingArgs, cliCwd)
      } else {
        await import('../../../../src/cli/runtime/app-launch/packaged-cli-interpreter')
        const { runCliExecutable } = await import('../../../../src/cli/cli-main')
        await runCliExecutable(remainingArgs, cliCwd)
      }
      return
    }
    const { dispatchLoomdInternalMainChild } = await import('./loomd-internal-child-dispatch')
    await dispatchLoomdInternalMainChild(childName, remainingArgs)
    return
  }

  await import('../../../../src/main/loomd/main')
}

void bootLoomdBunBinary().catch((error: unknown) => {
  console.error('[loomd-bun] Fatal startup error:', error)
  process.exit(1)
})
