// cspell:ignore XYWH Unpremul
import { mainColors, type ImageDocument } from '@postdot/image-model'
import { AlphaType, ColorType, Skia, type SkImage } from '@shopify/react-native-skia'

export interface LocalPicture {
    readonly uri: string
    readonly fileName: string
    readonly mimeType: string
}

/**
 * The pictures of a document. One from the phone stays there until the document
 * is saved: until then the address of its file stands for the asset id.
 */
export class EditorImages {
    private readonly reading = new Map<string, Promise<SkImage>>()
    private readonly decoded = new Map<string, SkImage>()
    private readonly files = new Map<string, LocalPicture>()
    private readonly uploaded = new Map<string, string>()
    private listener: () => void = () => undefined

    constructor(
        private readonly remote: (assetId: string) => {
            readonly uri: string
            readonly headers: Readonly<Record<string, string>>
        }
    ) {}

    onChange(listener: () => void): () => void {
        this.listener = listener
        return () => {
            this.listener = () => undefined
        }
    }

    addFile(picture: LocalPicture): string {
        this.files.set(picture.uri, picture)
        return picture.uri
    }

    /** What an image view needs to show the same picture. */
    source(assetId: string) {
        return this.files.has(assetId) ? { uri: assetId } : this.remote(assetId)
    }

    load(assetId: string): Promise<SkImage> {
        const known = this.reading.get(assetId)
        if (known !== undefined) return known
        const reading = this.read(assetId)
        this.reading.set(assetId, reading)
        reading.then(
            image => {
                this.decoded.set(assetId, image)
                this.listener()
            },
            () => this.reading.delete(assetId)
        )
        return reading
    }

    readonly get = (assetId: string): SkImage | null => this.decoded.get(assetId) ?? null

    loadAll(document: ImageDocument): Promise<unknown> {
        return Promise.all(
            document.layers.flatMap(layer =>
                layer.kind === 'image' ? [this.load(layer.assetId)] : []
            )
        )
    }

    /** The document with its local pictures stored, once each, as project media. */
    async persist(
        document: ImageDocument,
        upload: (picture: LocalPicture) => Promise<string>
    ): Promise<ImageDocument> {
        const layers: ImageDocument['layers'] = []
        for (const layer of document.layers) {
            const file = layer.kind === 'image' ? this.files.get(layer.assetId) : undefined
            if (layer.kind !== 'image' || file === undefined) {
                layers.push(layer)
                continue
            }
            let assetId = this.uploaded.get(layer.assetId)
            if (assetId === undefined) {
                assetId = await upload(file)
                this.uploaded.set(layer.assetId, assetId)
            }
            layers.push({ ...layer, assetId })
        }
        return { ...document, layers }
    }

    private async read(assetId: string): Promise<SkImage> {
        const local = this.files.has(assetId)
        let data
        if (local) data = await Skia.Data.fromURI(assetId)
        else {
            const { uri, headers } = this.remote(assetId)
            const response = await fetch(uri, { headers, credentials: 'omit' })
            if (!response.ok) throw new Error(`The picture was refused (${response.status})`)
            data = Skia.Data.fromBytes(new Uint8Array(await response.arrayBuffer()))
        }
        const image = Skia.Image.MakeImageFromEncoded(data)
        if (image === null) throw new Error('The picture could not be decoded')
        return image
    }
}

/** The main colors of a picture, to offer for what is put over it. */
export function paletteOf(image: SkImage): string[] {
    const side = 48
    const surface = Skia.Surface.Make(side, side)
    if (surface === null) return []
    surface
        .getCanvas()
        .drawImageRect(
            image,
            Skia.XYWHRect(0, 0, image.width(), image.height()),
            Skia.XYWHRect(0, 0, side, side),
            Skia.Paint()
        )
    const pixels = surface.makeImageSnapshot().readPixels(0, 0, {
        width: side,
        height: side,
        colorType: ColorType.RGBA_8888,
        alphaType: AlphaType.Unpremul,
    })
    return pixels === null ? [] : mainColors(pixels as Uint8Array)
}
