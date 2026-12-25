import type { Channel } from '@postdot/client'
import { Text, View } from 'react-native'

import { channelImageUrl } from '../../lib/api'
import type { ChannelStanding } from '../../lib/channel-care'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { channelAvatarSource } from '../brand/channel-avatar-source'
import { ChannelAvatar } from '../brand/ChannelAvatar'
import { providerLabel } from '../brand/provider-brand-marks'
import { Menu } from '../primitives/Menu'
import type { MenuProps } from '../primitives/menu-types'
import { MutedText } from '../ui'

/** A channel, whether it works, and what can be done about it. */
export function ChannelLine({
    channel,
    standing,
    note = '',
    groups,
    disabled,
}: {
    readonly channel: Pick<Channel, 'id' | 'name' | 'profileId' | 'state'>
    readonly standing: ChannelStanding | null
    readonly note?: string
    readonly groups: MenuProps['groups']
    readonly disabled: boolean
}) {
    const { say, theme, locale, connection } = useApp()
    const network = providerLabel(channel.profileId)
    // "Field Notes on LinkedIn" needs no "LinkedIn" under it.
    const second =
        network === null || channel.name.toLowerCase().endsWith(network.toLowerCase())
            ? null
            : network
    return (
        <Menu
            row
            label={[channel.name, second, standing && say(standing.word), note]
                .filter(Boolean)
                .join(', ')}
            groups={groups}
            disabled={disabled || groups.every(items => items.length === 0)}
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                minHeight: 72,
                paddingHorizontal: 20,
                paddingVertical: 10,
                opacity: channel.state === 'archived' ? 0.55 : 1,
            }}>
            <ChannelAvatar
                name={channel.name}
                imageSource={channelAvatarSource({
                    channelId: channel.id,
                    imageUrl: channelImageUrl(channel),
                    serverUrl: connection?.serverUrl ?? null,
                    credentials: connection?.credentials ?? null,
                })}
                profileId={channel.profileId}
                size={44}
                showBadge
                backgroundColor={theme.recessed}
                foregroundColor={theme.ink}
            />
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                        ...contentTextStyle(channel.name),
                    }}>
                    {channel.name}
                </Text>
                <StandingLine standing={standing} />
                {note === '' ? null : <MutedText>{note}</MutedText>}
            </View>
        </Menu>
    )
}

function StandingLine({ standing }: { readonly standing: ChannelStanding | null }) {
    const { say, theme, locale } = useApp()
    const tones = { quiet: theme.muted, attention: theme.attention, danger: theme.danger }
    return (
        <Text
            style={{
                color: tones[standing?.tone ?? 'quiet'],
                fontFamily: fontFor(standing?.reconnect === true ? 500 : 400, locale),
                fontSize: 13,
            }}>
            {standing === null ? say('publication_new_manual_publication') : say(standing.word)}
        </Text>
    )
}
