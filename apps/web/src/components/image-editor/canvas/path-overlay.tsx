import {
    cornerPoint,
    isSmooth,
    pagePath,
    tracePath,
    type PathLayer,
    type PathPoint,
    type Point,
} from '@postdot/image-model'

import { shownHandles } from './path-gestures'

const handle = 'fill-white stroke-primary dark:stroke-[#2457d6]'
const held = 'fill-primary stroke-white dark:fill-[#2457d6]'

/** A line that shows on any picture: a light edge under the color of what is picked. */
function Line({ d, edge = true }: { readonly d: string; readonly edge?: boolean }) {
    return (
        <g className="fill-none" strokeLinejoin="round" strokeLinecap="round">
            {edge ? <path d={d} stroke="#ffffff" strokeWidth={3} strokeOpacity={0.6} /> : null}
            <path d={d} className="stroke-primary dark:stroke-[#2457d6]" strokeWidth={1.5} />
        </g>
    )
}

/**
 * The points of a path and their handles, at one size whatever the zoom. A corner is a square,
 * a smooth point is round.
 */
export function PathOverlay({
    layer,
    picked,
    toScreen,
    next = null,
    closes = false,
    ghost = null,
}: {
    readonly layer: PathLayer
    readonly picked: readonly number[]
    readonly toScreen: (point: Point) => Point
    /** Where the next point of a path being drawn would go. */
    readonly next?: Point | null
    readonly closes?: boolean
    /** Where a press would add a point. */
    readonly ghost?: Point | null
}) {
    const points = pagePath(layer)
    const written = (list: readonly PathPoint[], closed: boolean) => {
        let d = ''
        const put = (letter: string, ...at: number[]) => {
            d += letter
            for (let index = 0; index < at.length; index += 2) {
                const { x, y } = toScreen({ x: at[index]!, y: at[index + 1]! })
                d += `${x.toFixed(2)} ${y.toFixed(2)} `
            }
        }
        tracePath(list, closed, {
            moveTo: (...at) => put('M', ...at),
            lineTo: (...at) => put('L', ...at),
            bezierCurveTo: (...at) => put('C', ...at),
            closePath: () => put('Z'),
        })
        return d
    }
    const last = points.at(-1)!
    const unit = toScreen({ x: 1, y: 0 }).x - toScreen({ x: 0, y: 0 }).x
    // Over a line wide enough to be seen by itself, the edge would only change its color.
    const thin = layer.stroke === null || layer.strokeWidth * unit < 3
    const target = closes ? points[0]! : next && cornerPoint(next)
    return (
        <g data-path-points={points.length}>
            {target ? <Line d={written([last, target], false)} /> : null}
            {points.length > 1 ? <Line d={written(points, layer.closed)} edge={thin} /> : null}
            {shownHandles(points, layer.closed, picked).map(({ index, side, at }) => {
                const [foot, end] = [toScreen(points[index]!), toScreen(at)]
                return (
                    <g key={`${index} ${side}`}>
                        <Line d={`M${foot.x} ${foot.y}L${end.x} ${end.y}`} />
                        <circle
                            cx={end.x}
                            cy={end.y}
                            r={3.5}
                            className={handle}
                            strokeWidth={1.5}
                        />
                    </g>
                )
            })}
            {points.map((point, index) => {
                const { x, y } = toScreen(point)
                const on = picked.includes(index) || (closes && index === 0)
                const size = on ? 10 : 8
                return (
                    <rect
                        key={index}
                        data-path-point={isSmooth(point) ? 'smooth' : 'corner'}
                        x={x - size / 2}
                        y={y - size / 2}
                        width={size}
                        height={size}
                        rx={isSmooth(point) ? size / 2 : 1.5}
                        className={on ? held : handle}
                        strokeWidth={1.5}
                    />
                )
            })}
            {closes ? (
                <circle
                    cx={toScreen(points[0]!).x}
                    cy={toScreen(points[0]!).y}
                    r={9}
                    className="fill-none stroke-primary dark:stroke-[#2457d6]"
                    strokeWidth={1.5}
                />
            ) : null}
            {ghost ? (
                <circle
                    cx={toScreen(ghost).x}
                    cy={toScreen(ghost).y}
                    r={4}
                    className={handle}
                    strokeWidth={1.5}
                />
            ) : null}
        </g>
    )
}
