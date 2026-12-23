import { describe, expect, it } from 'bun:test'

import {
    isCovered,
    mirror,
    openCrop,
    pictureCorners,
    resetCrop,
    resizeFrame,
    setRatio,
    slide,
    straighten,
    toCrop,
    toFrame,
    turnLeft,
    zoomPicture,
    type CropState,
} from './crop'
import { boxCenter, type PlacedBox } from './geometry'

const image = { width: 1200, height: 800 }
const box: PlacedBox = { x: 100, y: 50, width: 600, height: 400, rotation: 0 }
const open = (placed = box) => openCrop(placed, null, image)
const ratioOf = ({ frame }: CropState) => frame.width / frame.height
const near = (a: { x: number; y: number }[], b: { x: number; y: number }[]) =>
    a.forEach((point, index) => {
        expect(point.x).toBeCloseTo(b[index]!.x, 4)
        expect(point.y).toBeCloseTo(b[index]!.y, 4)
    })

describe('crop', () => {
    it('enlarges the picture under a frame that stays, and never past its edges', () => {
        const near = zoomPicture(open(), image, 2)
        expect(near.box).toEqual(box)
        expect(near.frame.width).toBeCloseTo(600, 4)
        expect(ratioOf(near)).toBeCloseTo(1.5, 4)
        const far = zoomPicture(near, image, 0.1)
        expect(far.frame.width).toBeCloseTo(1200, 4)
        expect(isCovered(far.frame, image)).toBe(true)
    })

    it('leaves an untouched picture without a crop and reads back a stored one', () => {
        expect(toCrop(open().frame, image)).toBeNull()
        const state = straighten(setRatio(open(), image, 1), image, 7)
        const stored = toCrop(state.frame, image)!
        const read = toFrame(stored, image)
        for (const key of ['x', 'y', 'width', 'height', 'angle'] as const)
            expect(read[key]).toBeCloseTo(state.frame[key], 6)
    })

    it('never shows past the picture, whatever is asked', () => {
        const states: CropState[] = []
        for (const rotation of [0, 35]) {
            let state = open({ ...box, rotation })
            states.push((state = resizeFrame(state, image, 'left', { x: 300, y: 200 }, false)))
            states.push((state = straighten(state, image, 31)))
            states.push((state = slide(state, image, 900, -700)))
            states.push(
                (state = resizeFrame(state, image, 'bottom-right', { x: 5000, y: 4000 }, false))
            )
            states.push((state = turnLeft(state)))
            states.push((state = mirror(state)))
            states.push((state = resizeFrame(state, image, 'top', { x: 0, y: -4000 }, true)))
            states.push((state = setRatio(state, image, 9 / 16)))
        }
        for (const state of states) {
            expect(isCovered(state.frame, image)).toBe(true)
            // The box on the page keeps the proportions of the frame it shows.
            expect(state.box.width / state.box.height).toBeCloseTo(ratioOf(state), 4)
        }
    })

    it('keeps the picture still while an edge moves, even tilted', () => {
        const start = straighten(open({ ...box, rotation: 20 }), image, 10)
        const before = pictureCorners(start, image)
        near(
            pictureCorners(resizeFrame(start, image, 'right', { x: 420, y: 300 }, false), image),
            before
        )
        near(
            pictureCorners(resizeFrame(start, image, 'top-left', { x: 260, y: 230 }, true), image),
            before
        )
    })

    it('follows the pointer when the picture is dragged', () => {
        const start = setRatio(open(), image, 1)
        const moved = slide(start, image, 40, 0)
        const [from] = pictureCorners(start, image)
        const [to] = pictureCorners(moved, image)
        expect(to!.x - from!.x).toBeCloseTo(40, 5)
        expect(moved.box).toEqual(start.box)
    })

    it('loses nothing when several ratios and angles are tried', () => {
        const start = open()
        const tried = [1, 16 / 9, 9 / 16, 3 / 2].reduce(
            (state, ratio) => setRatio(state, image, ratio),
            start
        )
        expect(tried.frame.width).toBeCloseTo(1200, 4)
        const level = [30, -12, 0].reduce((state, angle) => straighten(state, image, angle), start)
        expect(level.frame.width).toBeCloseTo(1200, 4)
    })

    it('comes back after four quarter turns or two flips', () => {
        const start = resizeFrame(open(), image, 'right', { x: 500, y: 200 }, false)
        const turned = turnLeft(turnLeft(turnLeft(turnLeft(start))))
        expect(turned.frame.angle).toBeCloseTo(0, 6)
        near(pictureCorners(turned, image), pictureCorners(start, image))
        expect(mirror(mirror(start)).frame).toEqual(start.frame)
    })

    it('resets to the whole picture where it was', () => {
        const start = resizeFrame(open(), image, 'left', { x: 400, y: 200 }, false)
        const whole = resetCrop(start, image)
        expect(toCrop(whole.frame, image)).toBeNull()
        near([whole.box, boxCenter(whole.box)], [box, boxCenter(box)])
    })

    it('starts from what the page shows of a photo that overflows it', () => {
        const window: PlacedBox = { x: 0, y: 0, width: 400, height: 400, rotation: 0 }
        const photo: PlacedBox = { x: -100, y: 0, width: 600, height: 400, rotation: 0 }
        const state = openCrop(photo, null, image, window)
        expect(state.frame).toMatchObject({ x: 600, y: 400, width: 800, height: 800 })
        expect(state.box).toEqual(window)
    })
})
