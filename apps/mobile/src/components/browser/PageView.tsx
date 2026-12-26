import { pointerTravelMs, type BrowserActionEvent } from '@postdot/core/assistant-browser'
import { Canvas, Image as Picture, type SkImage } from '@shopify/react-native-skia'
import { useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated, {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withDelay,
    withSequence,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'

import type { BrowserView } from '../../lib/assistant-browser'
import { dragZoom, NO_ZOOM, pinchZoom, underFinger, type Zoom } from '../../lib/picture-zoom'
import { useApp } from '../../lib/state'
import { circle } from '../../lib/theme'
import { useTouches } from '../image-editor/touches'

/** The page goes on after the finger left, and slows down as on the phone. */
const SLOWDOWN = 0.95
const STILL_SPEED = 0.05
const RING = 24

/**
 * The live page: its picture, what the Assistant points at, and the fingers of the person. A tap
 * is a click and a drag scrolls, as on any page.
 */
export function PageView({
    view,
    picture,
    width,
    height,
    page,
    action,
    label,
    address,
    onTap,
}: {
    readonly view: BrowserView
    readonly picture: SharedValue<SkImage | null>
    readonly width: number
    readonly height: number
    /** The size the page believes it has, which positions are given in. */
    readonly page: { readonly width: number; readonly height: number }
    readonly action: { readonly event: BrowserActionEvent; readonly at: number } | null
    readonly label: string
    /** Another page begins at its own size. */
    readonly address: string
    /** How far down the picture, for the keyboard not to cover it. */
    readonly onTap: (y: number) => void
}) {
    const glide = useRef<ReturnType<typeof requestAnimationFrame> | null>(null)
    const settle = () => {
        if (glide.current !== null) cancelAnimationFrame(glide.current)
        glide.current = null
    }
    useEffect(() => settle, [])

    const zoom = useRef(NO_ZOOM)
    const drawn = useSharedValue(NO_ZOOM)
    const enlarge = (next: Zoom) => {
        zoom.current = next
        drawn.set(next)
    }
    const enlarged = useAnimatedStyle(() => {
        const { scale, x, y } = drawn.get()
        return { transform: [{ translateX: x }, { translateY: y }, { scale }] }
    })
    useEffect(() => enlarge(NO_ZOOM), [address, width, height])

    const touches = useTouches({
        drag: start => {
            const gliding = glide.current !== null
            settle()
            let last = { ...start, at: Date.now() }
            let speed = { x: 0, y: 0 }
            const spot = underFinger(zoom.current, start)
            const at = { x: spot.x / width, y: spot.y / height }
            const scroll = (dx: number, dy: number) => {
                const moved = dragZoom(zoom.current, dx, dy, { width, height })
                if (zoom.current.scale > 1) enlarge(moved.zoom)
                view.scroll(at.x, at.y, moved.left.x / width, moved.left.y / height)
            }
            return {
                move: to => {
                    const now = Date.now()
                    const passed = now - last.at
                    if (passed < 16) return
                    const dx = last.x - to.x
                    const dy = last.y - to.y
                    speed = { x: dx / passed, y: dy / passed }
                    last = { ...to, at: now }
                    scroll(dx, dy)
                },
                end: moved => {
                    if (!moved) {
                        // The finger that stops a page in motion does not press on it.
                        if (gliding) return
                        onTap(start.y)
                        return view.tap(at.x, at.y)
                    }
                    if (Date.now() - last.at > 80) return
                    let before = Date.now()
                    const step = () => {
                        const now = Date.now()
                        const passed = Math.min(64, now - before)
                        before = now
                        const slower = SLOWDOWN ** (passed / 16)
                        speed = { x: speed.x * slower, y: speed.y * slower }
                        if (Math.hypot(speed.x, speed.y) < STILL_SPEED) return settle()
                        scroll(speed.x * passed, speed.y * passed)
                        glide.current = requestAnimationFrame(step)
                    }
                    glide.current = requestAnimationFrame(step)
                },
                cancel: () => undefined,
            }
        },
        pinch: start => {
            settle()
            const from = zoom.current
            return {
                move: ({ center, factor }) =>
                    enlarge(pinchZoom(from, start, center, factor, { width, height })),
                end: () => undefined,
            }
        },
    })

    return (
        <GestureDetector gesture={touches}>
            <View
                accessible
                accessibilityLabel={label}
                // Positions on a page are counted from its left, in every language.
                style={{ width, height, direction: 'ltr', overflow: 'hidden' }}>
                <Animated.View style={[{ width, height, transformOrigin: 'left top' }, enlarged]}>
                    <Canvas style={{ width, height }}>
                        <Picture
                            image={picture}
                            x={0}
                            y={0}
                            width={width}
                            height={height}
                            fit="fill"
                        />
                    </Canvas>
                    <AssistantHand action={action} width={width} height={height} page={page} />
                </Animated.View>
            </View>
        </GestureDetector>
    )
}

/** Where the Assistant points, and what it touches: it goes there, then the frame fades. */
function AssistantHand({
    action,
    width,
    height,
    page,
}: {
    readonly action: { readonly event: BrowserActionEvent; readonly at: number } | null
    readonly width: number
    readonly height: number
    readonly page: { readonly width: number; readonly height: number }
}) {
    const { theme } = useApp()
    const reducedMotion = useReducedMotion()
    const x = useSharedValue(0)
    const y = useSharedValue(0)
    const shown = useSharedValue(0)
    const pulse = useSharedValue(0)
    const frame = useSharedValue(0)
    const last = useRef<{ x: number; y: number; at: number } | null>(null)
    const scaleX = width / Math.max(1, page.width)
    const scaleY = height / Math.max(1, page.height)

    useEffect(() => {
        if (action === null) {
            last.current = null
            shown.set(0)
            return
        }
        const { event, at } = action
        if (event.point !== undefined) {
            const to = { x: event.point.x * scaleX, y: event.point.y * scaleY }
            const from = last.current
            const duration =
                from === null
                    ? 0
                    : pointerTravelMs({
                          distancePx: Math.hypot(to.x - from.x, to.y - from.y),
                          sinceLastMs: at - from.at,
                          reducedMotion,
                      })
            last.current = { ...to, at }
            x.set(withTiming(to.x, { duration }))
            y.set(withTiming(to.y, { duration }))
            shown.set(1)
            if (!reducedMotion && (event.action === 'click' || event.action === 'submit'))
                pulse.set(
                    withDelay(
                        duration,
                        withSequence(
                            withTiming(0, { duration: 0 }),
                            withTiming(1, { duration: 600 })
                        )
                    )
                )
        }
        if (event.rect !== undefined)
            frame.set(
                withSequence(
                    withTiming(1, { duration: 0 }),
                    withDelay(
                        reducedMotion ? 1_500 : 0,
                        withTiming(0, { duration: reducedMotion ? 0 : 1_500 })
                    )
                )
            )
        // Only an action moves the hand, not a page that changes size.
    }, [action])

    const hand = useAnimatedStyle(() => ({
        opacity: shown.get(),
        transform: [{ translateX: x.get() }, { translateY: y.get() }],
    }))
    const ring = useAnimatedStyle(() => ({
        opacity: pulse.get() === 0 ? 0.7 : 0.7 * (1 - pulse.get()),
        transform: [{ scale: 1 + pulse.get() * 1.2 }],
    }))
    const outline = useAnimatedStyle(() => ({ opacity: frame.get() }))
    const rect = action?.event.rect

    return (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {rect === undefined ? null : (
                <Animated.View
                    style={[
                        {
                            position: 'absolute',
                            transform: [
                                { translateX: rect.x * scaleX - 4 },
                                { translateY: rect.y * scaleY - 4 },
                            ],
                            width: rect.width * scaleX + 8,
                            height: rect.height * scaleY + 8,
                            backgroundColor: `${theme.accent}33`,
                        },
                        outline,
                    ]}
                />
            )}
            <Animated.View style={[{ position: 'absolute' }, hand]}>
                <Animated.View
                    style={[
                        {
                            position: 'absolute',
                            width: RING,
                            height: RING,
                            marginStart: -RING / 2,
                            marginTop: -RING / 2,
                            borderRadius: circle(RING),
                            borderWidth: 2,
                            borderColor: '#1c1c1c',
                        },
                        ring,
                    ]}
                />
                <Svg width={18} height={26} viewBox="0 0 12 20">
                    <Path
                        d="M1 1 L1 15.5 L4.6 12.3 L7 18.6 L9.2 17.6 L6.8 11.4 L10.8 11.4 Z"
                        fill="#1c1c1c"
                        stroke="#ffffff"
                        strokeWidth={1.4}
                        strokeLinejoin="round"
                    />
                </Svg>
            </Animated.View>
        </View>
    )
}
