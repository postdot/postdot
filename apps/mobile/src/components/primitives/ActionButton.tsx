import * as Haptics from 'expo-haptics'
import { ActivityIndicator, Pressable, Text, type StyleProp, type ViewStyle } from 'react-native'
import Animated, {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withSpring,
} from 'react-native-reanimated'

import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'
import { BUTTON_HEIGHT, useButtonCorner } from './ButtonGroup'
import { pressSpring } from './sheet-dismiss'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

export type ActionButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive'

/**
 * Studio's button, at the height it has under a finger: a filled surface, never a bordered box, spring press scale on the UI
 * thread, one light haptic at the commit moment. The label stays
 * visible while loading so the control keeps its accessible name.
 */
export function ActionButton({
    label,
    onPress,
    variant = 'primary',
    disabled = false,
    loading = false,
    icon,
    iconMirrored = false,
    fontSize = 15,
    numberOfLines = 1,
    accessibilityLabel,
    style,
    testID,
}: {
    readonly label: string
    readonly onPress: () => void
    readonly variant?: ActionButtonVariant
    readonly disabled?: boolean
    readonly loading?: boolean
    readonly icon?: IconName
    /** Flips a directional glyph for a right-to-left interface. */
    readonly iconMirrored?: boolean
    /** Label size for compact rows that share space with sibling actions. */
    readonly fontSize?: number
    /** Lines the label may use before it is cut off; long locales wrap. */
    readonly numberOfLines?: number
    readonly accessibilityLabel?: string
    readonly style?: StyleProp<ViewStyle>
    readonly testID?: string
}) {
    const { locale, theme, dark } = useApp()
    const corner = useButtonCorner()
    const reducedMotion = useReducedMotion()
    const scale = useSharedValue(1)
    const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }))

    const palette = {
        primary: { background: theme.action, foreground: theme.actionInk },
        secondary: { background: theme.selected, foreground: theme.ink },
        ghost: { background: 'transparent', foreground: theme.ink },
        destructive: {
            background: `${theme.danger}${dark ? '33' : '1a'}`,
            foreground: theme.danger,
        },
    }[variant]
    const busy = disabled || loading

    function pressIn() {
        if (reducedMotion || busy) return
        scale.set(withSpring(0.98, pressSpring))
    }

    function pressOut() {
        if (reducedMotion) return
        scale.set(withSpring(1, pressSpring))
    }

    function handlePress() {
        if (busy) return
        if (process.env.EXPO_OS !== 'web') {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined)
        }
        onPress()
    }

    return (
        <AnimatedPressable
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel ?? label}
            accessibilityState={{ disabled: busy, busy: loading }}
            disabled={busy}
            onPress={handlePress}
            onPressIn={pressIn}
            onPressOut={pressOut}
            style={[
                {
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    minHeight: BUTTON_HEIGHT,
                    paddingHorizontal: 16,
                    borderRadius: corner,
                    borderCurve: 'continuous',
                    backgroundColor: palette.background,
                    opacity: busy && !loading ? 0.45 : 1,
                },
                animatedStyle,
                style,
            ]}>
            {loading ? (
                <ActivityIndicator color={palette.foreground} size="small" />
            ) : icon !== undefined ? (
                <SolarIcon
                    name={icon}
                    color={palette.foreground}
                    size={18}
                    mirrored={iconMirrored}
                />
            ) : null}
            <Text
                numberOfLines={numberOfLines}
                ellipsizeMode="tail"
                adjustsFontSizeToFit={numberOfLines === 1}
                minimumFontScale={0.8}
                style={{
                    color: palette.foreground,
                    fontFamily: fontFor(500, locale),
                    fontSize,
                    textAlign: 'center',
                    flexShrink: 1,
                }}>
                {label}
            </Text>
        </AnimatedPressable>
    )
}
