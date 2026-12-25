import type { AssistantReference } from '@postdot/core'
import type { ComponentRef, ReactNode, Ref } from 'react'
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native'

import { mentionParts } from '../../lib/assistant-chat'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_MD, RADIUS_SHEET } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'
import { Menu } from '../primitives/Menu'
import type { MenuProps } from '../primitives/menu-types'
import { Gesture } from './Gesture'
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
    inputRef,
    value,
    mentions = [],
    cursor = null,
    onCursor,
    usage,
    onChangeText,
    placeholder,
    running,
    sending,
    canSend,
    attached,
    dictation,
    onAttach,
    attach,
    attachLabel,
    onSend,
    onStop,
    stopping = false,
}: {
    readonly inputRef?: Ref<ComponentRef<typeof TextInput>>
    readonly value: string
    /** What the words name: shown in the colour of a link. */
    readonly mentions?: readonly AssistantReference[]
    /** Where the cursor has to go, after something was written for the person. */
    readonly cursor?: number | null
    readonly onCursor?: (at: number) => void
    readonly usage?: ReactNode
    readonly onChangeText: (text: string) => void
    readonly placeholder: string
    /** An answer is being written: the send key stops it. */
    readonly running: boolean
    readonly sending: boolean
    readonly canSend: boolean
    readonly attached?: ReactNode
    /** Absent when this installation writes no speech down. */
    readonly dictation?: ReturnType<typeof useDictation> | null
    readonly onAttach?: () => void
    /** What can go in the message, when there is more than one thing. */
    readonly attach?: MenuProps['groups']
    readonly attachLabel: string
    readonly onSend: () => void
    readonly onStop: () => void
    readonly stopping?: boolean
}) {
    const { say, t, theme, locale } = useApp()
    const parts = mentionParts(value, mentions)
    const named = parts.some(({ reference }) => reference !== undefined)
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
                    <Gesture
                        gesture={dictation.step === 'reading' ? 'writing' : 'listening'}
                        on={theme.surface}
                    />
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
                            <Text
                                numberOfLines={1}
                                style={{
                                    flexShrink: 1,
                                    color: theme.ink,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 15,
                                }}>
                                {say('assistant_dictation_recording')}
                            </Text>
                            <View
                                style={{
                                    flex: 1,
                                    minWidth: 64,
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
                    ref={inputRef}
                    accessibilityLabel={placeholder}
                    // Plain words stay a plain value: the keyboard composes them undisturbed.
                    {...(named ? {} : { value })}
                    {...(cursor === null ? {} : { selection: { start: cursor, end: cursor } })}
                    onSelectionChange={({ nativeEvent }) => onCursor?.(nativeEvent.selection.end)}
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
                    }}>
                    {named
                        ? parts.map(({ text, reference }, index) => (
                              <Text
                                  key={index}
                                  style={
                                      reference === undefined
                                          ? undefined
                                          : {
                                                color: theme.accent,
                                                fontFamily: fontFor(500, locale),
                                            }
                                  }>
                                  {text}
                              </Text>
                          ))
                        : null}
                </TextInput>
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                {listening ? (
                    <Key
                        icon="close"
                        label={say('common_cancel')}
                        disabled={dictation.step === 'reading'}
                        onPress={() => void dictation.cancel()}
                    />
                ) : attach === undefined ? (
                    <Key
                        icon="plus"
                        label={attachLabel}
                        disabled={sending}
                        onPress={() => onAttach?.()}
                    />
                ) : (
                    <Menu
                        label={attachLabel}
                        disabled={sending}
                        groups={attach}
                        style={{
                            width: 40,
                            height: 40,
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}>
                        <SolarIcon name="plus" color={theme.ink} size={22} />
                    </Menu>
                )}
                <View style={{ flex: 1 }} />
                {listening ? null : usage}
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
