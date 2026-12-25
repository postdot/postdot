import { FlatList, RefreshControl, Text } from 'react-native'

import { Page } from '../components/PageState'
import { Menu } from '../components/primitives/Menu'
import { useProjectChange } from '../components/project/use-project-change'
import { EmptyState, MutedText } from '../components/ui'
import { formatDateTime } from '../lib/dates'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import {
    deliveryLabels,
    eventLabel,
    listDeliveries,
    sendAgain,
    webhookRefusal,
} from '../lib/webhooks'

/** What was sent to one address, newest first, and what it answered. A press sends it again. */
export function WebhookDeliveriesScreen({
    webhookId,
    onClose,
}: {
    readonly webhookId: string
    readonly onClose: () => void
}) {
    const { say, theme, locale, client, projectId, projectTimeZone } = useApp()
    const { busy, change } = useProjectChange(webhookRefusal)
    const query = useCachedQuery(
        client === null || projectId === null || webhookId === ''
            ? null
            : queryKeys.webhookDeliveries(projectId, webhookId),
        () => listDeliveries(client!, projectId!, webhookId)
    )
    return (
        <Page title={say('webhooks_deliveries_title')} onClose={onClose} query={query}>
            {deliveries => (
                <FlatList
                    data={deliveries}
                    keyExtractor={({ id }) => id}
                    contentContainerStyle={{ flexGrow: 1, paddingBottom: 40 }}
                    refreshControl={
                        <RefreshControl
                            refreshing={query.isRefreshing}
                            onRefresh={() => void query.refresh()}
                            tintColor={theme.action}
                        />
                    }
                    ListEmptyComponent={
                        <EmptyState icon="plug" title={say('webhooks_deliveries_empty')} />
                    }
                    renderItem={({ item }) => {
                        const label = eventLabel(item.eventType)
                        const name = label === null ? item.eventType : say(label)
                        const status = say(deliveryLabels[item.status])
                        return (
                            <Menu
                                row
                                label={`${name}, ${status}`}
                                disabled={busy}
                                groups={[
                                    [
                                        {
                                            id: 'again',
                                            icon: 'restart',
                                            label: say('common_retry'),
                                            onPress: () =>
                                                void change(async () => {
                                                    await sendAgain(
                                                        client!,
                                                        projectId!,
                                                        webhookId,
                                                        item.id
                                                    )
                                                }),
                                        },
                                    ],
                                ]}
                                style={{ gap: 2, paddingHorizontal: 20, paddingVertical: 12 }}>
                                <Text
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 15,
                                        lineHeight: 21,
                                        ...contentTextStyle(name),
                                    }}>
                                    {name}
                                </Text>
                                <MutedText
                                    style={{
                                        color:
                                            item.status === 'failed'
                                                ? theme.danger
                                                : item.status === 'delivered'
                                                  ? theme.published
                                                  : theme.attention,
                                    }}>
                                    {item.responseStatus === null
                                        ? status
                                        : `${status}, HTTP ${item.responseStatus}`}
                                </MutedText>
                                <MutedText>
                                    {formatDateTime(locale, item.createdAt, projectTimeZone)}
                                </MutedText>
                                {item.responseExcerpt ? (
                                    <MutedText numberOfLines={3}>{item.responseExcerpt}</MutedText>
                                ) : null}
                            </Menu>
                        )
                    }}
                />
            )}
        </Page>
    )
}
