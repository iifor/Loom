import { defineFixture } from '../../../component-fixtures/component-fixture'
import { CollaborationPreRunView } from './CollaborationPreRunView'

export const waiting = defineFixture({
  width: 980,
  render: () => (
    <div className="h-[640px]">
      <CollaborationPreRunView
        flow={{
          id: 'frontend',
          name: 'Frontend change',
          description: '',
          coordination: '',
          stages: ['Approach review', 'Implement', 'Test'].map((name) => ({
            id: name,
            name,
            agent: 'coordinator',
            fallback: 'coordinator',
            instructions: '',
            doneCriteria: '',
            sendBackTo: null,
            maxSendBacks: 2
          }))
        }}
        stages={[
          { key: 'intake', name: 'Confirm request', agent: 'This chat', fixed: true },
          { key: 'plan', name: 'Split and confirm plan', agent: 'This chat', fixed: true },
          {
            key: 'design',
            name: 'Approach review',
            agent: 'This chat',
            instructions:
              'List the components and style files to change and which existing components are reused.',
            doneCriteria: 'The approach names every changed file'
          },
          {
            key: 'implement',
            name: 'Implement',
            agent: 'Codex',
            instructions: 'Change only what the task needs and follow the repository rules.',
            doneCriteria: 'Checks pass and the changed files are reported'
          },
          {
            key: 'test',
            name: 'Test',
            agent: 'This chat',
            note: 'Antigravity is not installed, so this chat does it',
            instructions:
              'Independently verify the same changes against each acceptance criterion and attach evidence.',
            doneCriteria: 'Every acceptance criterion has evidence',
            sendBack: 'On failure: send "Implement" back, at most 2 times'
          },
          { key: 'accept', name: 'Accept', agent: 'This chat', fixed: true }
        ]}
      />
    </div>
  )
})
