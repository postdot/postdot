import type { ProjectSourceLimits } from '@postdot/core'
import type { MediaAssetStore, UpsertSourceDocumentInput } from '@postdot/db'
import type { MediaStore } from '@postdot/media'

/**
 * Reads a file from the project's media library into a Markdown reading copy.
 * Supports plain text, Markdown, CSV, and PDF (via `unpdf`, MIT, pure JS, lazy-loaded).
 */

export class FileSourceError extends Error {
    constructor(
        readonly code: 'not_found' | 'unsupported' | 'too_large' | 'unreadable',
        message: string
    ) {
        super(message)
        this.name = 'FileSourceError'
    }
}

const textMimeTypes = new Set(['text/plain', 'text/markdown', 'text/x-markdown', 'text/csv'])
const textExtensions = new Set(['.txt', '.md', '.markdown', '.csv'])

function extOf(filename: string): string {
    const lower = filename.toLowerCase()
    const dot = lower.lastIndexOf('.')
    return dot === -1 ? '' : lower.slice(dot)
}

async function readStreamBounded(
    stream: ReadableStream<Uint8Array>,
    maxBytes: number
): Promise<Uint8Array> {
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (value === undefined) continue
            total += value.byteLength
            if (total > maxBytes) {
                throw new FileSourceError(
                    'too_large',
                    'The file exceeds the maximum readable size for a source.'
                )
            }
            chunks.push(value)
        }
    } finally {
        reader.releaseLock()
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        out.set(chunk, offset)
        offset += chunk.byteLength
    }
    return out
}

async function extractPdfText(bytes: Uint8Array): Promise<string> {
    const { extractText } = await import('unpdf')
    const result = await extractText(bytes, { mergePages: true })
    return typeof result.text === 'string' ? result.text : ''
}

export async function readFileSource(options: {
    readonly projectId: string
    readonly sourceId: string
    readonly mediaAssetId: string
    readonly subjectId: string
    readonly mediaAssets: Pick<MediaAssetStore, 'getAsset'>
    readonly mediaStore: MediaStore
    readonly limits: ProjectSourceLimits
    readonly newId: () => string
}): Promise<{ readonly documents: UpsertSourceDocumentInput[]; readonly partial: boolean }> {
    const ref = await options.mediaAssets.getAsset(
        options.projectId,
        options.mediaAssetId,
        options.subjectId
    )
    if (ref === null || ref.asset.deletedAt !== null) {
        throw new FileSourceError('not_found', 'The media library file no longer exists.')
    }
    const { asset, representations: reps } = ref
    const original = reps.find(rep => rep.kind === 'original' && rep.state !== 'deleted')
    if (original === undefined) {
        throw new FileSourceError('not_found', 'The file content is not available in storage.')
    }
    if (original.byteSize !== null && original.byteSize > options.limits.maxFileBytes) {
        throw new FileSourceError(
            'too_large',
            'The file exceeds the maximum readable size for a source.'
        )
    }

    const mime = (original.detectedContentType ?? original.declaredContentType ?? '')
        .split(';')[0]
        ?.trim()
        .toLowerCase()
    const ext = extOf(asset.originalFilename)
    const isPdf = mime === 'application/pdf' || ext === '.pdf'
    const isText = textMimeTypes.has(mime ?? '') || textExtensions.has(ext)
    if (!isPdf && !isText) {
        throw new FileSourceError(
            'unsupported',
            'Only text, Markdown, CSV, and PDF files can be read as sources.'
        )
    }

    const opened = await options.mediaStore.open(original.objectKey)
    if (opened === null) {
        throw new FileSourceError('not_found', 'The file content could not be opened from storage.')
    }
    const bytes = await readStreamBounded(opened.stream, options.limits.maxFileBytes)

    let text: string
    if (isPdf) {
        try {
            text = await extractPdfText(bytes)
        } catch {
            throw new FileSourceError('unreadable', 'The PDF file could not be read as text.')
        }
    } else {
        text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    }

    const whole = text.trim()
    const body = whole.slice(0, options.limits.maxCharsPerDocument)
    return {
        partial: whole.length > body.length,
        documents: [
            {
                id: options.newId(),
                path: asset.originalFilename || 'file.txt',
                address: `media://${asset.id}`,
                title: asset.originalFilename || 'Uploaded file',
                body,
            },
        ],
    }
}
