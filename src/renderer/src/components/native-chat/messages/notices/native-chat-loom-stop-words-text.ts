import { translate } from '@/i18n/i18n'
import {
  NATIVE_CHAT_LOOM_STOP_COPY as COPY,
  type NativeChatLoomStopCopyId,
  type NativeChatLoomStopSay
} from '../../../../../../shared/native-chat/transcript/continuation/native-chat-loom-stop-words'

const PIECES: Record<NativeChatLoomStopCopyId, (machine: string | undefined) => string> = {
  update: (machine) =>
    translate('components.native-chat.notices.loomStopUpdate', COPY.update, { machine }),
  quit: (machine) =>
    translate('components.native-chat.notices.loomStopQuit', COPY.quit, { machine }),
  crash: (machine) =>
    translate('components.native-chat.notices.loomStopCrash', COPY.crash, { machine }),
  reboot: (machine) =>
    translate('components.native-chat.notices.loomStopReboot', COPY.reboot, { machine }),
  rebootUnnamed: () =>
    translate('components.native-chat.notices.loomStopRebootUnnamed', COPY.rebootUnnamed),
  remote: (machine) =>
    translate('components.native-chat.notices.loomStopRemote', COPY.remote, { machine }),
  canContinue: () =>
    translate('components.native-chat.notices.loomStopCanContinue', COPY.canContinue),
  unnamedServer: () =>
    translate('components.native-chat.notices.loomStopUnnamedServer', COPY.unnamedServer)
}

export const sayNativeChatLoomStopTranslated: NativeChatLoomStopSay = (id, machine) =>
  PIECES[id](machine)
