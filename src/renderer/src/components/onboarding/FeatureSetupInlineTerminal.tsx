// COMPAT(wsl-bridge): removed when WSL runs as an loomd host.
import { useCallback } from 'react'

import { notifyInstalledAgentSkillsChanged } from '@/hooks/skills/discovery/installed-agent-skill-discovery'
import { useActiveProjectSkillRuntime } from '@/hooks/skills/runtime/useActiveProjectSkillRuntime'
import {
  buildSkillCommandForRuntime,
  buildSkillSetupTerminalCommand
} from '../../lib/skills/runtime/skill-runtime-command'
import { OnboardingInlineCommandTerminal } from './OnboardingInlineCommandTerminal'
import {
  getOnboardingFeatureSetupAgentRuntime,
  type OnboardingFeatureSetupRuntimeContext
} from './onboarding-feature-setup-runtime'
import type { OnboardingFeatureSetupSelection } from './onboarding-feature-setup'
import { useTranslate } from '@/i18n/use-translate'

type FeatureSetupInlineTerminalProps = {
  command: string
  runtimeContext?: OnboardingFeatureSetupRuntimeContext
  selection: OnboardingFeatureSetupSelection
}

export function FeatureSetupInlineTerminal({
  command,
  runtimeContext
}: FeatureSetupInlineTerminalProps): React.JSX.Element {
  const t = useTranslate()
  const activeSkillRuntime = useActiveProjectSkillRuntime()
  const setupRuntime = runtimeContext ?? activeSkillRuntime
  const agentRuntime = getOnboardingFeatureSetupAgentRuntime(setupRuntime)
  const copiedCommand = buildSkillCommandForRuntime(command, agentRuntime)
  const prepareCommandForShell = useCallback(
    (terminalCommand: string, effectiveShell: string | undefined) =>
      buildSkillSetupTerminalCommand(terminalCommand, effectiveShell, agentRuntime),
    [agentRuntime]
  )

  return (
    <OnboardingInlineCommandTerminal
      command={copiedCommand}
      prepareCommandForShell={prepareCommandForShell}
      shellOverride={setupRuntime.terminalShellOverride}
      forceHostRuntime={Boolean(setupRuntime.installDisabledReason)}
      title={t('auto.components.onboarding.FeatureSetupInlineTerminal.c767ab7061', 'Skill setup')}
      ariaLabel={t(
        'auto.components.onboarding.FeatureSetupInlineTerminal.47fc6cc6dc',
        'Skill setup command'
      )}
      description={t(
        'auto.components.onboarding.FeatureSetupInlineTerminal.789b59936e',
        'Press Enter to run the command and confirm npx if asked. You can also set this up later in Settings.'
      )}
      terminalHeightPx={180}
      terminalTopMarginPx={16}
      autoScrollIntoView={false}
      onTerminalExit={notifyInstalledAgentSkillsChanged}
    />
  )
}
