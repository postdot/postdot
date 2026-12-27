/** How a picture is enlarged under two fingers: its scale, and where its corner went. */
export interface Zoom {
    readonly scale: number
    readonly x: number
    readonly y: number
}

interface Size {
    readonly width: number
    readonly height: number
}

interface Spot {
    readonly x: number
    readonly y: number
}

export const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 }
const MOST = 4

const within = (value: number, least: number) => Math.min(0, Math.max(least, value))

/** The picture always covers its place. */
const covering = ({ scale, x, y }: Zoom, { width, height }: Size): Zoom => ({
    scale,
    x: within(x, width * (1 - scale)),
    y: within(y, height * (1 - scale)),
})

/** What was between the fingers when they landed stays between them. */
export function pinchZoom(from: Zoom, start: Spot, to: Spot, factor: number, size: Size): Zoom {
    const scale = Math.min(MOST, Math.max(1, from.scale * factor))
    const grown = scale / from.scale
    return covering(
        { scale, x: to.x - (start.x - from.x) * grown, y: to.y - (start.y - from.y) * grown },
        size
    )
}

/** A drag moves the enlarged picture. What is left at its edge is for the page to scroll. */
export function dragZoom(from: Zoom, dx: number, dy: number, size: Size) {
    const zoom = covering({ scale: from.scale, x: from.x - dx, y: from.y - dy }, size)
    return {
        zoom,
        left: {
            x: (dx - (from.x - zoom.x)) / from.scale,
            y: (dy - (from.y - zoom.y)) / from.scale,
        },
    }
}

/** The point of the picture under a finger. */
export const underFinger = ({ scale, x, y }: Zoom, spot: Spot): Spot => ({
    x: (spot.x - x) / scale,
    y: (spot.y - y) / scale,
})
