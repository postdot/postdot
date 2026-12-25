import {
    assistantGestures,
    GESTURE_VIEW,
    type AssistantGesture,
    type GestureMotion,
    type GestureNode,
    type GestureTone,
} from '@postdot/core/assistant-gestures'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import Animated, {
    useAnimatedProps,
    useFrameCallback,
    useReducedMotion,
    useSharedValue,
    type SharedValue,
} from 'react-native-reanimated'
import Svg, { Circle, G, Path, Rect } from 'react-native-svg'

import { gesturePose } from '../../lib/gesture-motion'
import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'

const AnimatedGroup = Animated.createAnimatedComponent(G)
const AnimatedPath = Animated.createAnimatedComponent(Path)

type Clock = SharedValue<number>

/** A part that moves as one piece. */
function Moving({
    motion,
    clock,
    children,
}: {
    readonly motion: GestureMotion
    readonly clock: Clock
    readonly children: ReactNode
}) {
    const pose = useAnimatedProps(() => {
        const { matrix, opacity } = gesturePose(motion, clock.value)
        return { matrix, opacity }
    })
    return <AnimatedGroup animatedProps={pose}>{children}</AnimatedGroup>
}

/** A stroke that draws itself. */
function Drawn({
    motion,
    clock,
    length,
    ...look
}: {
    readonly motion: GestureMotion
    readonly clock: Clock
    readonly length: number
} & React.ComponentProps<typeof Path>) {
    const line = useAnimatedProps(() => ({
        strokeDashoffset: length * (1 - gesturePose(motion, clock.value).drawn),
    }))
    return <AnimatedPath {...look} strokeDasharray={[length, length]} animatedProps={line} />
}

function Part({
    node,
    clock,
    colors,
}: {
    readonly node: GestureNode
    /** Without one, the logo keeps a still pose. */
    readonly clock: Clock | null
    readonly colors: Record<GestureTone, string>
}) {
    const { motion } = node
    const moved = (part: ReactNode) =>
        motion && clock ? (
            <Moving motion={motion} clock={clock}>
                {part}
            </Moving>
        ) : (
            part
        )
    if (node.shape === 'group')
        return (
            <G x={node.x ?? 0} y={node.y ?? 0}>
                {moved(
                    <G>
                        {node.nodes.map((child, index) => (
                            <Part key={index} node={child} clock={clock} colors={colors} />
                        ))}
                    </G>
                )}
            </G>
        )
    const look = {
        fill: node.fill ? colors[node.fill] : 'none',
        ...(node.stroke ? { stroke: colors[node.stroke], strokeWidth: node.width ?? 1 } : {}),
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        opacity: node.opacity ?? 1,
    } as const
    if (node.shape === 'circle')
        return moved(<Circle cx={node.cx} cy={node.cy} r={node.r} {...look} />)
    if (node.shape === 'rect')
        return moved(
            <Rect
                x={node.x}
                y={node.y}
                width={node.across}
                height={node.down}
                rx={node.rx}
                {...look}
            />
        )
    if (motion && clock && node.length !== undefined)
        return moved(
            <Drawn motion={motion} clock={clock} length={node.length} d={node.d} {...look} />
        )
    return moved(<Path d={node.d} {...look} />)
}

/**
 * The logo doing what the Assistant does, the same drawing as in Studio. Decorative: its word
 * stands beside it. `on` is the surface behind it.
 */
export function Gesture({
    gesture,
    width = 38,
    on,
}: {
    readonly gesture: AssistantGesture
    readonly width?: number
    readonly on?: string
}) {
    const { theme } = useApp()
    const still = useReducedMotion()
    const clock = useSharedValue(0)
    useFrameCallback(({ timeSinceFirstFrame }) => {
        clock.value = timeSinceFirstFrame / 1000
    }, !still)
    const colors = {
        ink: theme.ink,
        hole: on ?? theme.background,
        accent: theme.gestureAccent,
        soft: theme.gestureSoft,
        white: '#ffffff',
    }
    const { x, y, width: across, height: down } = GESTURE_VIEW
    return (
        <Svg
            key={gesture}
            width={width}
            height={(width * down) / across}
            viewBox={`${x} ${y} ${across} ${down}`}
            accessible={false}
            importantForAccessibility="no-hide-descendants">
            {assistantGestures[gesture].map((node, index) => (
                <Part key={index} node={node} clock={still ? null : clock} colors={colors} />
            ))}
        </Svg>
    )
}

/** What the Assistant is doing: the logo and its word. */
export function GestureLine({
    gesture,
    label,
}: {
    readonly gesture: AssistantGesture
    readonly label: string
}) {
    const { theme, locale } = useApp()
    return (
        <View
            accessibilityLiveRegion="polite"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 38 }}>
            <Gesture gesture={gesture} />
            <Text
                style={{
                    flex: 1,
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 15,
                }}>
                {label}
            </Text>
        </View>
    )
}
