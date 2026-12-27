// cspell:ignore XYWH Alphaf Unpremul
import {
    alignShare,
    arrowHead,
    colorMatrix,
    displayText,
    GRAIN_STRENGTH,
    GRAIN_TILE,
    grainSize,
    grainTile,
    hasEffects,
    isAdjusted,
    isOpenShape,
    layersBounds,
    toFrame,
    drawnApart,
    isFilled,
    traceStroke,
    type DrawingLayer,
    boxPath,
    PATH_MITER,
    tracePath,
    type PathLayer,
    type PathPoint,
    type BlurLayer,
    type CropState,
    type Frame,
    type ImageDocument,
    type ImageLayer,
    type Layer,
    type PlacedBox,
    type ShapeLayer,
    type Size,
    type TextLayer,
    type VectorLayer,
} from '@postdot/image-model'
import {
    AlphaType,
    BlendMode,
    ClipOp,
    ColorType,
    FilterMode,
    MipmapMode,
    PaintStyle,
    Skia,
    StrokeCap,
    StrokeJoin,
    TileMode,
    type SkCanvas,
    type SkImage,
    type SkPaint,
    type SkSVG,
} from '@shopify/react-native-skia'

import { drawLine, layoutText } from './fonts'
import { layerHeight } from './measure'
import { circlesAsPaths } from './svg-shapes'

export type ImageFor = (assetId: string) => SkImage | null

export function fillPaint(color: string): SkPaint {
    const paint = Skia.Paint()
    paint.setAntiAlias(true)
    paint.setColor(Skia.Color(color))
    return paint
}

export function strokePaint(color: string, width: number): SkPaint {
    const paint = fillPaint(color)
    paint.setStyle(PaintStyle.Stroke)
    paint.setStrokeWidth(width)
    return paint
}

/**
 * Draws a document in page pixels, as Studio's `paint.ts` does. The screen and
 * the saved file both come from here, so what is saved is what was shown.
 */
export function paintDocument(canvas: SkCanvas, document: ImageDocument, imageFor: ImageFor): void {
    const { width, height, color } = document.page
    canvas.save()
    canvas.clipRect(Skia.XYWHRect(0, 0, width, height), ClipOp.Intersect, true)
    if (color !== null) canvas.drawRect(Skia.XYWHRect(0, 0, width, height), fillPaint(color))
    document.layers.forEach((layer, index) => {
        if (layer.hidden) return
        canvas.save()
        if (layer.kind === 'blur') {
            paintBlur(
                canvas,
                layer,
                { ...document, layers: document.layers.slice(0, index) },
                imageFor
            )
        } else {
            const finished =
                layer.opacity < 1 ||
                hasEffects(layer) ||
                (layer.kind === 'drawing' && drawnApart(layer))
            if (finished) canvas.saveLayer(finishPaint(layer))
            if (layer.soften > 0) canvas.saveLayer(softPaint(layer.soften))
            canvas.save()
            place(canvas, layer)
            paintLayer(canvas, layer, imageFor)
            canvas.restore()
            if (layer.soften > 0) canvas.restore()
            if (layer.grain > 0) {
                const { x, y, width: across, height: down } = layersBounds([layer], layerHeight)
                const around = layer.soften * 1.5 + MAX_OVERFLOW
                canvas.drawRect(
                    Skia.XYWHRect(x - around, y - around, across + around * 2, down + around * 2),
                    grainPaint(layer.grain, grainSize(document.page))
                )
            }
            if (finished) canvas.restore()
        }
        canvas.restore()
    })
    canvas.restore()
}

/** What strokes, labels and leaning letters may draw outside their box. */
const MAX_OVERFLOW = 1200

/** Lays a finished object on the page, with its opacity and its shadow. */
function finishPaint({ opacity, shadow }: Layer): SkPaint {
    const paint = Skia.Paint()
    paint.setAlphaf(opacity)
    if (shadow !== null) {
        const sigma = shadow.blur / 2
        paint.setImageFilter(
            Skia.ImageFilter.MakeDropShadow(
                shadow.x,
                shadow.y,
                sigma,
                sigma,
                Skia.Color(shadow.color),
                null
            )
        )
    }
    return paint
}

function softPaint(soften: number): SkPaint {
    const paint = Skia.Paint()
    paint.setImageFilter(Skia.ImageFilter.MakeBlur(soften / 2, soften / 2, TileMode.Decal, null))
    return paint
}

let grain: SkImage | null = null

/** Grain, only where something is already drawn. */
function grainPaint(amount: number, size: number): SkPaint {
    grain ??= Skia.Image.MakeImage(
        {
            width: GRAIN_TILE,
            height: GRAIN_TILE,
            alphaType: AlphaType.Unpremul,
            colorType: ColorType.RGBA_8888,
        },
        Skia.Data.fromBytes(new Uint8Array(grainTile().buffer)),
        GRAIN_TILE * 4
    )
    const paint = Skia.Paint()
    paint.setAlphaf((amount / 100) * GRAIN_STRENGTH)
    paint.setBlendMode(BlendMode.SrcATop)
    if (grain !== null) {
        paint.setShader(
            grain.makeShaderOptions(
                TileMode.Repeat,
                TileMode.Repeat,
                FilterMode.Linear,
                MipmapMode.None,
                Skia.Matrix().scale(size, size)
            )
        )
    }
    return paint
}

function place(canvas: SkCanvas, box: Pick<PlacedBox, 'x' | 'y' | 'rotation'>): void {
    canvas.translate(box.x, box.y)
    canvas.rotate(box.rotation, 0, 0)
}

function paintLayer(canvas: SkCanvas, layer: Exclude<Layer, BlurLayer>, imageFor: ImageFor): void {
    if (layer.kind === 'text') paintText(canvas, layer)
    else if (layer.kind === 'shape') paintShape(canvas, layer)
    else if (layer.kind === 'vector') paintVector(canvas, layer)
    else if (layer.kind === 'drawing') paintDrawing(canvas, layer)
    else if (layer.kind === 'path') paintPath(canvas, layer)
    else paintImage(canvas, layer, imageFor(layer.assetId))
}

const CAPS = { round: StrokeCap.Round, butt: StrokeCap.Butt, square: StrokeCap.Square }

export function curveOf(points: readonly PathPoint[], closed: boolean) {
    const outline = Skia.PathBuilder.Make()
    tracePath(points, closed, {
        moveTo: (x, y) => void outline.moveTo(x, y),
        lineTo: (x, y) => void outline.lineTo(x, y),
        bezierCurveTo: (ax, ay, bx, by, x, y) => void outline.cubicTo(ax, ay, bx, by, x, y),
        closePath: () => void outline.close(),
    })
    return outline.build()
}

function paintPath(canvas: SkCanvas, layer: PathLayer): void {
    const path = curveOf(boxPath(layer), layer.closed)
    if (layer.fill !== null) canvas.drawPath(path, fillPaint(layer.fill))
    if (layer.stroke === null || layer.strokeWidth <= 0) return
    const paint = strokePaint(layer.stroke, layer.strokeWidth)
    paint.setStrokeCap(CAPS[layer.cap])
    paint.setStrokeJoin(layer.join === 'round' ? StrokeJoin.Round : StrokeJoin.Miter)
    paint.setStrokeMiter(PATH_MITER)
    canvas.drawPath(path, paint)
}

function paintDrawing(canvas: SkCanvas, { view, strokes, width, height }: DrawingLayer): void {
    canvas.save()
    canvas.scale(width / view.width, height / view.height)
    canvas.translate(-view.x, -view.y)
    for (const stroke of strokes) {
        const path = Skia.PathBuilder.Make()
        traceStroke(stroke, {
            moveTo: (x, y) => void path.moveTo(x, y),
            lineTo: (x, y) => void path.lineTo(x, y),
            quadraticCurveTo: (cx, cy, x, y) => void path.quadTo(cx, cy, x, y),
            closePath: () => void path.close(),
        })
        const paint = isFilled(stroke)
            ? fillPaint(stroke.color)
            : strokePaint(stroke.color, stroke.size)
        paint.setStrokeCap(StrokeCap.Round)
        paint.setStrokeJoin(StrokeJoin.Round)
        if (stroke.tool === 'eraser') {
            paint.setColor(Skia.Color('#000000'))
            // It takes away what is under it: the layer around it holds only the drawing.
            paint.setBlendMode(BlendMode.DstOut)
        }
        canvas.drawPath(path.build(), paint)
    }
    canvas.restore()
}

function roundedRect({ width, height }: Size, radius: number) {
    const r = Math.min(radius, width / 2, height / 2)
    return Skia.RRectXY(Skia.XYWHRect(0, 0, width, height), r, r)
}

const sizeOf = (image: SkImage): Size => ({ width: image.width(), height: image.height() })

export function picturePaint({ adjustments }: Pick<ImageLayer, 'adjustments'>): SkPaint {
    const paint = Skia.Paint()
    paint.setAntiAlias(true)
    if (isAdjusted(adjustments)) {
        const [r, g, b] = [0, 4, 8].map(at => colorMatrix(adjustments).slice(at, at + 4))
        const row = ([red, green, blue, offset]: readonly number[]) => [
            red!,
            green!,
            blue!,
            0,
            offset!,
        ]
        paint.setColorFilter(
            Skia.ColorFilter.MakeMatrix([...row(r!), ...row(g!), ...row(b!), 0, 0, 0, 1, 0])
        )
    }
    return paint
}

function drawWhole(
    canvas: SkCanvas,
    image: SkImage,
    at: { x: number; y: number } & Size,
    paint: SkPaint
) {
    canvas.drawImageRectOptions(
        image,
        Skia.XYWHRect(0, 0, image.width(), image.height()),
        Skia.XYWHRect(at.x, at.y, at.width, at.height),
        FilterMode.Linear,
        MipmapMode.Linear,
        paint
    )
}

/** Lays the whole picture so that its frame falls exactly on a box of this size. */
function paintPicture(
    canvas: SkCanvas,
    image: SkImage,
    frame: Frame,
    box: Size,
    paint: SkPaint
): void {
    canvas.save()
    canvas.translate(box.width / 2, box.height / 2)
    canvas.scale(box.width / frame.width, box.height / frame.height)
    canvas.rotate(frame.angle, 0, 0)
    if (frame.flip) canvas.scale(-1, 1)
    drawWhole(canvas, image, { x: -frame.x, y: -frame.y, ...sizeOf(image) }, paint)
    canvas.restore()
}

const drawings = new Map<string, { readonly dom: SkSVG; readonly size: Size } | null>()

function readDrawing(svg: string) {
    const known = drawings.get(svg)
    if (known !== undefined) return known
    if (drawings.size > 64) drawings.clear()
    const dom = Skia.SVG.MakeFromString(circlesAsPaths(svg))
    // `cleanSvg` always writes them. The library's own answer changes once it has drawn.
    const side = (name: string) =>
        Number(new RegExp(`^<svg[^>]* ${name}="([^"]+)"`, 'u').exec(svg)?.[1])
    const size = { width: side('width'), height: side('height') }
    const read = dom !== null && size.width > 0 && size.height > 0 ? { dom, size } : null
    drawings.set(svg, read)
    return read
}

function paintVector(canvas: SkCanvas, layer: VectorLayer): void {
    const drawing = readDrawing(layer.svg)
    if (drawing === null) return
    const { width, height } = drawing.size
    // The drawing keeps its own units: the page is scaled around it, so it stays sharp.
    canvas.save()
    canvas.scale(layer.width / width, layer.height / height)
    canvas.drawSvg(drawing.dom, width, height)
    canvas.restore()
}

function paintImage(canvas: SkCanvas, layer: ImageLayer, image: SkImage | null): void {
    const outline = roundedRect(layer, layer.radius)
    if (image === null) {
        canvas.drawRRect(outline, fillPaint('#88888833'))
        return
    }
    if (layer.crop !== null || layer.radius > 0) canvas.clipRRect(outline, ClipOp.Intersect, true)
    const paint = picturePaint(layer)
    if (layer.crop === null) {
        drawWhole(canvas, image, { x: 0, y: 0, width: layer.width, height: layer.height }, paint)
    } else {
        paintPicture(canvas, image, toFrame(layer.crop, sizeOf(image)), layer, paint)
    }
}

/** Shows a crop being edited: the document steps back and the whole picture comes forward. */
export function paintCrop(
    canvas: SkCanvas,
    document: ImageDocument,
    layer: ImageLayer,
    { frame, box }: CropState,
    imageFor: ImageFor
): void {
    const faded = (alpha: number) => {
        const veil = Skia.Paint()
        veil.setAlphaf(alpha)
        canvas.saveLayer(veil)
    }
    faded(0.25)
    paintDocument(
        canvas,
        { ...document, layers: document.layers.filter(item => item.id !== layer.id) },
        imageFor
    )
    canvas.restore()
    const image = imageFor(layer.assetId)
    if (image === null) return
    const paint = picturePaint(layer)
    canvas.save()
    place(canvas, box)
    faded(0.35)
    paintPicture(canvas, image, frame, box, paint)
    canvas.restore()
    canvas.clipRect(Skia.XYWHRect(0, 0, box.width, box.height), ClipOp.Intersect, true)
    paintPicture(canvas, image, frame, box, paint)
    canvas.restore()
}

/** The page at one pixel per cell, each the average of what it covers. */
function averaged(
    page: ImageDocument,
    imageFor: ImageFor,
    cell: number,
    { width, height }: Size
): SkImage | null {
    // Drawn eight times too large, then halved three times: one large step would pick a few
    // pixels of each cell and leave the others out.
    let factor = 8
    const first = Skia.Surface.Make(width * factor, height * factor)
    if (first === null) return null
    first.getCanvas().scale(factor / cell, factor / cell)
    paintDocument(first.getCanvas(), page, imageFor)
    let image = first.makeImageSnapshot()
    while (factor > 1) {
        factor /= 2
        const next = Skia.Surface.Make(width * factor, height * factor)
        if (next === null) return null
        next.getCanvas().drawImageRectOptions(
            image,
            Skia.XYWHRect(0, 0, image.width(), image.height()),
            Skia.XYWHRect(0, 0, width * factor, height * factor),
            FilterMode.Linear,
            MipmapMode.None,
            Skia.Paint()
        )
        image = next.makeImageSnapshot()
    }
    return image
}

/**
 * Hides what is under an area: the page below is drawn at one pixel per cell and
 * then large again, so nothing finer than a cell is left to read. The cells sit
 * on a grid fixed to the page and do not crawl as the area moves.
 */
function paintBlur(
    canvas: SkCanvas,
    layer: BlurLayer,
    below: ImageDocument,
    imageFor: ImageFor
): void {
    const cell = Math.max(1, layer.amount)
    const across = Math.ceil(below.page.width / cell)
    const down = Math.ceil(below.page.height / cell)
    const image = averaged(below, imageFor, cell, { width: across, height: down })
    if (image === null) return
    canvas.save()
    canvas.translate(layer.x, layer.y)
    canvas.rotate(layer.rotation, 0, 0)
    canvas.clipRRect(roundedRect(layer, layer.radius), ClipOp.Intersect, true)
    canvas.rotate(-layer.rotation, 0, 0)
    canvas.translate(-layer.x, -layer.y)
    const source = Skia.XYWHRect(0, 0, across, down)
    const target = Skia.XYWHRect(0, 0, across * cell, down * cell)
    const paint = Skia.Paint()
    if (layer.effect === 'pixels') {
        canvas.drawImageRectOptions(
            image,
            source,
            target,
            FilterMode.Nearest,
            MipmapMode.None,
            paint
        )
    } else {
        canvas.drawImageRectCubic(image, source, target, 1 / 3, 1 / 3, paint)
    }
    canvas.restore()
}

function paintShape(canvas: SkCanvas, layer: ShapeLayer): void {
    const { width, height, strokeWidth } = layer
    if (isOpenShape(layer.shape)) {
        if (layer.stroke === null) return
        const middle = height / 2
        if (layer.shape === 'line') {
            const paint = strokePaint(layer.stroke, strokeWidth)
            paint.setStrokeCap(StrokeCap.Round)
            canvas.drawLine(0, middle, width, middle, paint)
            return
        }
        const head = arrowHead(layer)
        const half = strokeWidth / 2
        const path = Skia.PathBuilder.Make()
            .moveTo(0, middle - half)
            .lineTo(width - head, middle - half)
            .lineTo(width - head, middle - head / 2)
            .lineTo(width, middle)
            .lineTo(width - head, middle + head / 2)
            .lineTo(width - head, middle + half)
            .lineTo(0, middle + half)
            .close()
            .build()
        canvas.drawPath(path, fillPaint(layer.stroke))
        return
    }
    const draw = (paint: SkPaint) =>
        layer.shape === 'ellipse'
            ? canvas.drawOval(Skia.XYWHRect(0, 0, width, height), paint)
            : canvas.drawRRect(roundedRect(layer, layer.radius), paint)
    if (layer.fill !== null) draw(fillPaint(layer.fill))
    if (layer.stroke !== null && strokeWidth > 0) draw(strokePaint(layer.stroke, strokeWidth))
}

function paintText(canvas: SkCanvas, layer: TextLayer): void {
    const layout = layoutText(layer)
    const lines = layout.lines.map((line, index) => ({
        ...line,
        x: (layout.width - line.width) * alignShare(layer),
        top: index * layout.lineHeight,
    }))
    if (layer.background !== null && displayText(layer).trim() !== '') {
        const pad = layer.fontSize * 0.28
        const radius = layer.fontSize * 0.16
        // One path: lines that touch merge instead of darkening where they overlap.
        const labels = Skia.PathBuilder.Make()
        for (const line of lines) {
            if (line.text === '') continue
            const label = Skia.XYWHRect(
                line.x - pad,
                line.top - pad * 0.35,
                line.width + pad * 2,
                layout.lineHeight + pad * 0.7
            )
            labels.addRRect(Skia.RRectXY(label, radius, radius))
        }
        canvas.drawPath(labels.build(), fillPaint(layer.background))
    }
    if (layer.outline !== null && layer.outline.width > 0) {
        const outline = strokePaint(layer.outline.color, layer.outline.width)
        outline.setStrokeJoin(StrokeJoin.Round)
        for (const line of lines) {
            drawLine(canvas, layer, line.text, line.x, line.top + layout.baseline, outline)
        }
    }
    for (const line of lines) {
        drawLine(canvas, layer, line.text, line.x, line.top + layout.baseline)
    }
}

const board = Skia.RuntimeEffect.Make(`
uniform float cell;
half4 main(vec2 at) {
    vec2 tile = floor(at / cell);
    return mod(tile.x + tile.y, 2.0) < 1.0 ? half4(0.89, 0.89, 0.89, 1.0) : half4(1.0);
}`)

/** The usual checkerboard under a transparent page, at a constant screen size. */
export function paintTransparency(canvas: SkCanvas, { width, height }: Size, scale: number): void {
    if (board === null) return
    const paint = Skia.Paint()
    paint.setShader(board.makeShader([8 / scale]))
    canvas.drawRect(Skia.XYWHRect(0, 0, width, height), paint)
}
