import { describe, expect, it } from 'vitest'
import { getSettingsSearchTitleMatchRanges } from './settings-search-results'
import { SETTINGS_SEARCH_QUERY_MAX_BYTES } from '../search/settings-search'

describe('getSettingsSearchTitleMatchRanges', () => {
  it('maps diacritic, NFD, Hangul, Kana, and surrogate-pair title ranges accurately', () => {
    const precomposed = 'Yapay zekâ kredileri'
    expect(getSettingsSearchTitleMatchRanges(precomposed, 'zeka')).toEqual([{ start: 6, end: 10 }])

    const decomposed = 'Yapay zeka\u0302 kredileri'
    const decomposedRanges = getSettingsSearchTitleMatchRanges(decomposed, 'zeka')
    expect(decomposedRanges).toEqual([{ start: 6, end: 11 }])
    expect(decomposed.slice(decomposedRanges[0].start, decomposedRanges[0].end)).toBe('zeka\u0302')

    expect(getSettingsSearchTitleMatchRanges('İmleç Opaklığı', 'imlec')).toEqual([
      { start: 0, end: 5 }
    ])

    const nfdHangul = '회의록'.normalize('NFD')
    const hangulRanges = getSettingsSearchTitleMatchRanges(nfdHangul, '회의')
    expect(hangulRanges).toEqual([{ start: 0, end: 4 }])
    expect(nfdHangul.slice(hangulRanges[0].start, hangulRanges[0].end)).toBe(
      '회의'.normalize('NFD')
    )

    const nfdKana = 'が'.normalize('NFD')
    expect(getSettingsSearchTitleMatchRanges(nfdKana, 'が')).toEqual([{ start: 0, end: 2 }])

    const emojiTitle = '🚀 Café'
    const emojiRanges = getSettingsSearchTitleMatchRanges(emojiTitle, 'cafe')
    expect(emojiRanges).toEqual([{ start: 3, end: 7 }])
    expect(emojiTitle.slice(emojiRanges[0].start, emojiRanges[0].end)).toBe('Café')

    expect(getSettingsSearchTitleMatchRanges('GitHub Copilot 用量', '用量')).toEqual([
      { start: 15, end: 17 }
    ])
    expect(getSettingsSearchTitleMatchRanges('アカウント残高', '残高')).toEqual([
      { start: 5, end: 7 }
    ])
    expect(getSettingsSearchTitleMatchRanges('계정 및 사용량', '사용량')).toEqual([
      { start: 5, end: 8 }
    ])
    expect(getSettingsSearchTitleMatchRanges('Показать ещё', 'еще')).toEqual([
      { start: 9, end: 12 }
    ])
    expect(getSettingsSearchTitleMatchRanges('Настройки прокси', 'настроики')).toEqual([
      { start: 0, end: 9 }
    ])

    expect(
      getSettingsSearchTitleMatchRanges('General', 'a'.repeat(SETTINGS_SEARCH_QUERY_MAX_BYTES + 1))
    ).toEqual([])
  })
})
