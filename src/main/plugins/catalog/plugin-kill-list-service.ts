import {
  findKilledPlugin,
  type PluginKillList,
  type PluginKillListEntry
} from '../../../shared/plugins/catalog/plugin-kill-list'
import { PluginKillListStore } from './plugin-kill-list-store'
export class PluginKillListService {
  private readonly store: PluginKillListStore
  private currentList: PluginKillList | null = null
  constructor(options: { pluginsDataDir: string }) {
    this.store = new PluginKillListStore(options.pluginsDataDir)
  }

  async initialize(): Promise<void> {
    try {
      this.currentList = await this.store.read()
    } catch (error) {
      console.warn('[plugins] retaining last known plugin safety list:', error)
    }
  }

  find(pluginKey: string): PluginKillListEntry | null {
    return this.currentList ? findKilledPlugin(this.currentList, pluginKey) : null
  }

  reason(pluginKey: string): string | null {
    return this.find(pluginKey)?.reason ?? null
  }
}
