import {
    boxCenter,
    resizePlacedBox,
    toLocal,
    type PlacedBox,
    type Point,
    type ResizeHandle,
} from './geometry'

interface Size {
    width: number
    height: number
}

/**
 * The part of an image a layer shows, as a frame laid on the picture: its center and
 * size are shares of the original, `angle` turns the picture under the frame and `flip`
 * mirrors it. The original file is never rewritten.
 */
export interface Crop {
    x: number
    y: number
    width: number
    height: number
    angle: number
    flip: boolean
}

/** The same frame in pixels of the original. */
export interface Frame {
    x: number
    y: number
    width: number
    height: number
    angle: number
    flip: boolean
}

export const FULL_CROP: Crop = { x: 0.5, y: 0.5, width: 1, height: 1, angle: 0, flip: false }

export function toFrame(crop: Crop | null, image: Size): Frame {
    const { x, y, width, height, ...turn } = crop ?? FULL_CROP
    return {
        ...turn,
        x: x * image.width,
        y: y * image.height,
        width: width * image.width,
        height: height * image.height,
    }
}

/** Null for the untouched picture. */
export function toCrop(frame: Frame, image: Size): Crop | null {
    const crop = {
        x: frame.x / image.width,
        y: frame.y / image.height,
        width: frame.width / image.width,
        height: frame.height / image.height,
        angle: frame.angle,
        flip: frame.flip,
    }
    const same = (['x', 'y', 'width', 'height', 'angle'] as const).every(
        key => Math.abs(crop[key] - FULL_CROP[key]) < 1e-6
    )
    return same && !crop.flip ? null : crop
}

const radians = (degrees: number) => (degrees * Math.PI) / 180

/** Half of the room the turned frame takes along the axes of the picture. */
function reach(frame: Frame) {
    const cos = Math.abs(Math.cos(radians(frame.angle)))
    const sin = Math.abs(Math.sin(radians(frame.angle)))
    return {
        x: (frame.width * cos + frame.height * sin) / 2,
        y: (frame.width * sin + frame.height * cos) / 2,
    }
}

const SLACK = 1e-6

export function isCovered(frame: Frame, image: Size): boolean {
    const { x, y } = reach(frame)
    const slack = SLACK * Math.max(image.width, image.height)
    return (
        frame.x - x >= -slack &&
        frame.y - y >= -slack &&
        frame.x + x <= image.width + slack &&
        frame.y + y <= image.height + slack
    )
}

/** The nearest frame without empty corners: shrunk if it must be, then moved inside. */
export function contain(frame: Frame, image: Size): Frame {
    const wide = reach(frame)
    const scale = Math.min(1, image.width / (wide.x * 2), image.height / (wide.y * 2))
    const next = { ...frame, width: frame.width * scale, height: frame.height * scale }
    const { x, y } = reach(next)
    return {
        ...next,
        x: Math.min(image.width - x, Math.max(x, next.x)),
        y: Math.min(image.height - y, Math.max(y, next.y)),
    }
}

/** A shift along the axes of the frame, in the axes of the picture. */
function toPicture(frame: Frame, dx: number, dy: number): Point {
    const angle = radians(frame.angle)
    const x = dx * Math.cos(angle) + dy * Math.sin(angle)
    const y = -dx * Math.sin(angle) + dy * Math.cos(angle)
    return { x: frame.flip ? -x : x, y }
}

function toFrameAxes(frame: Frame, dx: number, dy: number): Point {
    const angle = radians(frame.angle)
    const x = frame.flip ? -dx : dx
    return {
        x: x * Math.cos(angle) - dy * Math.sin(angle),
        y: x * Math.sin(angle) + dy * Math.cos(angle),
    }
}

/** A crop being edited: the frame, and where it sits on the page. */
export interface CropState {
    frame: Frame
    box: PlacedBox
    /** What ratios and angles start from, so that trying several loses nothing. */
    rest: { frame: Frame; box: PlacedBox }
    ratio: number | null
}

function centered(box: PlacedBox, center: Point, width: number, height: number): PlacedBox {
    const angle = radians(box.rotation)
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    return {
        x: center.x - (width * cos - height * sin) / 2,
        y: center.y - (width * sin + height * cos) / 2,
        width,
        height,
        rotation: box.rotation,
    }
}

/** Moves the box with its frame while the picture stays still on the page. */
function follow(box: PlacedBox, from: Frame, to: Frame): PlacedBox {
    const scale = box.width / from.width
    const shift = toFrameAxes(from, to.x - from.x, to.y - from.y)
    const angle = radians(box.rotation)
    const middle = boxCenter(box)
    const center = {
        x: middle.x + (shift.x * Math.cos(angle) - shift.y * Math.sin(angle)) * scale,
        y: middle.y + (shift.x * Math.sin(angle) + shift.y * Math.cos(angle)) * scale,
    }
    return centered(box, center, to.width * scale, to.height * scale)
}

const settle = (state: Omit<CropState, 'rest'>): CropState => ({
    ...state,
    rest: { frame: state.frame, box: state.box },
})

/** Opens a layer. `window` is the part of it the page lets through, when it is cut. */
export function openCrop(
    box: PlacedBox,
    crop: Crop | null,
    image: Size,
    window: PlacedBox = box
): CropState {
    const frame = toFrame(crop, image)
    const scale = frame.width / box.width
    const middle = boxCenter(box)
    const target = boxCenter(window)
    const shift = toPicture(frame, (target.x - middle.x) * scale, (target.y - middle.y) * scale)
    const next =
        window === box
            ? frame
            : contain(
                  {
                      ...frame,
                      x: frame.x + shift.x,
                      y: frame.y + shift.y,
                      width: window.width * scale,
                      height: window.height * scale,
                  },
                  image
              )
    return settle({ frame: next, box: window, ratio: null })
}

/** Slides the picture under the frame, by a page distance. */
export function slide(state: CropState, image: Size, dx: number, dy: number): CropState {
    const angle = radians(-state.box.rotation)
    const scale = state.frame.width / state.box.width
    const shift = toPicture(
        state.frame,
        (dx * Math.cos(angle) - dy * Math.sin(angle)) * scale,
        (dx * Math.sin(angle) + dy * Math.cos(angle)) * scale
    )
    const frame = contain(
        { ...state.frame, x: state.frame.x - shift.x, y: state.frame.y - shift.y },
        image
    )
    return settle({ ...state, frame })
}

/** Enlarges the picture under a frame that stays where it is, as two fingers do. */
export function zoomPicture(state: CropState, image: Size, factor: number): CropState {
    const least = 8 / Math.min(state.frame.width, state.frame.height)
    const share = Math.max(least, 1 / factor)
    const frame = contain(
        {
            ...state.frame,
            width: state.frame.width * share,
            height: state.frame.height * share,
        },
        image
    )
    return settle({ ...state, frame })
}

/** Moves one edge or corner of the frame; the picture stays still and bounds it. */
export function resizeFrame(
    state: CropState,
    image: Size,
    handle: ResizeHandle,
    pointer: Point,
    keepRatio: boolean
): CropState {
    const { frame, box } = state
    const scale = frame.width / box.width
    // Eight pixels of the picture, unless the frame is already smaller.
    const least = Math.min(8 / scale, box.width, box.height)
    const wanted = resizePlacedBox(box, handle, pointer, { minWidth: least, minHeight: least })
    let { width, height } = wanted
    let { x: left, y: top } = toLocal(box, wanted)
    if (keepRatio) {
        const ratio = box.width / box.height
        const sideways = handle === 'left' || handle === 'right'
        const upright = handle === 'top' || handle === 'bottom'
        const grown = Math.max(width / box.width, height / box.height)
        const share = sideways ? width / box.width : upright ? height / box.height : grown
        width = box.width * share
        height = width / ratio
        left = handle.includes('left')
            ? box.width - width
            : sideways || !upright
              ? 0
              : (box.width - width) / 2
        top = handle.includes('top')
            ? box.height - height
            : upright || !sideways
              ? 0
              : (box.height - height) / 2
    }
    // In shares of the change, so that it can stop where the picture ends.
    const at = (across: number, down: number): Frame => {
        const next = {
            width: box.width + (width - box.width) * across,
            height: box.height + (height - box.height) * down,
        }
        const shift = toPicture(
            frame,
            (left * across + (next.width - box.width) / 2) * scale,
            (top * down + (next.height - box.height) / 2) * scale
        )
        return {
            ...frame,
            x: frame.x + shift.x,
            y: frame.y + shift.y,
            width: next.width * scale,
            height: next.height * scale,
        }
    }
    let next: Frame
    if (keepRatio) {
        const share = furthest(value => isCovered(at(value, value), image))
        next = at(share, share)
    } else {
        const across = furthest(value => isCovered(at(value, 0), image))
        const down = furthest(value => isCovered(at(across, value), image))
        next = at(across, down)
    }
    return settle({ ...state, frame: next, box: follow(box, frame, next) })
}

/** The largest share, from 0 to 1, that still holds. */
function furthest(holds: (share: number) => boolean): number {
    if (holds(1)) return 1
    let low = 0
    let high = 1
    for (let step = 0; step < 24; step += 1) {
        const middle = (low + high) / 2
        if (holds(middle)) low = middle
        else high = middle
    }
    return low
}

/** Gives the frame a ratio, around the same center and as large as before. */
export function setRatio(state: CropState, image: Size, ratio: number | null): CropState {
    if (ratio === null) return { ...state, ratio }
    const from = { ...state.rest.frame, angle: state.frame.angle }
    const area = from.width * from.height
    const width = Math.sqrt(area * ratio)
    const frame = contain({ ...from, width, height: width / ratio }, image)
    return { ...state, ratio, frame, box: follow(state.rest.box, from, frame) }
}

/** The quarter turns of an angle, and the few degrees left to straighten. */
export function splitAngle(angle: number): { quarter: number; fine: number } {
    const quarter = Math.round(angle / 90) * 90
    return { quarter, fine: angle - quarter }
}

/** Tilts the picture; it grows under the frame just enough to leave no empty corner. */
export function straighten(state: CropState, image: Size, fine: number): CropState {
    const { quarter } = splitAngle(state.frame.angle)
    const size = state.frame.width / state.frame.height
    const from = state.rest.frame
    const width = Math.sqrt(from.width * from.height * size)
    const frame = contain(
        {
            ...from,
            angle: quarter + Math.min(45, Math.max(-45, fine)),
            width,
            height: width / size,
        },
        image
    )
    return { ...state, frame }
}

/** Turns picture and frame together, a quarter counterclockwise. */
export function turnLeft(state: CropState): CropState {
    const { frame, box } = state
    return settle({
        ratio: state.ratio && 1 / state.ratio,
        frame: {
            ...frame,
            angle: normalize(frame.angle - 90),
            width: frame.height,
            height: frame.width,
        },
        box: centered(box, boxCenter(box), box.height, box.width),
    })
}

export function mirror(state: CropState): CropState {
    const { frame } = state
    return settle({
        ...state,
        frame: { ...frame, angle: normalize(-frame.angle), flip: !frame.flip },
    })
}

const normalize = (angle: number) => {
    const turned = ((angle % 360) + 360) % 360
    return turned > 180 ? turned - 360 : turned
}

/** Back to the whole picture, at the scale it has now. */
export function resetCrop(state: CropState, image: Size): CropState {
    const { frame, box } = state
    const whole = toFrame(null, image)
    const scale = box.width / frame.width
    const level = { ...frame, angle: 0, flip: false }
    const next = follow(
        { ...box, width: frame.width * scale, height: frame.height * scale },
        level,
        whole
    )
    return settle({ frame: whole, box: next, ratio: null })
}

/** The corners of the whole picture on the page, clockwise. */
export function pictureCorners(state: CropState, image: Size): Point[] {
    const { frame, box } = state
    const scale = box.width / frame.width
    const angle = radians(box.rotation)
    const middle = boxCenter(box)
    return [
        [0, 0],
        [image.width, 0],
        [image.width, image.height],
        [0, image.height],
    ].map(([x, y]) => {
        const local = toFrameAxes(frame, x! - frame.x, y! - frame.y)
        return {
            x: middle.x + (local.x * Math.cos(angle) - local.y * Math.sin(angle)) * scale,
            y: middle.y + (local.x * Math.sin(angle) + local.y * Math.cos(angle)) * scale,
        }
    })
}
