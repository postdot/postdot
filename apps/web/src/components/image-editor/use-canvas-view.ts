import { useCallback, useEffect, useMemo, useState } from 'react'

import type { Point } from './geometry'
import type { Size } from './image-document'

export interface View {
    scale: number
    x: number
    y: number
}

const MIN_SCALE = 0.05
const MAX_SCALE = 16

function fitView(page: Size, area: Size): View {
    // The floating toolbar sits on the bottom edge: leave it its own room.
    const side = area.width < 640 ? 16 : 40
    const top = area.width < 640 ? 16 : 32
    const bottom = 80
    const scale = Math.max(
        MIN_SCALE,
        Math.min(
            1,
            (area.width - side * 2) / page.width,
            (area.height - top - bottom) / page.height
        )
    )
    return {
        scale,
        x: (area.width - page.width * scale) / 2,
        y: top + (area.height - top - bottom - page.height * scale) / 2,
    }
}

/** Where the page sits in the work area: fitted until someone zooms or pans. */
export function useCanvasView(page: Size) {
    const [area, setArea] = useState<Size>({ width: 0, height: 0 })
    const [free, setFree] = useState<View | null>(null)
    const { width, height } = page
    const fitted = useMemo(() => fitView({ width, height }, area), [width, height, area])
    const view = free ?? fitted
    useEffect(() => setFree(null), [width, height])

    const zoomTo = useCallback(
        (scale: number, at: Point = { x: area.width / 2, y: area.height / 2 }) =>
            setFree(current => {
                const from = current ?? fitted
                const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
                const ratio = next / from.scale
                return {
                    scale: next,
                    x: at.x - (at.x - from.x) * ratio,
                    y: at.y - (at.y - from.y) * ratio,
                }
            }),
        [area, fitted]
    )
    const fit = useCallback(() => setFree(null), [])
    return { view, area, setArea, setView: setFree, zoomTo, fit }
}

export type CanvasView = ReturnType<typeof useCanvasView>
