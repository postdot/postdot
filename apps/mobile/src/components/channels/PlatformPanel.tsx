import { useState } from 'react'
import { View } from 'react-native'

import { isAuthenticationError } from '../../lib/api'
import { askBefore } from '../../lib/ask'
import { followPlatform } from '../../lib/channel-care'
import { invalidateProjectQueries } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { providerLabel } from '../brand/provider-brand-marks'
import { ProviderLogo } from '../brand/ProviderLogo'
import { SettingsRow } from '../primitives/SettingsRow'
import { showToast } from '../Toast'
import { ErrorBanner, LoadingRow, MutedText } from '../ui'
import { useNetworks } from './ConnectPanel'

/** A channel kept by hand takes the limits, the threads and the preview of a platform. */
export function PlatformPanel({
    channel,
    onDone,
}: {
    readonly channel: { readonly id: string; readonly name: string }
    readonly onDone: () => void
}) {
    const { say, t, theme, client, projectId, expireSession } = useApp()
    const networks = useNetworks()
    const [busy, setBusy] = useState(false)
    const [failed, setFailed] = useState(false)

    async function follow(network: string, platform: string) {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        setFailed(false)
        try {
            const needsLook = await followPlatform(client, projectId, channel.id, network)
            onDone()
            const done = say('channel_choose_platform_done', { channel: channel.name, platform })
            showToast(needsLook ? `${done} ${say('channel_choose_platform_review')}` : done)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setFailed(true)
        } finally {
            invalidateProjectQueries(projectId)
            setBusy(false)
        }
    }

    if (networks.data === undefined)
        return networks.error === null ? (
            <LoadingRow label={say('common_loading')} />
        ) : (
            <ErrorBanner
                message={t('api_request_failed')}
                onRetry={() => void networks.refresh()}
            />
        )
    const platforms = networks.data
        .flatMap(({ id }) => {
            const label = providerLabel(id)
            return label === null ? [] : [{ id, label }]
        })
        .sort((one, other) => one.label.localeCompare(other.label))
    return (
        <View style={{ gap: 12 }}>
            <MutedText>{say('channel_choose_platform_description')}</MutedText>
            {failed ? <ErrorBanner message={say('channel_choose_platform_failed')} /> : null}
            <View>
                {platforms.map(({ id, label }) => (
                    <SettingsRow
                        key={id}
                        icon={<ProviderLogo profileId={id} size={22} color={theme.ink} />}
                        label={label}
                        disabled={busy}
                        showChevron={false}
                        onPress={() =>
                            // It cannot go back to having no platform.
                            askBefore(
                                {
                                    destructive: false,
                                    title: say('channel_choose_platform_confirm', {
                                        platform: label,
                                    }),
                                    detail: say('channel_choose_platform_description'),
                                    yes: say('channel_choose_platform_confirm', {
                                        platform: label,
                                    }),
                                    no: say('common_cancel'),
                                },
                                () => void follow(id, label)
                            )
                        }
                    />
                ))}
            </View>
        </View>
    )
}
