import { formatBotDeepLink, parseBotDeepLink, type BotDeepLink } from '../../shared/bot-deep-link'

export class DeepLinkState {
  private pendingBotLink: BotDeepLink | null = null

  accepts(url: string): boolean {
    return parseBotDeepLink(url) !== null
  }

  capture(argv: readonly string[], publish?: () => void): boolean {
    for (const value of argv.toReversed()) {
      const link = parseBotDeepLink(value)
      if (link) {
        this.pendingBotLink = link
        publish?.()
        return true
      }
    }
    return false
  }

  consumeBotLink(): BotDeepLink | null {
    const link = this.pendingBotLink
    this.pendingBotLink = null
    return link
  }

  drainArguments(): string[] {
    const bot = this.consumeBotLink()
    return bot ? [formatBotDeepLink(bot)] : []
  }
}
