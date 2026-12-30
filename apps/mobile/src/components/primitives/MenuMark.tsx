import { Text, View } from 'react-native'

import { channelImageSource, channelImageUrl } from '../../lib/api'
import { formatLocaleNumber } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { fontFor, RADIUS } from '../../lib/theme'
import { BotFace } from '../bots/BotFace'
import { ChannelAvatar } from '../brand/ChannelAvatar'
import { ProjectMark } from '../brand/ProjectMark'
import { ProviderLogo } from '../brand/ProviderLogo'
import type { MenuPicture } from './menu-types'

/** As wide as the place of an icon, so the names of a menu stay in line. */
export const MENU_MARK = 24

/** The picture of a project, a channel or a client in front of its name, as Studio shows it. */
export function MenuMark({
    picture,
    size = MENU_MARK,
}: {
    readonly picture: MenuPicture
    readonly size?: number
}) {
    const { connection, theme } = useApp()
    const { kind, of } = picture
    const more = of as { readonly profileId?: string; readonly hue?: number | null }
    if (kind === 'bot')
        return <BotFace bot={{ ...of, face: (of as { face?: string }).face ?? '' }} size={size} />
    if (kind === 'person')
        return (
            <ChannelAvatar
                name={of.name}
                size={size}
                backgroundColor={theme.recessed}
                foregroundColor={theme.ink}
            />
        )
    if (kind === 'platform')
        return <ProviderLogo profileId={of.id} size={size - 4} color={theme.ink} />
    if (kind === 'place')
        return <ProjectMark project={of} hue={more.hue ?? null} server={connection} size={size} />
    const image = channelImageUrl(of)
    return (
        <ChannelAvatar
            name={of.name}
            imageSource={
                image !== null && connection !== null
                    ? channelImageSource(image, connection.serverUrl, connection.credentials)
                    : null
            }
            {...(more.profileId === undefined ? {} : { profileId: more.profileId })}
            size={size}
            showBadge
            backgroundColor={theme.recessed}
            foregroundColor={theme.ink}
        />
    )
}

/** How many things wait for somebody: one of the few places of the bright green. */
export function CountBadge({ count }: { readonly count: number }) {
    const { theme, locale } = useApp()
    return (
        <View
            style={{
                minWidth: 20,
                height: 20,
                paddingHorizontal: 5,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS,
                backgroundColor: theme.highlight,
            }}>
            <Text
                style={{
                    color: theme.highlightInk,
                    fontFamily: fontFor(700, locale),
                    fontSize: 12,
                    lineHeight: 20,
                    includeFontPadding: false,
                    textAlignVertical: 'center',
                    fontVariant: ['tabular-nums'],
                }}>
                {count > 99
                    ? `${formatLocaleNumber(locale, 99)}+`
                    : formatLocaleNumber(locale, count)}
            </Text>
        </View>
    )
}
