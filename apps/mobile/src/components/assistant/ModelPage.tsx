import {
    assistantConnectionDisplayName,
    filterAssistantModels,
    modelLabel,
    shortModelLabel,
    showsFreeBadge,
    type AssistantPickerConnection,
    type AssistantReasoningLevel,
} from '@postdot/core/assistant-models'
import { useEffect, useMemo, useState } from 'react'
import { Keyboard, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'

import type { ModelChoice } from '../../lib/assistant-chat'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { Bars } from '../primitives/Bars'
import { Menu } from '../primitives/Menu'
import { SearchField } from '../primitives/SearchField'
import { SubPage } from '../primitives/SubPage'
import { FreeBadge, ModelMark } from './ModelMark'

type Level = AssistantReasoningLevel | 'default'

const LEVELS: Record<Level, StudioMessageKey> = {
    default: studioKey('assistant_reasoning_default'),
    off: studioKey('assistant_reasoning_off'),
    minimal: studioKey('assistant_reasoning_minimal'),
    low: studioKey('assistant_reasoning_low'),
    medium: studioKey('assistant_reasoning_medium'),
    high: studioKey('assistant_reasoning_high'),
    xhigh: studioKey('assistant_reasoning_xhigh'),
    max: studioKey('assistant_reasoning_max'),
}

/** The bars of a level: none for a model left to itself, or told not to think. */
export function reasoningBars(
    levels: readonly AssistantReasoningLevel[],
    level: AssistantReasoningLevel | null | undefined
) {
    const steps = levels.filter(step => step !== 'off')
    return !level || level === 'off'
        ? { filled: 0, of: 0 }
        : { filled: steps.indexOf(level) + 1, of: steps.length }
}

export const reasoningName = (level: AssistantReasoningLevel | null) => LEVELS[level ?? 'default']

/**
 * Everything Studio's picker offers: the models by the service they come from, a search over
 * them, how much the chosen one thinks and, for who runs the installation, the services. It stays
 * open after a choice: how much the model thinks is chosen after the model.
 */
export function ModelPage({
    visible,
    connections,
    chosen,
    onManage,
    onClose,
    onChoose,
    onChooseReasoning,
}: {
    readonly visible: boolean
    readonly connections: readonly AssistantPickerConnection[]
    readonly chosen: ModelChoice | null
    /** For who runs the installation: the services the models come from. */
    readonly onManage?: () => void
    readonly onClose: () => void
    readonly onChoose: (choice: ModelChoice) => void
    readonly onChooseReasoning?: (level: AssistantReasoningLevel | null) => void
}) {
    const { say, theme, locale } = useApp()
    const [search, setSearch] = useState('')
    const [only, setOnly] = useState<string | null>(null)
    useEffect(() => {
        if (!visible) return
        setSearch('')
        setOnly(null)
    }, [visible])

    const named = useMemo(
        () =>
            connections.map(connection => ({
                ...connection,
                displayName: assistantConnectionDisplayName(
                    connection,
                    say('assistant_settings_provider_compatible')
                ),
            })),
        [connections, say]
    )
    const groups = useMemo(() => filterAssistantModels(named, search, only), [named, search, only])
    const current = connections
        .find(({ id }) => id === chosen?.connectionId)
        ?.models.find(({ id }) => id === chosen?.model)
    const levels = current?.reasoningLevels ?? []
    const level = chosen?.reasoningLevel ?? null
    const bars = reasoningBars(levels, level)
    const heading = (text: string) => (
        <Text
            accessibilityRole="header"
            style={{
                paddingHorizontal: 12,
                paddingBottom: 6,
                color: theme.muted,
                fontFamily: fontFor(500, locale),
                fontSize: 13,
            }}>
            {text}
        </Text>
    )
    const chip = (key: string, label: string, active: boolean, onPress: () => void) => (
        <Pressable
            key={key}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            onPress={onPress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                maxWidth: 220,
                minHeight: 40,
                paddingHorizontal: 12,
                borderRadius: RADIUS,
                backgroundColor: active ? theme.selected : theme.recessed,
                opacity: pressed ? 0.7 : 1,
            })}>
            <Text
                numberOfLines={1}
                style={{
                    flexShrink: 1,
                    color: active ? theme.ink : theme.muted,
                    fontFamily: fontFor(500, locale),
                    fontSize: 14,
                }}>
                {label}
            </Text>
        </Pressable>
    )

    return (
        <SubPage
            visible={visible}
            onClose={onClose}
            title={say('assistant_settings_model')}
            {...(onManage === undefined
                ? {}
                : {
                      action: {
                          icon: 'settings' as const,
                          label: say('assistant_manage_models'),
                          onPress: onManage,
                      },
                  })}
            footer={
                onChooseReasoning === undefined || levels.length === 0 ? null : (
                    <Menu
                        row
                        fill
                        label={`${say('assistant_reasoning_level')}: ${say(reasoningName(level))}`}
                        groups={[
                            ([null, ...levels] as const).map(item => ({
                                id: item ?? 'default',
                                label: say(reasoningName(item)),
                                bars: reasoningBars(levels, item),
                                selected: item === level,
                                onPress: () => onChooseReasoning(item),
                            })),
                        ]}
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            minHeight: 60,
                            paddingHorizontal: 20,
                        }}>
                        <Text
                            style={{
                                flex: 1,
                                color: theme.ink,
                                fontFamily: fontFor(500, locale),
                                fontSize: 15,
                            }}>
                            {say('assistant_reasoning_level')}
                        </Text>
                        <Bars {...bars} color={theme.muted} />
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 15,
                            }}>
                            {say(reasoningName(level))}
                        </Text>
                        <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                    </Menu>
                )
            }>
            <View style={{ gap: 10, marginHorizontal: -8 }}>
                <SearchField
                    label={say('assistant_search_models')}
                    value={search}
                    onChangeText={setSearch}
                />
                {named.length < 2 ? null : (
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        keyboardShouldPersistTaps="handled"
                        accessibilityRole="radiogroup"
                        accessibilityLabel={say('assistant_connections_title')}
                        contentContainerStyle={{ gap: 6 }}>
                        {chip('all', say('assistant_all_providers'), only === null, () =>
                            setOnly(null)
                        )}
                        {named.map(({ id, displayName }) =>
                            chip(id, displayName, only === id, () => setOnly(id))
                        )}
                    </ScrollView>
                )}
                {groups.length > 0 ? null : (
                    <Text
                        style={{
                            paddingVertical: 20,
                            textAlign: 'center',
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                        }}>
                        {say('assistant_models_no_results')}
                    </Text>
                )}
                {groups.map(({ connection, models }) => (
                    <View key={connection.id} style={{ paddingTop: 4 }}>
                        {named.length > 1 && only === null ? heading(connection.displayName) : null}
                        {models.map(model => {
                            const active =
                                chosen?.connectionId === connection.id && chosen.model === model.id
                            const ink = active ? theme.actionInk : theme.ink
                            const name = modelLabel(model, connection.provider)
                            return (
                                <Pressable
                                    key={model.id}
                                    accessibilityRole="radio"
                                    accessibilityState={{ checked: active }}
                                    onPress={() => {
                                        // How much it thinks comes next, under the keyboard.
                                        Keyboard.dismiss()
                                        if (!active)
                                            onChoose({
                                                connectionId: connection.id,
                                                model: model.id,
                                            })
                                    }}
                                    style={({ pressed }) => ({
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 12,
                                        minHeight: 50,
                                        paddingHorizontal: 12,
                                        paddingVertical: 6,
                                        borderRadius: RADIUS,
                                        backgroundColor: active
                                            ? theme.action
                                            : pressed
                                              ? theme.recessed
                                              : 'transparent',
                                    })}>
                                    <ModelMark
                                        connection={connection}
                                        model={model.id}
                                        {...(active ? { ink: theme.actionInk } : {})}
                                    />
                                    <View style={{ flex: 1 }}>
                                        <Text
                                            numberOfLines={2}
                                            style={{
                                                color: ink,
                                                fontFamily: fontFor(active ? 600 : 400, locale),
                                                fontSize: 16,
                                                // Beside its mark, whichever way it is written.
                                                alignSelf: 'flex-start',
                                                ...contentTextStyle(name),
                                            }}>
                                            {name}
                                        </Text>
                                        {model.trainsOnData ? (
                                            <Text
                                                numberOfLines={2}
                                                style={{
                                                    color: active ? ink : theme.muted,
                                                    ...(active ? { opacity: 0.75 } : {}),
                                                    fontFamily: fontFor(400, locale),
                                                    fontSize: 13,
                                                }}>
                                                {say('assistant_model_trains_label')}
                                            </Text>
                                        ) : null}
                                        {model.note ? (
                                            <Text
                                                numberOfLines={1}
                                                style={{
                                                    color: active ? ink : theme.muted,
                                                    ...(active ? { opacity: 0.75 } : {}),
                                                    fontFamily: fontFor(400, locale),
                                                    fontSize: 13,
                                                    // Beside its mark, whichever way it is written.
                                                    alignSelf: 'flex-start',
                                                    ...contentTextStyle(model.note),
                                                }}>
                                                {model.note}
                                            </Text>
                                        ) : null}
                                    </View>
                                    {showsFreeBadge(model.id, connection.provider, model.free) ? (
                                        <FreeBadge on={active} />
                                    ) : null}
                                </Pressable>
                            )
                        })}
                    </View>
                ))}
            </View>
        </SubPage>
    )
}

/** The model of a message, in its block: its mark alone at rest, and its first words in writing. */
export function ModelPick({
    connection,
    model,
    name,
    reasoningLevel,
    full,
    disabled = false,
    onPress,
}: {
    readonly connection: AssistantPickerConnection | undefined
    readonly model: string | undefined
    readonly name: string
    readonly reasoningLevel?: AssistantReasoningLevel | null | undefined
    readonly full: boolean
    readonly disabled?: boolean
    readonly onPress: () => void
}) {
    const { say, t, theme, locale } = useApp()
    const levels = connection?.models.find(({ id }) => id === model)?.reasoningLevels ?? []
    const thinks = levels.length > 0
    // A small screen with large words: the name comes before the rest.
    const { width, fontScale } = useWindowDimensions()
    const tight = full && width / fontScale < 270
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t('shared_change_model')}, ${name}`}
            {...(thinks
                ? {
                      accessibilityValue: {
                          text: `${say('assistant_reasoning_level')}: ${say(reasoningName(reasoningLevel ?? null))}`,
                      },
                  }
                : {})}
            accessibilityState={{ disabled }}
            disabled={disabled}
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={onPress}
            style={({ pressed }) => ({
                flexShrink: 1,
                height: 32,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 8,
                borderRadius: RADIUS,
                backgroundColor: theme.recessed,
                opacity: disabled ? 0.5 : pressed ? 0.6 : 1,
            })}>
            <ModelMark connection={connection} model={model} size={18} />
            {full ? (
                <>
                    <Text
                        numberOfLines={1}
                        style={{
                            flexShrink: 1,
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 13,
                        }}>
                        {shortModelLabel(name)}
                    </Text>
                    {thinks && !tight ? (
                        <Bars {...reasoningBars(levels, reasoningLevel)} color={theme.ink} />
                    ) : null}
                </>
            ) : null}
            {tight ? null : <SolarIcon name="chevronDown" color={theme.muted} size={14} />}
        </Pressable>
    )
}
