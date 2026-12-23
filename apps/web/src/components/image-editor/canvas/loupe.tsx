import type { Point } from '@postdot/image-model'
import { useImperativeHandle, useRef, type Ref } from 'react'

const CELLS = 11
const CELL = 9
const SIZE = CELLS * CELL

export interface LoupeHandle {
    /** Follows the pointer with the pixels around it; no color hides it. */
    readonly show: (source: HTMLCanvasElement, at: Point, color: string | null) => void
    readonly hide: () => void
}

/** The pixels under the pointer, large enough to choose one. Drawn without a render per move. */
export function Loupe({ ref }: { readonly ref: Ref<LoupeHandle> }) {
    const box = useRef<HTMLDivElement>(null)
    const lens = useRef<HTMLCanvasElement>(null)
    const code = useRef<HTMLSpanElement>(null)
    const hide = () => {
        box.current!.style.visibility = 'hidden'
    }
    useImperativeHandle(ref, () => ({
        hide,
        show(source, at, color) {
            if (color === null) return hide()
            const ratio = source.width / source.clientWidth
            const half = Math.floor(CELLS / 2)
            const ctx = lens.current!.getContext('2d')!
            ctx.imageSmoothingEnabled = false
            ctx.clearRect(0, 0, SIZE, SIZE)
            ctx.drawImage(
                source,
                Math.floor(at.x * ratio) - half,
                Math.floor(at.y * ratio) - half,
                CELLS,
                CELLS,
                0,
                0,
                SIZE,
                SIZE
            )
            // Beside the pointer, on the side where there is room.
            const right = at.x + SIZE + 32 > source.clientWidth
            const above = at.y + SIZE + 56 > source.clientHeight
            const { style } = box.current!
            style.transform = `translate(${at.x + (right ? -SIZE - 20 : 20)}px, ${at.y + (above ? -SIZE - 44 : 20)}px)`
            style.visibility = 'visible'
            style.setProperty('--picked', color)
            code.current!.textContent = color.slice(1).toUpperCase()
        },
    }))
    return (
        <div
            ref={box}
            aria-hidden="true"
            className="pointer-events-none invisible absolute top-0 left-0 z-20 overflow-hidden rounded-md bg-surface-overlay shadow-overlay">
            <div className="relative">
                <canvas ref={lens} width={SIZE} height={SIZE} className="block" />
                <span
                    className="absolute border border-white shadow-[0_0_0_1px_#000]"
                    style={{
                        left: ((CELLS - 1) / 2) * CELL,
                        top: ((CELLS - 1) / 2) * CELL,
                        width: CELL,
                        height: CELL,
                    }}
                />
            </div>
            <div className="flex h-6 items-center gap-1.5 px-1.5 text-[0.6875rem] tabular-nums">
                <span className="size-3 rounded-sm bg-(--picked) shadow-[inset_0_0_0_1px_rgb(128_128_128/0.35)]" />
                <span ref={code} />
            </div>
        </div>
    )
}
