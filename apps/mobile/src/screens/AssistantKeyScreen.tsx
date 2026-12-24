import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'

/**
 * The assistant, for who signed in with an API key: what is missing, why, and the one gesture
 * that gives it back. What a key does reach, the shared conversations, comes second.
 */
export function AssistantKeyScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, locale, disconnect } = useApp()
    const router = useRouter()
    const [leaving, setLeaving] = useState(false)
    const hint = say('assistant_password_hint')
    return (
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('common_close')}
                onPress={onClose}
                style={({ pressed }) => ({
                    width: 48,
                    height: 48,
                    marginStart: 4,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: pressed ? 0.6 : 1,
                })}>
                <SolarIcon name="close" color={theme.ink} size={22} />
            </Pressable>
            <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 12 }}>
                <View style={{ alignItems: 'center', gap: 12, paddingBottom: 12 }}>
                    <SolarIcon name="bot" color={theme.ink} size={40} />
                    <Text
                        accessibilityRole="header"
                        style={{
                            textAlign: 'center',
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 22,
                            lineHeight: 30,
                        }}>
                        {say('assistant_account_title')}
                    </Text>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                            lineHeight: 22,
                            ...contentTextStyle(hint),
                            textAlign: 'center',
                        }}>
                        {hint}
                    </Text>
                </View>
                <ActionButton
                    label={say('assistant_account_action')}
                    loading={leaving}
                    onPress={() => {
                        setLeaving(true)
                        void disconnect(true)
                    }}
                />
                <ActionButton
                    variant="ghost"
                    label={say('shared_history')}
                    onPress={() => router.push('/assistant/shared')}
                />
            </View>
        </SafeAreaView>
    )
}
