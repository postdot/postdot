import {
    boundsOf,
    effectsReach,
    GRAIN_STRENGTH,
    GRAIN_TILE,
    grainSize,
    grainTile,
    hasEffects,
    type BlurLayer,
    type CropState,
    displayText,
    type Frame,
    type ImageDocument,
    type ImageLayer,
    type Layer,
    type PlacedBox,
    type ShapeLayer,
    type Size,
    type TextLayer,
    type VectorLayer,
    toFrame,
    arrowHead,
    drawnApart,
    isFilled,
    traceStroke,
    type DrawingLayer,
    boxPath,
    PATH_MITER,
    pathApart,
    tracePath,
    type PathLayer,
} from '@postdot/image-model'

import { newCanvas, paintPlatform } from './platform'
import { fontCss, layoutText } from './text-layout'

export type ImageFor = (layer: ImageLayer | VectorLayer) => (CanvasImageSource & Size) | null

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
            ctx.globalAlpha *= layer.opacity
            const apart =
                hasEffects(layer) ||
                (layer.kind === 'drawing' && drawnApart(layer)) ||
                (layer.kind === 'path' && pathApart(layer))
            if (apart)
                paintWithEffects(ctx, layer, document.page, imageFor)
            else {
                place(ctx, layer)
                paintLayer(ctx, layer, imageFor)
            }
        }
        ctx.restore()
    }
    ctx.restore()
}

/** What an object draws outside its box: strokes, labels, letters that lean out. */
function overflow(layer: Exclude<Layer, BlurLayer>): number {
    if (layer.kind === 'text') return layer.fontSize * 0.5 + (layer.outline?.width ?? 0)
    return layer.kind === 'shape' || layer.kind === 'path' ? layer.strokeWidth * 2 : 0
}

/** Draws an object apart, finishes it, then lays it on the page with its shadow. */
function paintWithEffects(
    ctx: CanvasRenderingContext2D,
    layer: Exclude<Layer, BlurLayer>,
    page: Size,
    imageFor: ImageFor
) {
    const { a, b, e, f } = ctx.getTransform()
    const scale = Math.hypot(a, b)
    const height = layer.kind === 'text' ? layoutText(layer).height : layer.height
    const bounds = boundsOf([{ ...layer, height }])
    const around = overflow(layer) + layer.soften * 1.5
    const reach = effectsReach(layer)
    // Only the part that can show, or whose shadow can.
    const left = Math.floor(Math.max(-reach * scale, (bounds.x - around) * scale + e))
    const top = Math.floor(Math.max(-reach * scale, (bounds.y - around) * scale + f))
    const right = Math.min(
        ctx.canvas.width + reach * scale,
        (bounds.x + bounds.width + around) * scale + e
    )
    const bottom = Math.min(
        ctx.canvas.height + reach * scale,
        (bounds.y + bounds.height + around) * scale + f
    )
    if (right <= left || bottom <= top) return
    let picture = newCanvas(Math.ceil(right - left), Math.ceil(bottom - top))
    const apart = picture.getContext('2d')!
    apart.setTransform(scale, 0, 0, scale, e - left, f - top)
    apart.imageSmoothingQuality = 'high'
    place(apart, layer)
    paintLayer(apart, layer, imageFor)
    if (layer.soften > 0) picture = softened(picture, (layer.soften * scale) / 2)
    if (layer.grain > 0) {
        const grained = picture.getContext('2d')!
        const size = scale * grainSize(page)
        grained.setTransform(size, 0, 0, size, e - left, f - top)
        grained.globalCompositeOperation = 'source-atop'
        grained.globalAlpha = (layer.grain / 100) * GRAIN_STRENGTH
        grained.fillStyle = grained.createPattern(grainPicture(), 'repeat')!
        grained.fillRect(
            (left - e) / size,
            (top - f) / size,
            picture.width / size,
            picture.height / size
        )
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    if (layer.shadow) {
        ctx.shadowColor = layer.shadow.color
        ctx.shadowOffsetX = layer.shadow.x * scale
        ctx.shadowOffsetY = layer.shadow.y * scale
        ctx.shadowBlur = layer.shadow.blur * scale
    }
    ctx.drawImage(picture, left, top)
}

let grain: HTMLCanvasElement | null = null

function grainPicture(): HTMLCanvasElement {
    if (grain === null) {
        grain = newCanvas(GRAIN_TILE, GRAIN_TILE)
        grain
            .getContext('2d')!
            .putImageData(
                paintPlatform().createImageData(grainTile(), GRAIN_TILE, GRAIN_TILE),
                0,
                0
            )
    }
    return grain
}

/** A canvas out of focus. Safari has no canvas filters: small and large again comes close. */
function softened(source: HTMLCanvasElement, sigma: number): HTMLCanvasElement {
    const target = newCanvas(source.width, source.height)
    const ctx = target.getContext('2d')!
    if ('filter' in ctx) {
        ctx.filter = `blur(${sigma}px)`
        ctx.drawImage(source, 0, 0)
        ctx.filter = 'none'
        return target
    }
    const cell = Math.max(1, sigma * 1.8)
    const goal = { width: Math.ceil(source.width / cell), height: Math.ceil(source.height / cell) }
    const small = shrunk(source, goal, true)
    const smooth = target.getContext('2d')!
    smooth.imageSmoothingQuality = 'high'
    smooth.drawImage(small, 0, 0, target.width, target.height)
    return target
}

/**
 * A canvas at one pixel per cell. Halving again and again averages every pixel; one large step
 * would skip most of them. Growing back by the same steps keeps it smooth instead of showing
 * the cells.
 */
function shrunk(source: HTMLCanvasElement, goal: Size, smooth: boolean): HTMLCanvasElement {
    let small = source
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
    if (!smooth) return small
    for (const step of steps.slice(1).toReversed()) {
        const next = step.getContext('2d')!
        next.imageSmoothingQuality = 'high'
        next.clearRect(0, 0, step.width, step.height)
        next.drawImage(small, 0, 0, step.width, step.height)
        small = step
    }
    return small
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
    else if (layer.kind === 'vector') paintVector(ctx, layer, imageFor)
    else if (layer.kind === 'drawing') paintDrawing(ctx, layer)
    else if (layer.kind === 'path') paintPath(ctx, layer)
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

function paintVector(ctx: CanvasRenderingContext2D, layer: VectorLayer, imageFor: ImageFor) {
    const drawing = imageFor(layer)
    if (drawing !== null) ctx.drawImage(drawing, 0, 0, layer.width, layer.height)
}

function paintDrawing(ctx: CanvasRenderingContext2D, { view, strokes, ...box }: DrawingLayer) {
    ctx.scale(box.width / view.width, box.height / view.height)
    ctx.translate(-view.x, -view.y)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const stroke of strokes) {
        // An eraser takes away what is under it: `drawnApart` made sure that is only the drawing.
        ctx.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over'
        ctx.beginPath()
        traceStroke(stroke, ctx)
        if (isFilled(stroke)) {
            ctx.fillStyle = stroke.color
            ctx.fill()
            continue
        }
        ctx.strokeStyle = stroke.tool === 'eraser' ? '#000000' : stroke.color
        ctx.lineWidth = stroke.size
        ctx.stroke()
    }
    ctx.globalCompositeOperation = 'source-over'
}

function paintPath(ctx: CanvasRenderingContext2D, layer: PathLayer) {
    ctx.beginPath()
    tracePath(boxPath(layer), layer.closed, ctx)
    if (layer.fill !== null) {
        ctx.fillStyle = layer.fill
        ctx.fill()
    }
    if (layer.stroke === null || layer.strokeWidth <= 0) return
    ctx.strokeStyle = layer.stroke
    ctx.lineWidth = layer.strokeWidth
    ctx.lineCap = layer.cap
    ctx.lineJoin = layer.join
    ctx.miterLimit = PATH_MITER
    ctx.stroke()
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

    const under = newCanvas(width * scale, height * scale)
    under.getContext('2d')!.drawImage(ctx.canvas, -(left * scale + e), -(top * scale + f))
    const goal = { width: Math.ceil(width / cell), height: Math.ceil(height / cell) }
    const small = shrunk(under, goal, layer.effect === 'blur')
    ctx.save()
    place(ctx, layer)
    roundedRect(ctx, layer.width, layer.height, layer.radius)
    ctx.restore()
    ctx.clip()
    ctx.imageSmoothingEnabled = layer.effect === 'blur'
    ctx.drawImage(small, left, top, width, height)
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
        checker = newCanvas(16, 16)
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
