import type { ReactElement } from 'react'
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg'

import { useApp } from '../../lib/state'
import { providerBrandMark, providerLabel, type ProviderBrandElement } from './provider-brand-marks'

function elementFill(element: ProviderBrandElement, monochrome: string): string {
    if (element.fill === undefined || element.fill === 'currentColor') return monochrome
    return element.fill
}

function renderElement(
    element: ProviderBrandElement,
    index: number,
    monochrome: string
): ReactElement {
    const fill = elementFill(element, monochrome)
    const opacity = element.opacity
    switch (element.kind) {
        case 'path':
            return (
                <Path
                    key={index}
                    d={element.d}
                    fill={fill}
                    fillRule={element.fillRule === 'evenodd' ? 'evenodd' : undefined}
                    clipRule={element.clipRule === 'evenodd' ? 'evenodd' : undefined}
                    opacity={opacity}
                />
            )
        case 'circle':
            return (
                <Circle
                    key={index}
                    cx={element.cx}
                    cy={element.cy}
                    r={element.r}
                    fill={fill}
                    opacity={opacity}
                />
            )
        case 'rect':
            return (
                <Rect
                    key={index}
                    x={element.x}
                    y={element.y}
                    width={element.width}
                    height={element.height}
                    rx={element.rx}
                    fill={fill}
                    opacity={opacity}
                />
            )
        case 'ellipse':
            return (
                <Ellipse
                    key={index}
                    cx={element.cx}
                    cy={element.cy}
                    rx={element.rx}
                    ry={element.ry}
                    fill={fill}
                    opacity={opacity}
                />
            )
    }
}

/**
 * The real brand mark for a built-in publishing provider, drawn from the
 * vendored vector data in provider-brand-marks.ts (the same marks the web
 * app renders). Full-color marks keep their brand fills; monochrome marks
 * (currentColor in the source sets) take `color`, which is the ink of the theme. Hand-set channels with no
 * built-in profile render nothing, so callers can fall back to a monogram.
 */
export function ProviderLogo({
    profileId,
    size = 24,
    color,
}: {
    readonly profileId: string
    readonly size?: number
    readonly color?: string
}): ReactElement | null {
    const { theme } = useApp()
    const mark = providerBrandMark(profileId)
    if (mark === null) return null
    const label = providerLabel(profileId)
    return (
        <Svg
            width={size}
            height={size}
            viewBox={`0 0 ${mark.width} ${mark.height}`}
            accessibilityLabel={label ?? undefined}
            accessible={label !== null}
            accessibilityRole={label !== null ? 'image' : undefined}>
            {mark.elements.map((element, index) =>
                renderElement(element, index, color ?? theme.ink)
            )}
        </Svg>
    )
}
