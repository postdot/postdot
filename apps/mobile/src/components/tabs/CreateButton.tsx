import * as Haptics from 'expo-haptics'
import { useState } from 'react'
import { Pressable } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../../lib/state'
import { RADIUS_SM } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { CreateSheet } from './CreateSheet'

/** The create button of the native iOS bar, which has no slot for an action. */
export function CreateButton() {
    const { say, theme } = useApp()
    const insets = useSafeAreaInsets()
    const [creating, setCreating] = useState(false)
    return (
        <>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={say('common_create')}
                onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined)
                    setCreating(true)
                }}
                style={({ pressed }) => ({
                    position: 'absolute',
                    end: 16,
                    bottom: insets.bottom + 64,
                    width: 56,
                    height: 56,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: RADIUS_SM,
                    borderCurve: 'continuous',
                    backgroundColor: theme.ink,
                    opacity: pressed ? 0.7 : 1,
                })}>
                <SolarIcon name="plus" color={theme.background} size={24} />
            </Pressable>
            <CreateSheet visible={creating} onClose={() => setCreating(false)} />
        </>
    )
}
