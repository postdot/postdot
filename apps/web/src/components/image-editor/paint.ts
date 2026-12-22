import type {
    ImageDocument,
    ImageLayer,
    Layer,
    ShapeLayer,
    Size,
    TextLayer,
} from './image-document'
import { displayText, fontCss, layoutText } from './text-layout'

export type ImageFor = (layer: ImageLayer) => (CanvasImageSource & Size) | null

/**
 * Draws a document in page pixels. The screen and the exported file both come
 * from here, so what is saved is what was shown.
 */
export function paintDocument(
    ctx: CanvasRenderingContext2D,
    document: ImageDocument,
    imageFor: ImageFor
) {
    const { width, height, color } = document.page
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, width, height)
    ctx.clip()
    if (color !== null) {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, width, height)
    }
    ctx.imageSmoothingQuality = 'high'
    for (const layer of document.layers) {
        if (layer.hidden) continue
        ctx.save()
        ctx.translate(layer.x, layer.y)
        ctx.rotate((layer.rotation * Math.PI) / 180)
        ctx.globalAlpha = layer.opacity
        paintLayer(ctx, layer, imageFor)
        ctx.restore()
    }
    ctx.restore()
}

function paintLayer(ctx: CanvasRenderingContext2D, layer: Layer, imageFor: ImageFor) {
    if (layer.kind === 'text') paintText(ctx, layer)
    else if (layer.kind === 'shape') paintShape(ctx, layer)
    else paintImage(ctx, layer, imageFor)
}

function roundedRect(ctx: CanvasRenderingContext2D, width: number, height: number, radius: number) {
    ctx.beginPath()
    ctx.roundRect(0, 0, width, height, Math.min(radius, width / 2, height / 2))
}

function paintImage(ctx: CanvasRenderingContext2D, layer: ImageLayer, imageFor: ImageFor) {
    const image = imageFor(layer)
    if (layer.radius > 0) {
        roundedRect(ctx, layer.width, layer.height, layer.radius)
        ctx.clip()
    }
    if (image) {
        ctx.drawImage(image, 0, 0, layer.width, layer.height)
    } else {
        ctx.fillStyle = '#88888833'
        ctx.fillRect(0, 0, layer.width, layer.height)
    }
}

export function arrowHead(layer: Pick<ShapeLayer, 'width' | 'strokeWidth'>): number {
    return Math.min(layer.width, Math.max(12, layer.strokeWidth * 3.5))
}

function paintShape(ctx: CanvasRenderingContext2D, layer: ShapeLayer) {
    const { width, height, strokeWidth } = layer
    ctx.lineWidth = strokeWidth
    if (layer.shape === 'line' || layer.shape === 'arrow') {
        if (layer.stroke === null) return
        const middle = height / 2
        ctx.strokeStyle = layer.stroke
        ctx.fillStyle = layer.stroke
        ctx.lineCap = layer.shape === 'line' ? 'round' : 'butt'
        const head = layer.shape === 'arrow' ? arrowHead(layer) : 0
        // One path for shaft and head: a translucent arrow shows no overlap.
        if (layer.shape === 'arrow') {
            const half = strokeWidth / 2
            ctx.beginPath()
            ctx.moveTo(0, middle - half)
            ctx.lineTo(width - head, middle - half)
            ctx.lineTo(width - head, middle - head / 2)
            ctx.lineTo(width, middle)
            ctx.lineTo(width - head, middle + head / 2)
            ctx.lineTo(width - head, middle + half)
            ctx.lineTo(0, middle + half)
            ctx.closePath()
            ctx.fill()
            return
        }
        ctx.beginPath()
        ctx.moveTo(0, middle)
        ctx.lineTo(width, middle)
        ctx.stroke()
        return
    }
    if (layer.shape === 'ellipse') {
        ctx.beginPath()
        ctx.ellipse(width / 2, height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
    } else {
        roundedRect(ctx, width, height, layer.radius)
    }
    if (layer.fill !== null) {
        ctx.fillStyle = layer.fill
        ctx.fill()
    }
    if (layer.stroke !== null && strokeWidth > 0) {
        ctx.strokeStyle = layer.stroke
        ctx.stroke()
    }
}

function paintText(ctx: CanvasRenderingContext2D, layer: TextLayer) {
    const layout = layoutText(layer)
    ctx.font = fontCss(layer)
    ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
    ctx.direction = 'inherit'
    const share = layer.align === 'left' ? 0 : layer.align === 'center' ? 0.5 : 1
    const placed = layout.lines.map((line, index) => ({
        ...line,
        x: (layout.width - line.width) * share,
        top: index * layout.lineHeight,
    }))
    if (layer.background !== null && displayText(layer).trim() !== '') {
        const pad = layer.fontSize * 0.28
        // One path: lines that touch merge instead of darkening where they overlap.
        ctx.beginPath()
        for (const line of placed) {
            if (line.text === '') continue
            ctx.roundRect(
                line.x - pad,
                line.top - pad * 0.35,
                line.width + pad * 2,
                layout.lineHeight + pad * 0.7,
                layer.fontSize * 0.16
            )
        }
        ctx.fillStyle = layer.background
        ctx.fill()
    }
    if (layer.outline && layer.outline.width > 0) {
        ctx.strokeStyle = layer.outline.color
        ctx.lineWidth = layer.outline.width
        ctx.lineJoin = 'round'
        for (const line of placed) ctx.strokeText(line.text, line.x, line.top + layout.baseline)
    }
    ctx.fillStyle = layer.color
    for (const line of placed) ctx.fillText(line.text, line.x, line.top + layout.baseline)
}

let checker: HTMLCanvasElement | null = null

/** The usual checkerboard under a transparent page, at a constant screen size. */
export function paintTransparency(ctx: CanvasRenderingContext2D, width: number, height: number) {
    if (checker === null) {
        checker = document.createElement('canvas')
        checker.width = 16
        checker.height = 16
        const tile = checker.getContext('2d')!
        tile.fillStyle = '#ffffff'
        tile.fillRect(0, 0, 16, 16)
        tile.fillStyle = '#e3e3e3'
        tile.fillRect(0, 0, 8, 8)
        tile.fillRect(8, 8, 8, 8)
    }
    ctx.fillStyle = ctx.createPattern(checker, 'repeat')!
    ctx.fillRect(0, 0, width, height)
}
