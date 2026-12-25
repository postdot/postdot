import type { GestureMotion } from '@postdot/core/assistant-gestures'

/** Where a part of the logo is at a moment, ready for a native drawing. */
export interface GesturePose {
    readonly matrix: [number, number, number, number, number, number]
    readonly opacity: number
    /** How much of a stroke is drawn, from 0 to 1. */
    readonly drawn: number
}

/** The timing curves of CSS, so that the phone moves as Studio does. */
const curves = {
    linear: null,
    ease: [0.25, 0.1, 0.25, 1],
    'ease-in-out': [0.42, 0, 0.58, 1],
} as const

function eased(ease: GestureMotion['ease'], share: number): number {
    'worklet'
    const curve = curves[ease]
    if (curve === null || share <= 0 || share >= 1) return share
    const [x1, y1, x2, y2] = curve
    const along = (first: number, second: number, t: number) =>
        3 * first * t * (1 - t) * (1 - t) + 3 * second * t * t * (1 - t) + t * t * t
    let low = 0
    let high = 1
    for (let step = 0; step < 14; step += 1) {
        const middle = (low + high) / 2
        if (along(x1, x2, middle) < share) low = middle
        else high = middle
    }
    return along(y1, y2, (low + high) / 2)
}

/** The pose of a motion, `elapsed` seconds after the gesture began. */
export function gesturePose(motion: GestureMotion, elapsed: number): GesturePose {
    'worklet'
    const { steps, seconds, ease } = motion
    const time = Math.max(0, elapsed - (motion.delay ?? 0)) / seconds
    const turnCount = Math.floor(time)
    const share = time - turnCount
    const at = motion.alternate && turnCount % 2 === 1 ? 1 - share : share
    let index = 0
    while (index < steps.length - 2 && (steps[index + 1]?.at ?? 1) <= at) index += 1
    const from = steps[index]!
    const to = steps[index + 1] ?? from
    const span = to.at - from.at
    // A loop that comes back eases the way it went, mirrored.
    const part = eased(ease, span <= 0 ? 0 : (at - from.at) / span)
    const mix = (a: number, b: number) => a + (b - a) * part
    const across = (scale: typeof from.scale, side: 0 | 1) =>
        scale === undefined ? 1 : typeof scale === 'number' ? scale : scale[side]

    const x = mix(from.x ?? 0, to.x ?? 0)
    const y = mix(from.y ?? 0, to.y ?? 0)
    const scaleX = mix(across(from.scale, 0), across(to.scale, 0))
    const scaleY = mix(across(from.scale, 1), across(to.scale, 1))
    const angle = (mix(from.turn ?? 0, to.turn ?? 0) * Math.PI) / 180
    const centerX = motion.around?.[0] ?? 0
    const centerY = motion.around?.[1] ?? 0
    const a = Math.cos(angle) * scaleX
    const b = Math.sin(angle) * scaleX
    const c = -Math.sin(angle) * scaleY
    const d = Math.cos(angle) * scaleY
    return {
        matrix: [
            a,
            b,
            c,
            d,
            centerX + x - a * centerX - c * centerY,
            centerY + y - b * centerX - d * centerY,
        ],
        opacity: mix(from.opacity ?? 1, to.opacity ?? 1),
        drawn: mix(from.drawn ?? 1, to.drawn ?? 1),
    }
}
