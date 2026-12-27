import {
    assistantConnectionDisplayName,
    filterAssistantModels,
    modelLabel,
    showsFreeBadge,
    type AssistantPickerConnection,
    type AssistantReasoningLevel,
} from '@postdot/core/assistant-models'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'

import type { ModelChoice } from '../../lib/assistant-chat'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { circle, fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { BottomSheet } from '../primitives/BottomSheet'
import { SearchField } from '../primitives/SearchField'
import { SettingsRow } from '../primitives/SettingsRow'
import { FreeBadge, ModelMark } from './ModelMark'

type Level = AssistantReasoningLevel | 'default'

const LEVELS: Record<Level, readonly [name: StudioMessageKey, help: StudioMessageKey]> = {
    default: [
        studioKey('assistant_reasoning_default'),
        studioKey('assistant_reasoning_help_default'),
    ],
    off: [studioKey('assistant_reasoning_off'), studioKey('assistant_reasoning_help_off')],
    minimal: [
        studioKey('assistant_reasoning_minimal'),
        studioKey('assistant_reasoning_help_minimal'),
    ],
    low: [studioKey('assistant_reasoning_low'), studioKey('assistant_reasoning_help_low')],
    medium: [studioKey('assistant_reasoning_medium'), studioKey('assistant_reasoning_help_medium')],
    high: [studioKey('assistant_reasoning_high'), studioKey('assistant_reasoning_help_high')],
    xhigh: [studioKey('assistant_reasoning_xhigh'), studioKey('assistant_reasoning_help_xhigh')],
    max: [studioKey('assistant_reasoning_max'), studioKey('assistant_reasoning_help_max')],
}

export const reasoningName = (level: AssistantReasoningLevel) => LEVELS[level][0]

/**
 * Everything Studio's picker offers: how much the model thinks, the models by the service they
 * come from, a search over them and, for who runs the installation, the services themselves.
 */
export function ModelSheet({
    visible,
    connections,
    chosen,
    services,
    onClose,
    onChoose,
    onChooseReasoning,
}: {
    readonly visible: boolean
    readonly connections: readonly AssistantPickerConnection[]
    readonly chosen: ModelChoice | null
    /** For who runs the installation: the services the models come from. */
    readonly services?: {
        readonly onManage: () => void
        readonly onAdd: () => void
    }
    readonly onClose: () => void
    readonly onChoose: (choice: ModelChoice) => void
    readonly onChooseReasoning?: (level: AssistantReasoningLevel | null) => void
}) {
    const { say, t, theme, locale } = useApp()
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
    const steps = levels.filter(level => level !== 'off')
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
    const chip = (key: string, label: string, active: boolean, onPress: () => void, bars = -1) => (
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
                minHeight: 44,
                paddingHorizontal: 14,
                borderRadius: RADIUS,
                backgroundColor: active ? theme.selected : theme.recessed,
                opacity: pressed ? 0.7 : 1,
            })}>
            {bars < 0 ? null : (
                <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2 }}>
                    {steps.map((step, bar) => (
                        <View
                            key={step}
                            style={{
                                width: 2,
                                height: 4 + (8 * bar) / Math.max(1, steps.length - 1),
                                borderRadius: circle(2),
                                backgroundColor: active ? theme.ink : theme.muted,
                                opacity: bar < bars ? 1 : 0.25,
                            }}
                        />
                    ))}
                </View>
            )}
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
        <BottomSheet visible={visible} onClose={onClose} title={t('shared_change_model')}>
            {onChooseReasoning === undefined || levels.length === 0 || search !== '' ? null : (
                <View>
                    {heading(say('assistant_reasoning_level'))}
                    <View
                        accessibilityRole="radiogroup"
                        accessibilityLabel={say('assistant_reasoning_level')}
                        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {([null, ...levels] as const).map(level =>
                            chip(
                                level ?? 'default',
                                say(LEVELS[level ?? 'default'][0]),
                                (chosen?.reasoningLevel ?? null) === level,
                                () => onChooseReasoning?.(level),
                                level === null || level === 'off' ? -1 : steps.indexOf(level) + 1
                            )
                        )}
                    </View>
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            paddingHorizontal: 12,
                            paddingTop: 8,
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 18,
                        }}>
                        {say(LEVELS[chosen?.reasoningLevel ?? 'default'][1])}
                    </Text>
                </View>
            )}
            <View style={{ gap: 10 }}>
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
                            const name = modelLabel(model, connection.provider)
                            return (
                                <Pressable
                                    key={model.id}
                                    accessibilityRole="radio"
                                    accessibilityState={{ checked: active }}
                                    onPress={() =>
                                        onChoose({ connectionId: connection.id, model: model.id })
                                    }
                                    style={({ pressed }) => ({
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 12,
                                        minHeight: 50,
                                        paddingHorizontal: 12,
                                        paddingVertical: 6,
                                        borderRadius: RADIUS,
                                        backgroundColor: pressed ? theme.recessed : 'transparent',
                                    })}>
                                    <ModelMark connection={connection} model={model.id} />
                                    <View style={{ flex: 1 }}>
                                        <Text
                                            numberOfLines={2}
                                            style={{
                                                color: theme.ink,
                                                fontFamily: fontFor(active ? 600 : 400, locale),
                                                fontSize: 16,
                                                ...contentTextStyle(name),
                                            }}>
                                            {name}
                                        </Text>
                                        {model.trainsOnData ? (
                                            <Text
                                                numberOfLines={2}
                                                style={{
                                                    color: theme.muted,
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
                                                    color: theme.muted,
                                                    fontFamily: fontFor(400, locale),
                                                    fontSize: 13,
                                                    ...contentTextStyle(model.note),
                                                }}>
                                                {model.note}
                                            </Text>
                                        ) : null}
                                    </View>
                                    {showsFreeBadge(model.id, connection.provider, model.free) ? (
                                        <FreeBadge />
                                    ) : null}
                                    {active ? (
                                        <SolarIcon name="check" color={theme.ink} size={20} />
                                    ) : null}
                                </Pressable>
                            )
                        })}
                    </View>
                ))}
            </View>
            {services ? (
                <View style={{ marginHorizontal: -4 }}>
                    <SettingsRow
                        icon={<SolarIcon name="plus" color={theme.ink} size={22} />}
                        label={say('assistant_add_connection')}
                        showChevron={false}
                        onPress={services.onAdd}
                    />
                    <SettingsRow
                        icon={<SolarIcon name="settings" color={theme.ink} size={22} />}
                        label={say('assistant_manage_models')}
                        onPress={services.onManage}
                    />
                </View>
            ) : null}
        </BottomSheet>
    )
}
