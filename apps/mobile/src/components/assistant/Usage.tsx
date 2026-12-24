import {
    computeContextUsageMetrics,
    type AssistantUsage,
} from '@postdot/core/assistant-conversation'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'

import { formatDateTime, formatLocaleNumber } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { fontFor, RADIUS_MD, RADIUS_SM } from '../../lib/theme'
import { BottomSheet } from '../primitives/BottomSheet'

const RADIUS = 7.5
const AROUND = 2 * Math.PI * RADIUS

/** How full the memory of the model is, as a ring; a press opens the counts. */
export function UsageKey({ usage }: { readonly usage: AssistantUsage }) {
    const { say, theme, locale } = useApp()
    const [open, setOpen] = useState(false)
    const { ratio, percent, tone } = computeContextUsageMetrics(usage)
    const color = { normal: theme.accent, attention: theme.attention, critical: theme.danger }[tone]
    const count = (value: number) => formatLocaleNumber(locale, value)
    const fill =
        ratio === null
            ? null
            : say('assistant_usage_context_fill', {
                  used: count(usage.contextTokens ?? 0),
                  limit: count(usage.contextWindow ?? 0),
              })
    const line = (label: string, value: number, strong = false) => (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
            <Text
                style={{
                    color: strong ? theme.ink : theme.muted,
                    fontFamily: fontFor(strong ? 500 : 400, locale),
                    fontSize: 15,
                }}>
                {label}
            </Text>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(strong ? 500 : 400, locale),
                    fontSize: 15,
                    fontVariant: ['tabular-nums'],
                }}>
                {count(value)}
            </Text>
        </View>
    )
    return (
        <>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={say('assistant_usage_title')}
                {...(percent === null
                    ? {}
                    : {
                          accessibilityValue: {
                              text: say('assistant_usage_context_percent', {
                                  percent: count(percent),
                              }),
                          },
                      })}
                hitSlop={4}
                onPress={() => setOpen(true)}
                style={({ pressed }) => ({
                    width: 40,
                    height: 40,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: RADIUS_MD,
                    opacity: pressed ? 0.6 : 1,
                })}>
                <Svg width={20} height={20} viewBox="0 0 20 20">
                    <Circle
                        cx={10}
                        cy={10}
                        r={RADIUS}
                        fill="none"
                        stroke={theme.muted}
                        strokeWidth={2}
                        opacity={0.3}
                    />
                    {ratio === null ? (
                        <Circle cx={10} cy={10} r={2} fill={theme.muted} />
                    ) : (
                        <Circle
                            cx={10}
                            cy={10}
                            r={RADIUS}
                            fill="none"
                            stroke={color}
                            strokeWidth={2}
                            strokeLinecap="round"
                            strokeDasharray={`${AROUND}`}
                            strokeDashoffset={AROUND * (1 - Math.max(ratio, ratio > 0 ? 0.03 : 0))}
                            transform="rotate(-90 10 10)"
                        />
                    )}
                </Svg>
            </Pressable>
            <BottomSheet
                visible={open}
                onClose={() => setOpen(false)}
                title={say('assistant_usage_title')}>
                {percent === null || ratio === null ? null : (
                    <View style={{ gap: 8 }}>
                        {line(say('assistant_usage_context'), usage.contextTokens ?? 0)}
                        <View
                            accessibilityRole="progressbar"
                            accessibilityLabel={say('assistant_usage_context')}
                            accessibilityValue={{ min: 0, max: 100, now: percent }}
                            style={{
                                height: 6,
                                borderRadius: 3,
                                overflow: 'hidden',
                                backgroundColor: theme.recessed,
                            }}>
                            <View
                                style={{
                                    width: `${Math.max(ratio * 100, ratio > 0 ? 2 : 0)}%`,
                                    height: 6,
                                    borderRadius: 3,
                                    backgroundColor: color,
                                }}
                            />
                        </View>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                            }}>
                            {fill}
                        </Text>
                    </View>
                )}
                <View
                    style={{
                        gap: 10,
                        padding: 14,
                        borderRadius: RADIUS_SM,
                        backgroundColor: theme.recessed,
                    }}>
                    {line(say('assistant_usage_input'), usage.input)}
                    {line(say('assistant_usage_output'), usage.output)}
                    {line(say('assistant_usage_total'), usage.total, true)}
                </View>
                {usage.compactedAt === null ? null : (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                        }}>
                        {say('assistant_usage_compacted', {
                            time: formatDateTime(locale, usage.compactedAt),
                        })}
                    </Text>
                )}
            </BottomSheet>
        </>
    )
}
