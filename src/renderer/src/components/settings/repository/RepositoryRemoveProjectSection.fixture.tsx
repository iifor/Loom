import type { ProjectHostSetup } from '../../../../../shared/project/project-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { RepositoryRemoveProjectSection } from './RepositoryRemoveProjectSection'

const repo: Repo = {
  id: 'repo-1',
  path: '/Users/dev/loom',
  displayName: 'loom',
  badgeColor: '#3b82f6',
  addedAt: 0
}

function setup(id: string, hostId: ProjectHostSetup['hostId'], path: string): ProjectHostSetup {
  return {
    id,
    projectId: 'project-1',
    hostId,
    repoId: `repo-${id}`,
    path,
    displayName: 'loom',
    setupState: 'ready',
    setupMethod: 'imported-existing-folder',
    createdAt: 0,
    updatedAt: 0
  }
}

const setups = [
  setup('a', 'local', '/Users/dev/loom'),
  setup('b', 'local', '/Users/dev/loom/workspaces/loom'),
  setup('c', 'ssh:openclaw', '/home/dev/loom')
]

const entry = { title: 'Remove project', description: '', keywords: ['remove'] }

export const collapsed = defineFixture({
  width: 720,
  render: () => (
    <RepositoryRemoveProjectSection
      repo={repo}
      setups={setups}
      removalScope="project"
      searchEntry={entry}
      forceVisible
      removeProject={() => {}}
    />
  )
})

export const expanded = defineFixture({
  ...collapsed,
  interact: (frame) => {
    frame.querySelector<HTMLElement>('[data-slot="collapsible-trigger"]')?.click()
  }
})

export const confirmDialog = defineFixture({
  ...collapsed,
  interact: (frame) => {
    ;[...frame.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Remove…'))
      ?.click()
  }
})
