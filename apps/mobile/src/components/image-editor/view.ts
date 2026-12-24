import type { Bounds, Point, Size } from '@postdot/image-model'

/** Where the page stands on the screen. */
export interface View {
    readonly x: number
    readonly y: number
    readonly scale: number
}

const MARGIN = 20
/** Handles always stand on the edges of a crop: clear of where Android listens for "back". */
export const CROP_SIDE = 40
const MIN_SCALE = 0.02
const MAX_SCALE = 16

/** Shows a part of the page whole, in the middle of the stage. */
export function fitView(stage: Size, area: Bounds, side = MARGIN): View {
    const scale = Math.max(
        MIN_SCALE,
        Math.min((stage.width - side * 2) / area.width, (stage.height - MARGIN * 2) / area.height)
    )
    return {
        scale,
        x: (stage.width - area.width * scale) / 2 - area.x * scale,
        y: (stage.height - area.height * scale) / 2 - area.y * scale,
    }
}

/** Two fingers hold two points of the page: it follows them both. */
export function pinchView(view: View, from: Point, to: Point, factor: number): View {
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor))
    const applied = scale / view.scale
    return {
        scale,
        x: to.x - (from.x - view.x) * applied,
        y: to.y - (from.y - view.y) * applied,
    }
}

export const toPage = (view: View, point: Point): Point => ({
    x: (point.x - view.x) / view.scale,
    y: (point.y - view.y) / view.scale,
})

export const toScreen = (view: View, point: Point): Point => ({
    x: view.x + point.x * view.scale,
    y: view.y + point.y * view.scale,
})
