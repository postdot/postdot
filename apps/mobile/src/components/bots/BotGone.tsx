import type { DotList } from '@postdot/core/bot-conversation'
import { useRouter } from 'expo-router'
import { View } from 'react-native'

import { newBotLabel } from '../../lib/bots'
import { useApp } from '../../lib/state'
import type { CachedQuery } from '../../lib/use-query'
import { Page } from '../PageState'
import { ActionButton } from '../primitives/ActionButton'
import { EmptyState } from '../ui'

/** The bot is being read, was removed, or belongs to somebody else. */
export function BotGone({
    list,
    onClose,
}: {
    readonly list: CachedQuery<DotList | null>
    readonly onClose: () => void
}) {
    const { say } = useApp()
    const router = useRouter()
    return (
        <Page
            title=""
            onClose={onClose}
            // Null is an answer too: this server has no bots.
            query={{ ...list, data: list.data === null ? { dots: [] } : list.data }}>
            {() => (
                <View style={{ gap: 16, alignItems: 'center' }}>
                    <EmptyState icon="chat" title={say('dot_missing_title')} />
                    {list.data === null ? null : (
                        <ActionButton
                            label={newBotLabel(say)}
                            onPress={() => router.replace('/bots/new')}
                        />
                    )}
                </View>
            )}
        </Page>
    )
}
