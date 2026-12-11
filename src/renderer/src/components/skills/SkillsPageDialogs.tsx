import { SkillInstallDialog } from './installation/SkillInstallDialog'
import { SkillInstallManagementDialog } from './installation/SkillInstallManagementDialog'

export function SkillsPageDialogs({
  installLink,
  installOpen,
  managementOpen,
  onInstallOpenChange,
  onManagementOpenChange
}: {
  installLink: string
  installOpen: boolean
  managementOpen: boolean
  onInstallOpenChange: (open: boolean) => void
  onManagementOpenChange: (open: boolean) => void
}): React.JSX.Element {
  return (
    <>
      <SkillInstallDialog
        key={installLink || 'manual-install'}
        open={installOpen}
        initialLink={installLink}
        onOpenChange={onInstallOpenChange}
      />
      <SkillInstallManagementDialog open={managementOpen} onOpenChange={onManagementOpenChange} />
    </>
  )
}
