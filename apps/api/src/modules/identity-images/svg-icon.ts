import { identityImageMaxBytes, identityImageMaxDimension } from '@postdot/db'
import { Resvg } from '@resvg/resvg-js'

const MAX_SVG_ELEMENTS = 4_096
const MAX_SVG_ASPECT_RATIO = 16

/**
 * Rasterizes a downloaded SVG icon to PNG at the stored identity image size.
 * The SVG itself is never stored or served. Resvg does not fetch external
 * resources, and system fonts stay disabled, so a hostile document cannot
 * make the server load anything while it renders.
 */
function rasterizeSvgIconNow(bytes: Uint8Array): Uint8Array {
    if (bytes.byteLength === 0 || bytes.byteLength > identityImageMaxBytes) {
        throw new Error('SVG icon is empty or too large')
    }
    const text = Buffer.from(bytes).toString('latin1')
    // Entity declarations allow exponential expansion from a small input.
    // Real icons do not need them.
    if (/<!entity/i.test(text)) {
        throw new Error('SVG icon with entity declarations is not supported')
    }
    // Rendering is synchronous CPU work on the event loop. Cap the element
    // count so a pathological document cannot stall the server.
    const elementCount = text.match(/<[a-zA-Z][a-zA-Z0-9:._-]*/g)?.length ?? 0
    if (elementCount > MAX_SVG_ELEMENTS) {
        throw new Error('SVG icon has too many elements')
    }
    const parsed = new Resvg(Buffer.from(bytes), {
        font: { loadSystemFonts: false },
        logLevel: 'error',
    })
    const width = parsed.width
    const height = parsed.height
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
        throw new Error('SVG icon has no usable size')
    }
    const aspectRatio = Math.max(width, height) / Math.min(width, height)
    if (aspectRatio > MAX_SVG_ASPECT_RATIO) {
        throw new Error('SVG icon aspect ratio is too extreme')
    }
    // Fit into the stored-size box. Scaling by width alone would let a tall
    // canvas allocate unbounded height before any pixel guard runs.
    const scale = Math.min(identityImageMaxDimension / width, identityImageMaxDimension / height)
    const png = new Resvg(Buffer.from(bytes), {
        fitTo: { mode: 'zoom', value: scale },
        font: { loadSystemFonts: false },
        logLevel: 'error',
    })
        .render()
        .asPng()
    if (png.byteLength === 0) {
        throw new Error('SVG icon rendered no image')
    }
    return png
}

let rasterizeQueue: Promise<unknown> = Promise.resolve()

/**
 * Serializes rasterization like identity image processing does, so
 * concurrent website icon fetches cannot each allocate a render at once.
 */
export function rasterizeSvgIcon(bytes: Uint8Array): Promise<Uint8Array> {
    const run = rasterizeQueue.then(
        () => rasterizeSvgIconNow(bytes),
        () => rasterizeSvgIconNow(bytes)
    )
    rasterizeQueue = run.then(
        () => undefined,
        () => undefined
    )
    return run
}
