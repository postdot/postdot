import type { PostdotClient } from '@postdot/client'
import { Directory, File, Paths } from 'expo-file-system'

import { getMedia, mediaContentSource, type MobileCredentials, type PickedMediaFile } from './api'
import type { LibraryAttachment } from './media-library'

/** What another app shared: words, files, or both. */
export interface IncomingShare {
    readonly text: string
    readonly files: readonly PickedMediaFile[]
    /** Files that could not be read, or are neither a picture nor a video. */
    readonly missed: number
}

interface NativeShare {
    send(text: string | null, files: readonly string[], mimeType: string): Promise<void>
    take(): Promise<{
        readonly text?: string | null
        readonly subject?: string | null
        readonly files?: readonly {
            readonly uri: string
            readonly fileName: string
            readonly mimeType: string
            readonly size: number
        }[]
        readonly missed?: number
    } | null>
    /** Android only: an iPhone saves a file from its share sheet. */
    save?(uri: string, name: string, mimeType: string): Promise<boolean>
    nameOf?(uri: string): string | null
    addListener(event: 'onShared', listener: () => void): { remove(): void }
}

/** Absent from the web preview and from a build older than the module. */
function native(): NativeShare | null {
    try {
        const { requireOptionalNativeModule } = require('expo') as {
            requireOptionalNativeModule: <T>(name: string) => T | null
        }
        return requireOptionalNativeModule<NativeShare>('PostdotShare')
    } catch {
        return null
    }
}

export const canShareOut = (): boolean => native() !== null

/** One type for all the files, as wide as it has to be. */
export function commonType(types: readonly string[]): string {
    const [first = '*/*', ...others] = [...new Set(types)]
    if (others.length === 0) return first
    const family = first.split('/')[0]!
    return others.every(type => type.startsWith(`${family}/`)) ? `${family}/*` : '*/*'
}

/** Opens the phone's share sheet with a text and media of the project. */
export async function shareOut({
    client,
    serverUrl,
    credentials,
    projectId,
    text,
    assetIds,
}: {
    readonly client: PostdotClient
    readonly serverUrl: string
    readonly credentials: MobileCredentials
    readonly projectId: string
    readonly text: string
    readonly assetIds: readonly string[]
}): Promise<void> {
    const module = native()
    if (module === null) throw new Error('This build cannot share')
    const folder = new Directory(Paths.cache, 'outgoing')
    // The last post shared is no longer needed, and its files would pile up.
    if (folder.exists) folder.delete()
    folder.create()
    const files = await Promise.all(
        assetIds.map(async (assetId, index) => {
            const { asset, representations } = await getMedia(client, projectId, assetId)
            const type =
                representations.find(({ kind }) => kind === 'original')?.detectedContentType ??
                'image/jpeg'
            const { uri, headers } = mediaContentSource(serverUrl, credentials, projectId, assetId)
            const name = asset.originalFilename.replaceAll(/[^\w.-]+/gu, '-')
            const target = new File(folder, `${index + 1}-${name}`)
            const file = await File.downloadFileAsync(uri, target, { headers: { ...headers } })
            return { uri: file.uri, type }
        })
    )
    await module.send(
        text === '' ? null : text,
        files.map(({ uri }) => uri),
        commonType(files.map(({ type }) => type))
    )
}

/** An empty place for a file about to leave. The last one that left is no longer needed. */
function outgoingFile(fileName: string): File {
    const folder = new Directory(Paths.cache, 'outgoing')
    if (folder.exists) folder.delete()
    folder.create()
    return new File(folder, fileName.replaceAll(/[^\w.-]+/gu, '-'))
}

/** A spreadsheet reads the mark in front of a CSV to know that the text is UTF-8. */
export const saveCsv = (fileName: string, csv: string): Promise<boolean> =>
    saveTextFile(fileName, 'text/csv', `\uFEFF${csv}`)

/** Asks where to keep a text file on the phone. False when the person changed their mind. */
export const saveTextFile = (fileName: string, mimeType: string, text: string): Promise<boolean> =>
    saveFile(fileName, mimeType, file => file.write(text))

/** The same for any file, which `fill` writes at the place it is given. */
export async function saveFile(
    fileName: string,
    mimeType: string,
    fill: (file: File) => void | Promise<void>
): Promise<boolean> {
    const module = native()
    if (module === null) throw new Error('This build cannot save a file')
    const file = outgoingFile(fileName)
    await fill(file)
    if (module.save !== undefined) return module.save(file.uri, fileName, mimeType)
    await module.send(null, [file.uri], mimeType)
    // The share sheet says itself what became of the file.
    return false
}

/** One text file of the phone, or null when the picker was closed. */
export async function pickTextFile(
    mimeTypes: string[],
    maxBytes: number
): Promise<{ readonly name: string; readonly text: string | 'too_large' } | null> {
    const picked = await File.pickFileAsync({ mimeTypes })
    if (picked.canceled) return null
    const { uri, name, size } = picked.result
    return {
        name: native()?.nameOf?.(uri) ?? name,
        text: size > maxBytes ? 'too_large' : await picked.result.text(),
    }
}

/** Opens the phone's share sheet with a file the app just made, before it goes anywhere else. */
export async function shareFile({ uri, fileName, mimeType }: PickedMediaFile): Promise<void> {
    const module = native()
    if (module === null) throw new Error('This build cannot share')
    const target = outgoingFile(fileName)
    new File(uri).copy(target)
    await module.send(null, [target.uri], mimeType ?? 'image/*')
}

/**
 * A page shared by a browser comes as its title and its address apart: the
 * title says something only when the text does not already hold it.
 */
export function wordsOf(text: string, subject: string): string {
    const words = text.trim()
    const title = subject.trim()
    if (title === '' || words.includes(title)) return words
    return words === '' ? title : `${title}\n${words}`
}

/** What was shared and not read yet, once. */
export async function takeShare(): Promise<IncomingShare | null> {
    const taken = await native()
        ?.take()
        .catch(() => null)
    if (taken === null || taken === undefined) return null
    const text = wordsOf(taken.text ?? '', taken.subject ?? '')
    const files = (taken.files ?? []).map(({ uri, fileName, mimeType, size }) => ({
        uri,
        fileName,
        mimeType,
        size,
        mediaType: mimeType.startsWith('video/') ? ('video' as const) : ('image' as const),
    }))
    const missed = taken.missed ?? 0
    return text === '' && files.length === 0 && missed === 0 ? null : { text, files, missed }
}

export function onShare(listener: () => void): () => void {
    const subscription = native()?.addListener('onShared', listener)
    return () => subscription?.remove()
}

/** What the next composer opens with. */
export interface ComposerSeed {
    readonly text: string
    readonly files: readonly PickedMediaFile[]
    /** Files the project already has. */
    readonly library: readonly LibraryAttachment[]
}

let seed: ComposerSeed | null = null

/** Left for the composer about to open. */
export function seedComposer(from: Partial<ComposerSeed>): void {
    seed = { text: '', files: [], library: [], ...from }
}

export function takeSeed(): ComposerSeed | null {
    const taken = seed
    seed = null
    return taken
}
