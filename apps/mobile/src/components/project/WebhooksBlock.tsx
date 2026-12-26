import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { askBefore } from '../../lib/ask'
import { formatList } from '../../lib/list-format'
import { feedAddress } from '../../lib/project-feeds'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import {
    eventLabel,
    inOrder,
    listWebhooks,
    pauseWebhook,
    removeWebhook,
    replaceWebhookSecret,
    testWebhook,
    webhookRefusal,
    type Webhook,
} from '../../lib/webhooks'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { GroupedSection } from '../primitives/GroupedSection'
import { Menu } from '../primitives/Menu'
import type { MenuProps } from '../primitives/menu-types'
import { SettingsRow } from '../primitives/SettingsRow'
import { SecretBox } from '../SecretBox'
import { showToast } from '../Toast'
import { ErrorBanner, MutedText } from '../ui'
import { Block } from './Block'
import { useProjectChange } from './use-project-change'

/** The addresses this project tells when something happens to its posts. */
export function WebhooksBlock() {
    const { say, theme, client, projectId } = useApp()
    const router = useRouter()
    const { busy, change } = useProjectChange(webhookRefusal)
    const [secret, setSecret] = useState<{ readonly of: string; readonly text: string } | null>(
        null
    )
    const query = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.webhooks(projectId),
        () => listWebhooks(client!, projectId!)
    )
    if (client === null || projectId === null) return null
    if (query.data === undefined)
        return query.error === null ? null : (
            <ErrorBanner
                message={say(webhookRefusal(query.error))}
                onRetry={() => void query.refresh()}
            />
        )
    const webhooks = query.data
    if (webhooks === null) return null

    async function test(webhookId: string) {
        const { status, responseStatus } = await testWebhook(client!, projectId!, webhookId)
        const code = responseStatus === null ? null : { status: String(responseStatus) }
        if (status === 'delivered')
            showToast(
                code === null
                    ? say('webhooks_test_delivered_no_status')
                    : say('webhooks_test_delivered', code)
            )
        else
            showToast(
                code === null
                    ? say('webhooks_test_failed')
                    : say('webhooks_test_failed_status', code)
            )
    }

    const menuOf = (webhook: Webhook): MenuProps['groups'] => [
        [
            {
                id: 'deliveries',
                icon: 'layers',
                label: say('webhooks_deliveries'),
                onPress: () =>
                    router.push({
                        pathname: '/webhook-deliveries',
                        params: { webhookId: webhook.id },
                    }),
            },
            {
                id: 'test',
                icon: 'link',
                label: say('webhooks_send_test'),
                onPress: () => void change(() => test(webhook.id)),
            },
        ],
        [
            {
                id: 'edit',
                icon: 'pen',
                label: say('common_edit'),
                onPress: () =>
                    router.push({ pathname: '/webhook', params: { webhookId: webhook.id } }),
            },
            {
                id: 'pause',
                icon: webhook.state === 'paused' ? 'restart' : 'clock',
                label: webhook.state === 'paused' ? say('webhooks_resume') : say('webhooks_pause'),
                onPress: () => void change(() => pauseWebhook(client, projectId, webhook)),
            },
            {
                id: 'secret',
                icon: 'key',
                label: say('webhooks_rotate'),
                onPress: () =>
                    void change(async () =>
                        setSecret({
                            of: webhook.id,
                            text: await replaceWebhookSecret(client, projectId, webhook.id),
                        })
                    ),
            },
        ],
        [
            {
                id: 'delete',
                icon: 'trash',
                destructive: true,
                label: say('webhooks_delete'),
                onPress: () =>
                    askBefore(
                        {
                            title: say('webhooks_delete_title'),
                            detail: `${feedAddress(webhook.url)}\n\n${say('webhooks_delete_description')}`,
                            yes: say('webhooks_delete'),
                            no: say('common_cancel'),
                        },
                        () => void change(() => removeWebhook(client, projectId, webhook.id))
                    ),
            },
        ],
    ]

    return (
        <Block note={webhooks.length === 0 ? say('webhooks_empty') : say('webhooks_description')}>
            <GroupedSection title={say('webhooks_title')}>
                {webhooks.map(webhook => (
                    <View key={webhook.id}>
                        <WebhookRow webhook={webhook} groups={menuOf(webhook)} disabled={busy} />
                        {secret?.of === webhook.id ? (
                            <View style={{ gap: 12, paddingHorizontal: 16, paddingBottom: 16 }}>
                                <MutedText>{say('webhooks_secret_rotated')}</MutedText>
                                <SecretBox text={secret.text} />
                                <ActionButton
                                    label={say('webhooks_done')}
                                    onPress={() => setSecret(null)}
                                />
                            </View>
                        ) : null}
                    </View>
                ))}
                <SettingsRow
                    icon={<SolarIcon name="plus" color={theme.muted} size={22} />}
                    label={say('webhooks_add')}
                    showChevron={false}
                    disabled={busy}
                    onPress={() => router.push('/webhook')}
                />
            </GroupedSection>
        </Block>
    )
}

function WebhookRow({
    webhook,
    groups,
    disabled,
}: {
    readonly webhook: Webhook
    readonly groups: MenuProps['groups']
    readonly disabled: boolean
}) {
    const { say, theme, locale } = useApp()
    const address = feedAddress(webhook.url)
    const events = formatList(
        locale,
        inOrder(webhook.events).flatMap(type => {
            const label = eventLabel(type)
            return label === null ? [] : [say(label)]
        })
    )
    return (
        <Menu
            row
            label={`${address}, ${webhook.state === 'paused' ? say('webhooks_paused') : events}`}
            groups={groups}
            disabled={disabled}
            style={{ flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 12 }}>
            <View style={{ width: 24, alignItems: 'center', paddingTop: 1 }}>
                <SolarIcon name="plug" color={theme.muted} size={20} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 15,
                        lineHeight: 21,
                        ...contentTextStyle(address),
                    }}>
                    {address}
                </Text>
                {webhook.state === 'paused' ? (
                    <MutedText style={{ color: theme.attention }}>
                        {say('webhooks_paused')}
                    </MutedText>
                ) : null}
                <MutedText style={{ lineHeight: 18 }}>{events}</MutedText>
            </View>
        </Menu>
    )
}
