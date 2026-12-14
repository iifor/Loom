import type { SkillInstallDestination } from '../../../shared/skills/installation/skill-install-contract'
import type { LoomRuntimeService } from '../../runtime/loom-runtime'

export async function classifySkillCloudInstallTarget(
  runtime: LoomRuntimeService,
  input: { environmentId?: string; destination: SkillInstallDestination }
): Promise<'local' | 'remote'> {
  return input.environmentId || (await runtime.skillInstallDestinationUsesSsh(input.destination))
    ? 'remote'
    : 'local'
}
