import type { Dot } from '@postdot/core/bot-conversation'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

import { botCalls, botState } from '../../lib/bots'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { circle, fontFor, RADIUS } from '../../lib/theme'
import { BotFace } from './BotFace'

/** The one bright mark: something waits there for the person. */
export function CallMark() {
    const { theme } = useApp()
    return (
        <View
            style={{
                width: 11,
                height: 11,
                borderRadius: circle(11),
                borderWidth: 1.5,
                borderColor: theme.highlightRing,
                backgroundColor: theme.highlight,
            }}
        />
    )
}

/** Somebody to talk to: the Assistant, a bot, or a new one. */
export function TalkRow({
    label,
    detail = null,
    mark,
    quiet = false,
    selected = false,
    calls = false,
    onPress,
}: {
    readonly label: string
    readonly detail?: string | null
    readonly mark: ReactNode
    readonly quiet?: boolean
    readonly selected?: boolean
    readonly calls?: boolean
    readonly onPress: () => void
}) {
    const { theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={detail === null ? label : `${label}, ${detail}`}
            accessibilityState={{ selected }}
            onPress={onPress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 50,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: RADIUS,
                backgroundColor: selected ? theme.selected : 'transparent',
                opacity: pressed ? 0.6 : 1,
            })}>
            <View style={{ width: 28, alignItems: 'center' }}>{mark}</View>
            <View style={{ flex: 1 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        alignSelf: 'flex-start',
                        color: quiet ? theme.muted : theme.ink,
                        fontFamily: fontFor(calls ? 600 : 500, locale),
                        fontSize: 16,
                        ...contentTextStyle(label),
                    }}>
                    {label}
                </Text>
                {detail === null ? null : (
                    <Text
                        numberOfLines={1}
                        style={{
                            alignSelf: 'flex-start',
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            ...contentTextStyle(detail),
                        }}>
                        {detail}
                    </Text>
                )}
            </View>
            {calls ? <CallMark /> : null}
        </Pressable>
    )
}

/** A bot by its face, with what it has to say: its last words when they were not read. */
export function BotRow({ bot, onPress }: { readonly bot: Dot; readonly onPress: () => void }) {
    const { say } = useApp()
    return (
        <TalkRow
            label={bot.name}
            detail={
                bot.waitingCards === 0 && bot.unread !== null && bot.unread.text !== ''
                    ? bot.unread.text
                    : botState(bot, say)
            }
            mark={<BotFace bot={bot} size={28} working={bot.working !== null} />}
            quiet={bot.state === 'paused'}
            calls={botCalls(bot)}
            onPress={onPress}
        />
    )
}
