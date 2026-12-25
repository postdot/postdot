import {
    assistantGestures,
    GESTURE_VIEW,
    type AssistantGesture as Gesture,
    type GestureMotion,
    type GestureNode,
    type GestureTone,
} from '@postdot/core/assistant-gestures'
import { cn } from '@postdot/ui/lib/utils'
import { useEffect, useRef } from 'react'

import { useReducedMotion } from '@/lib/use-reduced-motion'

const paint: Record<GestureTone, string> = {
    ink: 'currentColor',
    hole: 'var(--gesture-hole, var(--background))',
    accent: 'var(--gesture-accent)',
    soft: 'var(--gesture-soft)',
    white: '#fff',
}

/** The steps as keyframes; every one says everything, so that none jumps to a default. */
function keyframes({ steps, around: [cx, cy] = [0, 0], ease }: GestureMotion): Keyframe[] {
    return steps.map(({ at, x = 0, y = 0, scale = 1, turn = 0, opacity = 1, drawn = 1 }) => {
        const [across, down] = typeof scale === 'number' ? [scale, scale] : scale
        return {
            offset: at,
            easing: ease,
            opacity,
            strokeDashoffset: 1 - drawn,
            transform:
                `translate(${cx + x}px, ${cy + y}px) rotate(${turn}deg) ` +
                `scale(${across}, ${down}) translate(${-cx}px, ${-cy}px)`,
        }
    })
}

const draws = (motion: GestureMotion) => motion.steps.some(({ drawn }) => drawn !== undefined)

/** Draws a node and keeps its motion, in document order, for the effect that plays them. */
function draw(node: GestureNode, key: number, motions: GestureMotion[]) {
    const { motion } = node
    if (motion) motions.push(motion)
    const moving = motion ? { 'data-gesture-motion': motions.length - 1 } : {}
    if (node.shape === 'group') {
        const { x = 0, y = 0 } = node
        const inside = (
            <g key={key} {...moving}>
                {node.nodes.map((child, index) => draw(child, index, motions))}
            </g>
        )
        return x === 0 && y === 0 ? (
            inside
        ) : (
            <g key={key} transform={`translate(${x} ${y})`}>
                {inside}
            </g>
        )
    }
    const look = {
        ...moving,
        fill: node.fill ? paint[node.fill] : 'none',
        stroke: node.stroke ? paint[node.stroke] : undefined,
        strokeWidth: node.width,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        opacity: node.opacity,
        ...(motion && draws(motion) ? { pathLength: 1, strokeDasharray: 1 } : {}),
    } as const
    if (node.shape === 'path') return <path key={key} d={node.d} {...look} />
    if (node.shape === 'circle')
        return <circle key={key} cx={node.cx} cy={node.cy} r={node.r} {...look} />
    return (
        <rect
            key={key}
            x={node.x}
            y={node.y}
            width={node.across}
            height={node.down}
            rx={node.rx}
            {...look}
        />
    )
}

/**
 * The logo doing what the Assistant does. Decorative: its word always stands beside it. It keeps a
 * still pose for people who asked for less motion. `--gesture-hole` is the surface behind it.
 */
export function AssistantGesture({
    gesture,
    className,
}: {
    readonly gesture: Gesture
    readonly className?: string
}) {
    const drawing = useRef<SVGSVGElement>(null)
    const still = useReducedMotion()
    const motions: GestureMotion[] = []
    const nodes = assistantGestures[gesture].map((node, index) => draw(node, index, motions))
    const playing = useRef(motions)
    playing.current = motions
    useEffect(() => {
        if (still) return
        const running = [
            ...(drawing.current?.querySelectorAll<SVGElement>('[data-gesture-motion]') ?? []),
        ].flatMap(part => {
            const motion = playing.current[Number(part.dataset.gestureMotion)]
            if (!motion || typeof part.animate !== 'function') return []
            return part.animate(keyframes(motion), {
                duration: motion.seconds * 1_000,
                delay: (motion.delay ?? 0) * 1_000,
                direction: motion.alternate ? 'alternate' : 'normal',
                iterations: Infinity,
                fill: 'both',
            })
        })
        return () => running.forEach(animation => animation.cancel())
    }, [gesture, still])
    const { x, y, width, height } = GESTURE_VIEW
    return (
        <svg
            ref={drawing}
            key={gesture}
            viewBox={`${x} ${y} ${width} ${height}`}
            aria-hidden="true"
            data-assistant-gesture={gesture}
            className={cn('w-[34px] shrink-0 overflow-visible text-foreground', className)}>
            {nodes}
        </svg>
    )
}
