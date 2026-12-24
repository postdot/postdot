import { Pressable, Text, View } from 'react-native'

import type { AssistantModelChoices } from '../../lib/api'
import type { ModelChoice } from '../../lib/assistant-chat'
import { useApp } from '../../lib/state'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { BottomSheet } from '../primitives/BottomSheet'

/** The models of this installation, by the service they come from. */
export function ModelSheet({
    visible,
    connections,
    chosen,
    onClose,
    onChoose,
}: {
    readonly visible: boolean
    readonly connections: AssistantModelChoices
    readonly chosen: ModelChoice | null
    readonly onClose: () => void
    readonly onChoose: (choice: ModelChoice) => void
}) {
    const { t, theme, locale } = useApp()
    return (
        <BottomSheet visible={visible} onClose={onClose} title={t('shared_change_model')}>
            <View style={{ gap: 16 }}>
                {connections.map(connection => (
                    <View key={connection.id} style={{ gap: 2 }}>
                        <Text
                            style={{
                                paddingHorizontal: 12,
                                color: theme.muted,
                                fontFamily: fontFor(500, locale),
                                fontSize: 13,
                            }}>
                            {connection.label}
                        </Text>
                        {connection.models.map(({ id, name }) => {
                            const active =
                                chosen?.connectionId === connection.id && chosen.model === id
                            return (
                                <Pressable
                                    key={id}
                                    accessibilityRole="radio"
                                    accessibilityState={{ checked: active }}
                                    onPress={() =>
                                        onChoose({ connectionId: connection.id, model: id })
                                    }
                                    style={({ pressed }) => ({
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 12,
                                        minHeight: 48,
                                        paddingHorizontal: 12,
                                        borderRadius: RADIUS_SM,
                                        backgroundColor: pressed ? theme.recessed : 'transparent',
                                    })}>
                                    <Text
                                        numberOfLines={2}
                                        style={{
                                            flex: 1,
                                            color: theme.ink,
                                            fontFamily: fontFor(active ? 600 : 400, locale),
                                            fontSize: 16,
                                        }}>
                                        {name ?? id}
                                    </Text>
                                    {active ? (
                                        <SolarIcon name="check" color={theme.ink} size={20} />
                                    ) : null}
                                </Pressable>
                            )
                        })}
                    </View>
                ))}
            </View>
        </BottomSheet>
    )
}
