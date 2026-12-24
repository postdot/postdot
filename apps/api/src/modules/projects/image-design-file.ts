import { createZipWriter, readZipEntries } from '@postdot/core'

/**
 * A `.postdot` file: a design and the pictures it uses, for another project or installation.
 * It is a plain archive, so that nobody needs Postdot to take a picture out of it.
 */
export interface DesignFile {
    readonly name: string
    readonly isTemplate: boolean
    readonly document: string
    /** The pictures of the document, by the asset id it names them with. */
    readonly pictures: ReadonlyMap<string, DesignFilePicture>
}

export interface DesignFilePicture {
    readonly name: string
    readonly contentType: string
    readonly bytes: Uint8Array
}

/** Raised when a newer Postdot writes something this one could not read whole. */
const VERSION = 1
const MANIFEST = 'design.json'
const EXTENSIONS: Readonly<Record<string, string>> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
}
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
const MAX_PICTURES = 64

export class DesignFileError extends Error {}

export async function writeDesignFile(design: DesignFile): Promise<Uint8Array<ArrayBuffer>> {
    const chunks: Uint8Array[] = []
    const archive = createZipWriter(chunk => {
        chunks.push(chunk)
    })
    const add = async (name: string, bytes: Uint8Array) => {
        const entry = await archive.begin(name)
        await entry.write(bytes)
        await entry.close()
    }
    const pictures = [...design.pictures].map(([assetId, picture], index) => ({
        assetId,
        picture,
        file: `pictures/${index + 1}.${EXTENSIONS[picture.contentType] ?? 'bin'}`,
    }))
    const manifest = {
        postdot: 'design',
        version: VERSION,
        name: design.name,
        isTemplate: design.isTemplate,
        document: JSON.parse(design.document) as unknown,
        pictures: pictures.map(({ assetId, picture, file }) => ({
            assetId,
            file,
            name: picture.name,
            contentType: picture.contentType,
        })),
    }
    await add(MANIFEST, new TextEncoder().encode(JSON.stringify(manifest, null, 1)))
    for (const { file, picture } of pictures) await add(file, picture.bytes)
    await archive.finish()
    return new Uint8Array(await new Blob(chunks as Uint8Array<ArrayBuffer>[]).arrayBuffer())
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** Reads a file somebody gives, which may come from anywhere: nothing in it is believed. */
export async function readDesignFile(bytes: Uint8Array): Promise<DesignFile> {
    const unreadable = new DesignFileError('This is not a Postdot design file, or it is damaged.')
    const entries = await readZipEntries([bytes], {
        maxEntries: MAX_PICTURES + 1,
        maxTotalBytes: bytes.byteLength,
    }).catch(() => {
        throw unreadable
    })
    const files = new Map(entries.map(entry => [entry.name, entry.bytes]))
    const written = files.get(MANIFEST)
    if (written === undefined || written.byteLength > MAX_MANIFEST_BYTES) throw unreadable
    let manifest: unknown
    try {
        manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(written))
    } catch {
        throw unreadable
    }
    if (!isRecord(manifest) || manifest.postdot !== 'design' || !isRecord(manifest.document))
        throw unreadable
    if (manifest.version !== VERSION)
        throw new DesignFileError('This design file comes from a newer Postdot. Update this one.')
    const pictures = new Map<string, DesignFilePicture>()
    for (const item of Array.isArray(manifest.pictures) ? manifest.pictures : []) {
        if (
            !isRecord(item) ||
            typeof item.assetId !== 'string' ||
            typeof item.file !== 'string' ||
            typeof item.contentType !== 'string' ||
            !(item.contentType in EXTENSIONS)
        )
            throw unreadable
        const picture = files.get(item.file)
        if (picture === undefined) throw unreadable
        pictures.set(item.assetId, {
            name: typeof item.name === 'string' ? item.name.slice(0, 200) : 'picture',
            contentType: item.contentType,
            bytes: picture,
        })
    }
    return {
        name: typeof manifest.name === 'string' ? manifest.name : '',
        isTemplate: manifest.isTemplate === true,
        document: JSON.stringify(manifest.document),
        pictures,
    }
}
