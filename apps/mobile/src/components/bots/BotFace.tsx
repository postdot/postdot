import { botFaceLooks, isBotFace } from '@postdot/core/bots'
import { Image } from 'expo-image'
import { useEffect } from 'react'
import Animated, {
    cancelAnimation,
    Easing,
    useAnimatedProps,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withDelay,
    withRepeat,
    withSequence,
    withTiming,
} from 'react-native-reanimated'
import Svg, { Path, Rect } from 'react-native-svg'

import { botPictureSource, hasOwnPicture } from '../../lib/bots'
import { useApp } from '../../lib/state'
import { RADIUS } from '../../lib/theme'

const AnimatedRect = Animated.createAnimatedComponent(Rect)
const EYE = { width: 5, height: 9 } as const

/**
 * The face of a bot, the same as in Studio: a plain shape with two eyes. It blinks while the bot
 * works, unless the phone asks for less movement. Decorative: the name stands beside it.
 */
export function BotFace({
    bot,
    size = 24,
    working = false,
}: {
    readonly bot: { readonly id: string; readonly face: string }
    readonly size?: number
    readonly working?: boolean
}) {
    const { connection } = useApp()
    const picture = botPictureSource(connection, bot)
    if (picture !== null || hasOwnPicture(bot))
        return <BotPicture source={picture} size={size} working={working} />
    return <DrawnFace face={bot.face} size={size} working={working} />
}

/** A picture of their own, from the server or from the phone. */
export function BotPicture({
    source,
    size,
    working = false,
}: {
    readonly source: { readonly uri: string; readonly headers?: Record<string, string> } | null
    readonly size: number
    readonly working?: boolean
}) {
    const still = useReducedMotion()
    const breath = useSharedValue(1)
    const moves = working && !still
    useEffect(() => {
        if (!moves) return
        breath.value = withRepeat(withTiming(0.55, { duration: 1_200 }), -1, true)
        return () => {
            cancelAnimation(breath)
            breath.value = 1
        }
    }, [moves, breath])
    const style = useAnimatedStyle(() => ({ opacity: breath.value }))
    return (
        <Animated.View style={style}>
            <Image
                source={source}
                contentFit="cover"
                cachePolicy="memory-disk"
                accessibilityElementsHidden
                importantForAccessibility="no"
                style={{ width: size, height: size, borderRadius: RADIUS }}
            />
        </Animated.View>
    )
}

export function DrawnFace({
    face,
    size,
    working = false,
}: {
    readonly face: string
    readonly size: number
    readonly working?: boolean
}) {
    const { dark } = useApp()
    const look = botFaceLooks[isBotFace(face) ? face : 'moss']
    const { color, eye } = (dark ? look.dark : undefined) ?? look
    const [left, right, top] = look.eyes
    return (
        <Svg
            width={size}
            height={size}
            viewBox="0 0 64 64"
            accessibilityElementsHidden
            importantForAccessibility="no">
            <Path d={look.shape} fill={color} />
            {working ? (
                <BlinkingEyes left={left} right={right} top={top} color={eye} />
            ) : (
                [left, right].map(x => (
                    <Rect key={x} x={x} y={top} {...EYE} rx={EYE.width / 2} fill={eye} />
                ))
            )}
        </Svg>
    )
}

function BlinkingEyes({
    left,
    right,
    top,
    color,
}: {
    readonly left: number
    readonly right: number
    readonly top: number
    readonly color: string
}) {
    const still = useReducedMotion()
    const open = useSharedValue(1)
    useEffect(() => {
        if (still) return
        const quick = { duration: 90, easing: Easing.out(Easing.quad) }
        open.value = withRepeat(
            withDelay(1_500, withSequence(withTiming(0.12, quick), withTiming(1, quick))),
            -1
        )
        return () => {
            cancelAnimation(open)
            open.value = 1
        }
    }, [still, open])
    const eye = useAnimatedProps(() => ({
        height: EYE.height * open.value,
        y: top + (EYE.height * (1 - open.value)) / 2,
    }))
    return [left, right].map(x => (
        <AnimatedRect
            key={x}
            x={x}
            width={EYE.width}
            rx={EYE.width / 2}
            fill={color}
            animatedProps={eye}
        />
    ))
}
