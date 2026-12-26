import { describe, expect, it } from 'bun:test'

import { gesturePose } from './gesture-motion'

const at = ([a, b, c, d, e, f]: readonly number[], x: number, y: number) =>
    [a! * x + c! * y + e!, b! * x + d! * y + f!].map(value => Math.round(value * 100) / 100)

describe('the moments of a gesture', () => {
    it('goes from step to step, and starts again', () => {
        const motion = {
            seconds: 2,
            ease: 'linear',
            steps: [{ at: 0 }, { at: 0.5, x: 10, opacity: 0 }, { at: 1 }],
        } as const
        expect(gesturePose(motion, 0.5)).toMatchObject({ opacity: 0.5 })
        expect(at(gesturePose(motion, 0.5).matrix, 0, 0)).toEqual([5, 0])
        expect(at(gesturePose(motion, 1).matrix, 0, 0)).toEqual([10, 0])
        expect(gesturePose(motion, 2.5)).toEqual(gesturePose(motion, 0.5))
    })

    it('waits for its delay in its first pose', () => {
        const motion = {
            seconds: 1,
            delay: 0.5,
            ease: 'ease',
            steps: [{ at: 0, opacity: 0 }, { at: 1 }],
        } as const
        expect(gesturePose(motion, 0.4).opacity).toBe(0)
        expect(gesturePose(motion, 1).opacity).toBeGreaterThan(0.5)
    })

    it('turns and grows around its point, which stays', () => {
        const motion = {
            seconds: 1,
            ease: 'linear',
            around: [20, 30],
            steps: [{ at: 0, turn: 90, scale: 2 }, { at: 1 }],
        } as const
        const { matrix } = gesturePose(motion, 0)
        expect(at(matrix, 20, 30)).toEqual([20, 30])
        expect(at(matrix, 21, 30)).toEqual([20, 32])
    })

    it('comes back the way it went when it alternates', () => {
        const motion = {
            seconds: 1,
            ease: 'ease-in-out',
            alternate: true,
            steps: [{ at: 0 }, { at: 1, x: 5 }],
        } as const
        expect(gesturePose(motion, 1.25).matrix[4]).toBeCloseTo(
            gesturePose(motion, 0.75).matrix[4],
            6
        )
    })

    it('follows the curves of the web', () => {
        const move = (ease: 'ease' | 'ease-in-out') =>
            gesturePose({ seconds: 1, ease, steps: [{ at: 0 }, { at: 1, x: 1 }] }, 0.25).matrix[4]
        expect(move('ease')).toBeCloseTo(0.4085, 3)
        expect(move('ease-in-out')).toBeCloseTo(0.1292, 3)
    })
})
