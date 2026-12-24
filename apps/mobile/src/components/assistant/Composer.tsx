import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_MD, RADIUS_SHEET } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'
import type { useDictation } from './use-dictation'

/** A round-the-thumb button of the composer: quiet, or the one that sends. */
function Key({
    icon,
    label,
    strong = false,
    disabled = false,
    busy = false,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly strong?: boolean
    readonly disabled?: boolean
    readonly busy?: boolean
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    const ink = strong ? theme.actionInk : theme.ink
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled: disabled || busy, busy }}
            disabled={disabled || busy}
            hitSlop={4}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 40,
                height: 40,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS_MD,
                backgroundColor: strong ? theme.action : 'transparent',
                opacity: disabled ? 0.3 : pressed ? 0.6 : 1,
            })}>
            {busy ? (
                <ActivityIndicator size="small" color={ink} />
            ) : (
                <SolarIcon name={icon} color={ink} size={22} />
            )}
        </Pressable>
    )
}

/**
 * Where a message is written: the words on top, and under them what goes with it on one side,
 * the voice and the send key on the other. While the phone listens, its place is taken by what
 * it hears.
 */
export function Composer({
    value,
    onChangeText,
    placeholder,
    running,
    sending,
    canSend,
    attached,
    dictation,
    onAttach,
    attachLabel,
    onSend,
    onStop,
    stopping = false,
}: {
    readonly value: string
    readonly onChangeText: (text: string) => void
    readonly placeholder: string
    /** An answer is being written: the send key stops it. */
    readonly running: boolean
    readonly sending: boolean
    readonly canSend: boolean
    readonly attached?: ReactNode
    /** Absent when this installation writes no speech down. */
    readonly dictation?: ReturnType<typeof useDictation> | null
    readonly onAttach: () => void
    readonly attachLabel: string
    readonly onSend: () => void
    readonly onStop: () => void
    readonly stopping?: boolean
}) {
    const { say, t, theme, locale } = useApp()
    const listening = dictation && dictation.step !== 'off'
    return (
        <View
            style={{
                marginHorizontal: 12,
                marginBottom: 10,
                padding: 6,
                gap: 2,
                borderRadius: RADIUS_SHEET,
                borderCurve: 'continuous',
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.surface,
            }}>
            {attached}
            {listening ? (
                <View
                    accessibilityLiveRegion="polite"
                    accessibilityLabel={say('assistant_dictation_recording')}
                    style={{
                        height: 48,
                        paddingHorizontal: 10,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                    }}>
                    {dictation.step === 'reading' ? (
                        <Text
                            style={{
                                flex: 1,
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 16,
                            }}>
                            {say('assistant_dictation_transcribing')}
                        </Text>
                    ) : (
                        <>
                            <View
                                style={{
                                    flex: 1,
                                    height: 32,
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    justifyContent: 'flex-end',
                                    gap: 4,
                                    overflow: 'hidden',
                                }}>
                                {dictation.levels.map((level, index) => (
                                    <View
                                        key={index}
                                        style={{
                                            width: 4,
                                            height: 4 + level * 28,
                                            borderRadius: 2,
                                            backgroundColor: theme.ink,
                                        }}
                                    />
                                ))}
                            </View>
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 14,
                                    fontVariant: ['tabular-nums'],
                                }}>
                                {`${Math.floor(dictation.seconds / 60)}:${String(dictation.seconds % 60).padStart(2, '0')}`}
                            </Text>
                        </>
                    )}
                </View>
            ) : (
                <TextInput
                    accessibilityLabel={placeholder}
                    value={value}
                    onChangeText={onChangeText}
                    placeholder={placeholder}
                    placeholderTextColor={theme.muted}
                    multiline
                    style={{
                        minHeight: 48,
                        maxHeight: 160,
                        paddingHorizontal: 10,
                        paddingVertical: 12,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        lineHeight: 23,
                        textAlignVertical: 'center',
                        ...contentTextStyle(value || placeholder),
                    }}
                />
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                {listening ? (
                    <Key
                        icon="close"
                        label={say('common_cancel')}
                        disabled={dictation.step === 'reading'}
                        onPress={() => void dictation.cancel()}
                    />
                ) : (
                    <Key icon="plus" label={attachLabel} disabled={sending} onPress={onAttach} />
                )}
                <View style={{ flex: 1 }} />
                {listening ? (
                    <Key
                        strong
                        icon="check"
                        label={say('assistant_dictation_stop')}
                        busy={dictation.step === 'reading'}
                        onPress={() => void dictation.write()}
                    />
                ) : (
                    <>
                        {dictation && !running ? (
                            <Key
                                icon="microphone"
                                label={say('assistant_dictate')}
                                disabled={sending}
                                onPress={() => void dictation.start()}
                            />
                        ) : null}
                        {running ? (
                            <Key
                                strong
                                icon="stop"
                                label={t('assistant_stop')}
                                busy={stopping}
                                onPress={onStop}
                            />
                        ) : (
                            <Key
                                strong
                                icon="arrowUp"
                                label={t('assistant_send')}
                                disabled={!canSend}
                                busy={sending}
                                onPress={onSend}
                            />
                        )}
                    </>
                )}
            </View>
        </View>
    )
}
