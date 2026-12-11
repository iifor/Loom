import React from 'react'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { NewWorkspaceProjectOption } from '@/lib/workspace/creation/new-workspace-project-options'
import { NewWorkspaceComposerProjectSection } from '@/components/new-workspace/composer/NewWorkspaceComposerProjectSection'
import { SidebarHeaderActions } from '../../chrome/sidebar-header-actions'

const composerProjects: NewWorkspaceProjectOption[] = [
  {
    kind: 'project',
    id: 'orca',
    projectId: 'orca',
    displayName: 'orca',
    badgeColor: 'var(--muted-foreground)',
    detail: 'stablyai/orca'
  },
  {
    kind: 'project',
    id: 'platform-api',
    projectId: 'platform-api',
    displayName: 'platform-api',
    badgeColor: 'var(--muted-foreground)',
    detail: 'stablyai/platform-api'
  }
]

function SidebarHeaderFrame(): React.JSX.Element {
  return (
    <div className="min-h-[260px] rounded-xl border border-border bg-sidebar p-3">
      <div className="flex w-64 items-center justify-between rounded-lg border border-border/60 bg-background/40 px-2.5 py-1.5">
        <span className="text-xs font-semibold text-foreground">Workspaces</span>
        <SidebarHeaderActions onWorkspaceBoardMenuOpenChange={() => {}} />
      </div>
    </div>
  )
}

function ComposerFrame({
  projectOptions = composerProjects,
  selectedProjectId = 'orca'
}: {
  projectOptions?: NewWorkspaceProjectOption[]
  selectedProjectId?: string | null
} = {}): React.JSX.Element {
  return (
    <div className="min-h-[300px] space-y-4 rounded-xl border border-border bg-dialog-surface p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-foreground">New worktree</h2>
        <span className="rounded border border-border px-1.5 py-0.5 text-2xs text-muted-foreground">
          Esc
        </span>
      </div>
      <NewWorkspaceComposerProjectSection
        projectError={null}
        projectOptions={projectOptions}
        selectedProjectId={selectedProjectId}
        onProjectChange={() => {}}
        projectDescriptionId="fixture-composer-project-desc"
        onAddProject={() => {}}
        onAddProjectEntryRequest={() => {}}
        focusNameInput={() => {}}
      />
    </div>
  )
}

function openTriggerMenu(button: HTMLElement | null): void {
  button?.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerType: 'mouse'
    })
  )
}

export const sidebarMenu = defineFixture({
  width: 560,
  render: () => <SidebarHeaderFrame />,
  interact: async (frame) => {
    openTriggerMenu(frame.querySelector<HTMLButtonElement>('button[aria-label="Add project"]'))
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
})

export const composerMenu = defineFixture({
  width: 620,
  render: () => <ComposerFrame />,
  interact: async (frame) => {
    openTriggerMenu(frame.querySelector<HTMLButtonElement>('button[aria-label="Add project"]'))
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
})

async function waitForSelector(selector: string, timeoutMs = 2000): Promise<HTMLElement | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const el = document.querySelector<HTMLElement>(selector)
    if (el) {
      return el
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return null
}

async function openComboboxCascade(frame: HTMLElement): Promise<void> {
  frame.querySelector<HTMLInputElement>('[aria-label="Project"][role="combobox"]')?.focus()
  await waitForSelector('[role="option"]')
  const addProjectOption = Array.from(
    document.querySelectorAll<HTMLElement>('[role="option"]')
  ).find((option) => option.textContent?.includes('Add project'))
  addProjectOption?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
  addProjectOption?.click()
  await waitForSelector('[data-add-project-menu] [role="menuitem"]')
  await new Promise((resolve) => setTimeout(resolve, 60))
}

const manyComposerProjects: NewWorkspaceProjectOption[] = Array.from({ length: 24 }, (_, i) => ({
  kind: 'project',
  id: `project-${i + 1}`,
  projectId: `project-${i + 1}`,
  displayName: `project-${i + 1}`,
  badgeColor: 'var(--muted-foreground)',
  detail: `stablyai/project-${i + 1}`
}))

export const composerComboboxCascade = defineFixture({
  width: 680,
  render: () => <ComposerFrame />,
  interact: openComboboxCascade
})

export const composerComboboxNarrowCascade = defineFixture({
  width: 360,
  render: () => <ComposerFrame />,
  interact: openComboboxCascade
})

export const composerComboboxEmptyCascade = defineFixture({
  width: 680,
  render: () => <ComposerFrame projectOptions={[]} selectedProjectId={null} />,
  interact: openComboboxCascade
})

export const composerComboboxSingleCascade = defineFixture({
  width: 680,
  render: () => (
    <ComposerFrame projectOptions={composerProjects.slice(0, 1)} selectedProjectId="orca" />
  ),
  interact: openComboboxCascade
})

export const composerComboboxManyCascade = defineFixture({
  width: 680,
  render: () => (
    <ComposerFrame projectOptions={manyComposerProjects} selectedProjectId="project-1" />
  ),
  interact: openComboboxCascade
})
