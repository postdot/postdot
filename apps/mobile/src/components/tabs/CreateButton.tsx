import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../../lib/state'
import { RADIUS_SM } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { CreateMenu } from './CreateMenu'

/** The create button of the native iOS bar, which has no slot for an action. */
export function CreateButton() {
    const { theme } = useApp()
    const insets = useSafeAreaInsets()
    return (
        <View style={{ position: 'absolute', end: 16, bottom: insets.bottom + 64 }}>
            <CreateMenu
                style={{
                    width: 56,
                    height: 56,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: RADIUS_SM,
                    borderCurve: 'continuous',
                    backgroundColor: theme.ink,
                }}>
                <SolarIcon name="plus" color={theme.background} size={24} />
            </CreateMenu>
        </View>
    )
}
