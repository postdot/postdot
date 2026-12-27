const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?$/iu

/**
 * The same drawing, its circles and ellipses written as paths. Skia does not measure those two
 * shapes, so a gradient that follows the shape, as almost every gradient does, painted them black.
 */
export function circlesAsPaths(svg: string): string {
    return svg.replace(
        /<(circle|ellipse)\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/\1>)/gu,
        (whole, shape: string, attributes: string, inside?: string) => {
            const read = (name: string): number | null => {
                const value = new RegExp(`\\s${name}="([^"]*)"`, 'u').exec(attributes)?.[1]?.trim()
                if (value === undefined) return 0
                return number.test(value) ? Number.parseFloat(value) : null
            }
            const [cx, cy] = [read('cx'), read('cy')]
            const rx = read(shape === 'circle' ? 'r' : 'rx')
            const ry = read(shape === 'circle' ? 'r' : 'ry')
            // Percentages and automatic radii depend on more than the shape: left as they are.
            if (cx === null || cy === null || !rx || !ry || rx < 0 || ry < 0) return whole
            const others = attributes.replace(/\s(?:cx|cy|r|rx|ry)="[^"]*"/gu, '')
            const half = (to: number) => `A${rx} ${ry} 0 1 1 ${to} ${cy}`
            const path = `<path d="M${cx + rx} ${cy}${half(cx - rx)}${half(cx + rx)}Z"${others}`
            return inside === undefined ? `${path}/>` : `${path}>${inside}</path>`
        }
    )
}
