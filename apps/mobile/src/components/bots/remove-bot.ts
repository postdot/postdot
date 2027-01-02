import type { Dot } from '@postdot/core/bot-conversation'

import { isAuthenticationError } from '../../lib/api'
import { askBefore } from '../../lib/ask'
import { changeBot } from '../../lib/bots'
import type { useApp } from '../../lib/state'
import { showToast } from '../Toast'

/** Asks before a bot is removed, with what goes away with it. */
export function askToRemove(
    { say, t, connection, expireSession }: ReturnType<typeof useApp>,
    { id, name }: Pick<Dot, 'id' | 'name'>,
    onRemoved: () => void
): void {
    askBefore(
        {
            title: say('dot_remove_title', { name }),
            detail: say('dot_remove_description'),
            yes: say('dot_remove_button', { name }),
            no: t('common_cancel'),
        },
        () =>
            void changeBot(connection!, id, 'DELETE').then(onRemoved, caught => {
                if (isAuthenticationError(caught)) void expireSession()
                else showToast(say('dot_save_failed_label'))
            })
    )
}
