import type { CropState } from '../model/crop'
import { toFrame, type Frame } from '../model/crop'
import type { PlacedBox } from '../model/geometry'
import type {
    BlurLayer,
    ImageDocument,
    ImageLayer,
    Layer,
    ShapeLayer,
    Size,
    TextLayer,
} from '../model/image-document'
import { displayText, fontCss, layoutText } from '../model/text-layout'
import { newCanvas } from './adjust-pixels'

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
        // It works on what is already drawn, before its own transform applies.
        if (layer.kind === 'blur') paintBlur(ctx, layer, document.page)
        else {
            place(ctx, layer)
            ctx.globalAlpha *= layer.opacity
            paintLayer(ctx, layer, imageFor)
        }
        ctx.restore()
    }
    ctx.restore()
}

function place(ctx: CanvasRenderingContext2D, box: Pick<PlacedBox, 'x' | 'y' | 'rotation'>) {
    ctx.translate(box.x, box.y)
    ctx.rotate((box.rotation * Math.PI) / 180)
}

function paintLayer(
    ctx: CanvasRenderingContext2D,
    layer: Exclude<Layer, BlurLayer>,
    imageFor: ImageFor
) {
    if (layer.kind === 'text') paintText(ctx, layer)
    else if (layer.kind === 'shape') paintShape(ctx, layer)
    else paintImage(ctx, layer, imageFor)
}

function roundedRect(ctx: CanvasRenderingContext2D, width: number, height: number, radius: number) {
    ctx.beginPath()
    ctx.roundRect(0, 0, width, height, Math.min(radius, width / 2, height / 2))
}

/** Lays the whole picture so that its frame falls exactly on a box of this size. */
function paintPicture(
    ctx: CanvasRenderingContext2D,
    image: CanvasImageSource,
    natural: Size,
    frame: Frame,
    box: Size
) {
    ctx.save()
    ctx.translate(box.width / 2, box.height / 2)
    ctx.scale(box.width / frame.width, box.height / frame.height)
    ctx.rotate((frame.angle * Math.PI) / 180)
    if (frame.flip) ctx.scale(-1, 1)
    ctx.drawImage(image, -frame.x, -frame.y, natural.width, natural.height)
    ctx.restore()
}

function paintImage(ctx: CanvasRenderingContext2D, layer: ImageLayer, imageFor: ImageFor) {
    const image = imageFor(layer)
    roundedRect(ctx, layer.width, layer.height, layer.radius)
    if (image === null) {
        ctx.fillStyle = '#88888833'
        ctx.fill()
        return
    }
    if (layer.crop === null) {
        if (layer.radius > 0) ctx.clip()
        ctx.drawImage(image, 0, 0, layer.width, layer.height)
        return
    }
    ctx.clip()
    paintPicture(ctx, image, image, toFrame(layer.crop, image), layer)
}

/** Shows a crop being edited: the document steps back and the whole picture comes forward. */
export function paintCrop(
    ctx: CanvasRenderingContext2D,
    document: ImageDocument,
    layer: ImageLayer,
    { frame, box }: CropState,
    natural: Size,
    imageFor: ImageFor
) {
    ctx.save()
    ctx.globalAlpha = 0.25
    paintDocument(
        ctx,
        { ...document, layers: document.layers.filter(item => item.id !== layer.id) },
        imageFor
    )
    ctx.restore()
    const image = imageFor(layer)
    if (image === null) return
    ctx.save()
    ctx.imageSmoothingQuality = 'high'
    place(ctx, box)
    ctx.globalAlpha = 0.35
    paintPicture(ctx, image, natural, frame, box)
    ctx.globalAlpha = 1
    ctx.beginPath()
    ctx.rect(0, 0, box.width, box.height)
    ctx.clip()
    ctx.clearRect(0, 0, box.width, box.height)
    paintPicture(ctx, image, natural, frame, box)
    ctx.restore()
}

/**
 * Blurs or pixelates what lies under an area, by drawing it small and then large again.
 * Canvas filters would do it too, but Safari does not have them.
 */
function paintBlur(ctx: CanvasRenderingContext2D, layer: BlurLayer, page: Size) {
    const { a, b, e, f } = ctx.getTransform()
    const scale = Math.hypot(a, b)
    const angle = (layer.rotation * Math.PI) / 180
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const xs = [0, layer.width * cos, -layer.height * sin, layer.width * cos - layer.height * sin]
    const ys = [0, layer.width * sin, layer.height * cos, layer.width * sin + layer.height * cos]
    const cell = Math.max(1, layer.amount)
    const margin = layer.effect === 'blur' ? cell * 2 : cell
    // Cells sit on a grid fixed to the page, so they do not crawl as the area moves.
    const snap = (value: number, round: (value: number) => number) => round(value / cell) * cell
    const left = Math.max(0, snap(layer.x + Math.min(...xs) - margin, Math.floor))
    const top = Math.max(0, snap(layer.y + Math.min(...ys) - margin, Math.floor))
    const right = Math.min(page.width, snap(layer.x + Math.max(...xs) + margin, Math.ceil))
    const bottom = Math.min(page.height, snap(layer.y + Math.max(...ys) + margin, Math.ceil))
    const width = right - left
    const height = bottom - top
    if (width <= 0 || height <= 0) return

    // Halving again and again averages every pixel; one large step would skip most of them.
    let small = newCanvas(width * scale, height * scale)
    small.getContext('2d')!.drawImage(ctx.canvas, -(left * scale + e), -(top * scale + f))
    const goal = { width: Math.ceil(width / cell), height: Math.ceil(height / cell) }
    const steps: HTMLCanvasElement[] = []
    while (small.width > goal.width || small.height > goal.height) {
        const next = newCanvas(
            Math.max(goal.width, small.width / 2),
            Math.max(goal.height, small.height / 2)
        )
        next.getContext('2d')!.drawImage(small, 0, 0, next.width, next.height)
        steps.push(small)
        small = next
    }
    if (layer.effect === 'blur') {
        // Growing back by the same steps keeps it smooth instead of showing the cells.
        for (const step of steps.slice(1).toReversed()) {
            const next = step.getContext('2d')!
            next.imageSmoothingQuality = 'high'
            next.clearRect(0, 0, step.width, step.height)
            next.drawImage(small, 0, 0, step.width, step.height)
            small = step
        }
    }
    ctx.save()
    place(ctx, layer)
    roundedRect(ctx, layer.width, layer.height, layer.radius)
    ctx.restore()
    ctx.clip()
    ctx.imageSmoothingEnabled = layer.effect === 'blur'
    ctx.drawImage(small, left, top, width, height)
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
    // Half a pixel short, so that it never shows as a light edge around the picture.
    ctx.fillRect(0.5, 0.5, width - 1, height - 1)
}
