import type { Point } from '@postdot/image-model'
import { useMemo, useRef } from 'react'
import { Gesture } from 'react-native-gesture-handler'

/** What one finger does, from where it landed. */
export interface Drag {
    move: (to: Point) => void
    /** `moved` is false for a tap. */
    end: (moved: boolean) => void
    cancel: () => void
}

/** What two fingers do: the point between them, how far apart they went, how much they turned. */
export interface Pinch {
    move: (to: { center: Point; factor: number; degrees: number }) => void
    end: () => void
}

export interface TouchHandlers {
    drag: (at: Point) => Drag
    pinch: (center: Point, fingers: readonly [Point, Point]) => Pinch
}

/** A finger never stays perfectly still: under this distance it is a tap. */
const SLOP = 6

interface Finger {
    readonly id: number
    readonly x: number
    readonly y: number
}

const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const apart = (a: Point, b: Point) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
const turn = (a: Point, b: Point) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI

/**
 * One finger drags, two fingers pinch, and a second finger takes over from the
 * first without lifting it. The handlers are read when a touch starts, so they
 * always see the latest document.
 */
export function useTouches(handlers: TouchHandlers) {
    const latest = useRef(handlers)
    latest.current = handlers
    const drag = useRef<{ act: Drag; start: Point; moved: boolean } | null>(null)
    const pinch = useRef<{
        act: Pinch
        distance: number
        angle: number
        ids: readonly [number, number]
    } | null>(null)

    return useMemo(() => {
        const finish = () => {
            pinch.current?.act.end()
            pinch.current = null
        }
        return Gesture.Manual()
            .runOnJS(true)
            .onTouchesDown((event, manager) => {
                const fingers = event.allTouches as readonly Finger[]
                if (fingers.length === 1) {
                    const start = { x: fingers[0]!.x, y: fingers[0]!.y }
                    drag.current = { act: latest.current.drag(start), start, moved: false }
                    manager.activate()
                } else if (fingers.length === 2) {
                    drag.current?.act.cancel()
                    drag.current = null
                    const [a, b] = fingers as [Finger, Finger]
                    pinch.current = {
                        act: latest.current.pinch(middle(a, b), [a, b]),
                        distance: apart(a, b),
                        angle: turn(a, b),
                        ids: [a.id, b.id],
                    }
                }
            })
            .onTouchesMove(event => {
                const fingers = event.allTouches as readonly Finger[]
                const two = pinch.current
                if (two !== null) {
                    const a = fingers.find(finger => finger.id === two.ids[0])
                    const b = fingers.find(finger => finger.id === two.ids[1])
                    if (a === undefined || b === undefined) return
                    two.act.move({
                        center: middle(a, b),
                        factor: apart(a, b) / two.distance,
                        degrees: turn(a, b) - two.angle,
                    })
                    return
                }
                const one = drag.current
                const finger = fingers[0]
                if (one === null || finger === undefined) return
                const far = Math.hypot(finger.x - one.start.x, finger.y - one.start.y)
                if (!one.moved && far < SLOP) return
                one.moved = true
                one.act.move({ x: finger.x, y: finger.y })
            })
            .onTouchesUp((event, manager) => {
                const left = event.numberOfTouches
                if (pinch.current !== null && left < 2) finish()
                if (left > 0) return
                drag.current?.act.end(drag.current.moved)
                drag.current = null
                manager.end()
            })
            .onTouchesCancelled((_event, manager) => {
                finish()
                drag.current?.act.cancel()
                drag.current = null
                manager.end()
            })
    }, [])
}
