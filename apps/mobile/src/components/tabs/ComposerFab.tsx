import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { Pressable, View } from 'react-native'

import { useApp } from '../../lib/state'
import { RADIUS_MD } from '../../lib/theme'

const FAB_SIZE = 48
/** Gap between the control and the row of tabs below the screen. */
const FAB_EDGE = 16

/**
 * Bottom space a list keeps for this control: its edge gap, its height,
 * and 24 dp of breathing room, so the last row and its thumbnails rest
 * clear of the button instead of sliding underneath it.
 */
export const FAB_CLEARANCE = FAB_EDGE + FAB_SIZE + 24

/**
 * The one create entry point, anchored in the bottom-end thumb zone above
 * the tab bar. A tab screen ends above that bar, so its own bottom inset is
 * already spoken for; adding it again would lift the control off the thumb.
 * Calendar passes the selected day, so composing from a date starts on that
 * date instead of tomorrow.
 */
export function ComposerFab({ date }: { readonly date?: string }) {
    const { t, theme } = useApp()
    const router = useRouter()

    function openComposer() {
        if (process.env.EXPO_OS !== 'web') {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined)
        }
        if (date === undefined) {
            router.push('/compose')
            return
        }
        router.push({ pathname: '/compose', params: { date } })
    }

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('nav_compose')}
            onPress={openComposer}
            style={({ pressed }) => ({
                position: 'absolute',
                end: FAB_EDGE,
                bottom: FAB_EDGE,
                width: FAB_SIZE,
                height: FAB_SIZE,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS_MD,
                backgroundColor: theme.action,
                opacity: pressed ? 0.85 : 1,
            })}>
            <View
                style={{
                    position: 'absolute',
                    width: 16,
                    height: 2,
                    borderRadius: 1,
                    backgroundColor: theme.actionInk,
                }}
            />
            <View
                style={{
                    position: 'absolute',
                    width: 2,
                    height: 16,
                    borderRadius: 1,
                    backgroundColor: theme.actionInk,
                }}
            />
        </Pressable>
    )
}
