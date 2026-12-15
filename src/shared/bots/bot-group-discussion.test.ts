import { describe, expect, it } from 'vitest'
import {
  botGroupModeratedLine,
  endsBotGroupDiscussion,
  nextBotGroupModeratedStep,
  type BotGroupModeratedLine
} from './bot-group-discussion'

/** Runs a moderated discussion from the moderator's opening until it pauses; returns who spoke. */
function run(options: {
  order: string[]
  rounds: number
  maySpeak?: (id: string) => boolean
  endsOn?: number
}): { speakers: string[]; pause: unknown } {
  const maySpeak = options.maySpeak ?? (() => true)
  let last: BotGroupModeratedLine = botGroupModeratedLine({}, 'mod', 'mod')
  const speakers = ['mod:open']
  for (let guard = 0; guard < 50; guard++) {
    const step = nextBotGroupModeratedStep({
      order: options.order,
      moderatorId: 'mod',
      last,
      ended: options.endsOn === speakers.length,
      rounds: options.rounds,
      maySpeak
    })
    if (step.kind !== 'speak') {
      return { speakers, pause: step }
    }
    speakers.push(step.moderation ? `mod:${step.moderation}` : step.botId)
    last = {
      botId: step.botId,
      ...(step.moderation ? { moderation: step.moderation } : {}),
      spoken: step.spoken,
      roundSpoken: step.roundSpoken
    }
  }
  throw new Error('discussion never paused')
}

describe('nextBotGroupModeratedStep', () => {
  it('opens, sums up each round, closes at the round limit and never lets the moderator debate', () => {
    expect(run({ order: ['a', 'mod', 'b', 'c'], rounds: 2 })).toEqual({
      speakers: ['mod:open', 'a', 'b', 'c', 'mod:round', 'a', 'b', 'c', 'mod:close'],
      pause: { kind: 'pause', rounds: 2, ended: false }
    })
  })

  it('skips members who may not speak and pauses when the moderator ends the discussion', () => {
    expect(
      run({ order: ['a', 'b', 'c', 'mod'], rounds: 0, maySpeak: (id) => id !== 'b', endsOn: 4 })
    ).toEqual({
      speakers: ['mod:open', 'a', 'c', 'mod:round'],
      pause: { kind: 'pause', rounds: 1, ended: true }
    })
  })
})

describe('endsBotGroupDiscussion', () => {
  it('reads only a last line that is the end line', () => {
    expect(endsBotGroupDiscussion('Summary…\n\n**END DISCUSSION**\n')).toBe(true)
    expect(endsBotGroupDiscussion('总结\n讨论结束。')).toBe(true)
    expect(endsBotGroupDiscussion('We should not END DISCUSSION yet.')).toBe(false)
  })
})
