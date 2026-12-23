import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react'

import type { Bounds, Point } from '../model/geometry'
import type { Size } from '../model/image-document'

export interface View {
    scale: number
    x: number
    y: number
}

const MIN_SCALE = 0.05
const MAX_SCALE = 16

function fitView(subject: Bounds, area: Size): View {
    // The floating toolbar sits on the bottom edge: leave it its own room.
    const side = area.width < 640 ? 16 : 40
    const top = area.width < 640 ? 16 : 32
    const bottom = 80
    const scale = Math.max(
        MIN_SCALE,
        Math.min(
            1,
            (area.width - side * 2) / subject.width,
            (area.height - top - bottom) / subject.height
        )
    )
    return {
        scale,
        x: (area.width - subject.width * scale) / 2 - subject.x * scale,
        y: top + (area.height - top - bottom - subject.height * scale) / 2 - subject.y * scale,
    }
}

/** Where the subject sits in the work area: fitted until someone zooms or pans. */
export function useCanvasView({ x, y, width, height }: Bounds) {
    const [area, setArea] = useState<Size>({ width: 0, height: 0 })
    const [free, setFree] = useState<View | null>(null)
    const fitted = useMemo(
        () => fitView({ x, y, width, height }, area),
        [x, y, width, height, area]
    )
    const view = free ?? fitted
    useEffect(() => setFree(null), [x, y, width, height])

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

/** Follows the size of the work area, and pans or zooms with the wheel. */
export function useCanvasSurface(
    container: RefObject<HTMLElement | null>,
    { view, setArea, setView, zoomTo }: CanvasView
) {
    useLayoutEffect(() => {
        const node = container.current!
        const measure = () => setArea({ width: node.clientWidth, height: node.clientHeight })
        const observer = new ResizeObserver(measure)
        observer.observe(node)
        measure()
        return () => observer.disconnect()
    }, [container, setArea])

    // React attaches wheel listeners as passive, which could not stop the page zoom.
    useEffect(() => {
        const node = container.current!
        const wheel = (event: WheelEvent) => {
            event.preventDefault()
            const rect = node.getBoundingClientRect()
            if (event.ctrlKey || event.metaKey) {
                const by = Math.min(50, Math.max(-50, event.deltaY))
                zoomTo(view.scale * Math.exp(-by * 0.008), {
                    x: event.clientX - rect.left,
                    y: event.clientY - rect.top,
                })
                return
            }
            const unit = event.deltaMode === 1 ? 16 : 1
            const [dx, dy] =
                event.shiftKey && event.deltaX === 0
                    ? [event.deltaY, 0]
                    : [event.deltaX, event.deltaY]
            setView({ ...view, x: view.x - dx * unit, y: view.y - dy * unit })
        }
        node.addEventListener('wheel', wheel, { passive: false })
        return () => node.removeEventListener('wheel', wheel)
    }, [container, view, setView, zoomTo])
}

/** Redraws once per frame, in page units, on a bitmap as sharp as the screen. */
export function useCanvasPainting(
    canvas: RefObject<HTMLCanvasElement | null>,
    { view, area }: CanvasView,
    draw: (ctx: CanvasRenderingContext2D) => void,
    dependencies: readonly unknown[]
) {
    useLayoutEffect(() => {
        const node = canvas.current!
        const ratio = window.devicePixelRatio || 1
        const width = Math.round(area.width * ratio)
        const height = Math.round(area.height * ratio)
        const frame = requestAnimationFrame(() => {
            // Resizing clears and reallocates the bitmap: only when it really changed.
            if (node.width !== width) node.width = width
            if (node.height !== height) node.height = height
            const ctx = node.getContext('2d')!
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
            ctx.clearRect(0, 0, area.width, area.height)
            ctx.translate(view.x, view.y)
            ctx.scale(view.scale, view.scale)
            draw(ctx)
        })
        return () => cancelAnimationFrame(frame)
        // `draw` is a new function each time; what it reads is listed by the caller.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [canvas, view, area, ...dependencies])
}
