import { open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { readBackupAbout, type BackupAbout } from '@postdot/db'
import { createS3MediaStore, normalizePrefix, type S3MediaStore } from '@postdot/media'
import { Type, type Static } from 'typebox'

import { isBackupName } from './files'

/** Where copies of the backups go: any S3-compatible bucket, in a folder of their own. */
export const backupBucketSchema = Type.Object({
    /** Empty for Amazon S3 itself, which is found by its region. */
    endpoint: Type.String({ maxLength: 500, pattern: '^$|^https?://[^\\s/?#@]+/?$' }),
    region: Type.String({ maxLength: 100, pattern: '^[A-Za-z0-9-]*$' }),
    bucket: Type.String({ minLength: 3, maxLength: 63, pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' }),
    prefix: Type.String({ maxLength: 200, pattern: '^$|^[A-Za-z0-9][A-Za-z0-9._/-]*$' }),
    accessKeyId: Type.String({ minLength: 1, maxLength: 256 }),
    secretAccessKey: Type.String({ minLength: 1, maxLength: 1024 }),
})
export type BackupBucketSettings = Static<typeof backupBucketSchema>

export type BackupBucketFailureCode =
    /** The very place the media are kept. */
    'same_as_media' | 'bucket_unknown' | 'wrong_keys' | 'not_allowed' | 'unreachable' | 'failed'

export class BackupBucketError extends Error {
    readonly code: BackupBucketFailureCode

    constructor(code: BackupBucketFailureCode, message: string) {
        super(message)
        this.name = 'BackupBucketError'
        this.code = code
    }
}

export interface BucketBackup {
    readonly name: string
    readonly size: number
    readonly createdAt: number
    readonly about: BackupAbout | null
}

const answerTimeoutMs = 20_000
/** Enough for the first file of an archive, which describes it. */
const aboutBytes = 66 * 1024

export function createBackupBucket(settings: BackupBucketSettings) {
    const prefix = normalizePrefix(settings.prefix.replace(/\/+$/, ''))
    const client = new Bun.S3Client({
        bucket: settings.bucket,
        accessKeyId: settings.accessKeyId,
        secretAccessKey: settings.secretAccessKey,
        // Ten thousand parts of this size hold a backup of 160 GB, two in memory at a time.
        partSize: 16 * 1024 * 1024,
        queueSize: 2,
        ...(settings.region === '' ? {} : { region: settings.region }),
        ...(settings.endpoint === '' ? {} : { endpoint: settings.endpoint.replace(/\/$/, '') }),
    })
    const objects: S3MediaStore = createS3MediaStore({
        storeId: 'backups',
        maxObjectBytes: Number.MAX_SAFE_INTEGER,
        client,
        prefix: prefix.replace(/\/$/, ''),
    })
    const known = new Map<string, { readonly stamp: string; readonly about: BackupAbout | null }>()

    async function describe(name: string, size: number, modifiedAt: number): Promise<BucketBackup> {
        const stamp = `${size}:${modifiedAt}`
        let entry = known.get(name)
        if (entry?.stamp !== stamp) {
            const head = await objects.open(name, {
                range: { start: 0, end: Math.min(size, aboutBytes) },
            })
            entry = {
                stamp,
                about: head === null ? null : await readBackupAbout(head.stream).catch(() => null),
            }
            known.set(name, entry)
        }
        return { name, size, createdAt: entry.about?.createdAt ?? modifiedAt, about: entry.about }
    }

    return {
        /** Writes, reads, lists and deletes a small object: everything a backup will need. */
        async check(): Promise<void> {
            const name = `postdot-check-${crypto.randomUUID()}`
            const content = crypto.randomUUID()
            await answered(async () => {
                await objects.put(name, new Blob([content]).stream())
                try {
                    const read = await objects.open(name)
                    if (read === null || (await new Response(read.stream).text()) !== content)
                        throw new BackupBucketError(
                            'failed',
                            'The bucket did not give back what was written'
                        )
                    await client.list({ prefix, maxKeys: 1 })
                } finally {
                    await objects.delete(name)
                }
            })
        },

        async list(): Promise<readonly BucketBackup[]> {
            const found: { name: string; size: number; modifiedAt: number }[] = []
            let continuationToken: string | undefined
            do {
                const page = await answered(() =>
                    client.list({
                        prefix,
                        maxKeys: 1000,
                        ...(continuationToken === undefined ? {} : { continuationToken }),
                    })
                )
                for (const item of page.contents ?? []) {
                    const name = item.key.slice(prefix.length)
                    if (isBackupName(name))
                        found.push({
                            name,
                            size: Number(item.size ?? 0),
                            modifiedAt: Date.parse(item.lastModified ?? '') || 0,
                        })
                }
                continuationToken = page.isTruncated ? page.nextContinuationToken : undefined
            } while (continuationToken !== undefined)
            const names = new Set(found.map(item => item.name))
            for (const name of known.keys()) if (!names.has(name)) known.delete(name)
            const backups: BucketBackup[] = []
            for (const item of found)
                backups.push(await answered(() => describe(item.name, item.size, item.modifiedAt)))
            return backups
        },

        async send(
            filename: string,
            name: string,
            onBytes: (bytes: number) => void
        ): Promise<void> {
            const file = Bun.file(filename)
            try {
                await objects.put(name, counted(file.stream(), onBytes), {
                    expectedSize: file.size,
                    contentType: 'application/x-tar',
                })
                const stored = await objects.stat(name)
                if (stored?.size !== file.size)
                    throw new BackupBucketError('failed', 'The copy in the bucket is incomplete')
            } catch (error) {
                throw describeBucketFailure(error)
            }
        },

        /** Brings a copy back beside the others. The file appears complete or not at all. */
        async fetch(
            name: string,
            filename: string,
            onBytes: (bytes: number) => void,
            signal: AbortSignal
        ): Promise<void> {
            const partial = join(dirname(filename), `.${name}.${crypto.randomUUID()}.partial`)
            try {
                const object = await answered(() => objects.open(name))
                if (object === null)
                    throw new BackupBucketError('failed', 'This backup left the bucket')
                const handle = await open(partial, 'wx', 0o600)
                let size = 0
                try {
                    for await (const chunk of object.stream) {
                        signal.throwIfAborted()
                        for (let at = 0; at < chunk.byteLength;)
                            at += (await handle.write(chunk, at)).bytesWritten
                        size += chunk.byteLength
                        onBytes(chunk.byteLength)
                    }
                    await handle.sync()
                } finally {
                    await handle.close()
                }
                if (size !== object.metadata.size)
                    throw new BackupBucketError('unreachable', 'The copy arrived incomplete')
                await rename(partial, filename)
            } catch (error) {
                throw describeBucketFailure(error)
            } finally {
                await rm(partial, { force: true })
            }
        },

        async open(name: string): Promise<ReadableStream<Uint8Array> | null> {
            return (await answered(() => objects.open(name)))?.stream ?? null
        },

        async remove(name: string): Promise<void> {
            await answered(() => objects.delete(name))
        },
    }
}

export type BackupBucket = ReturnType<typeof createBackupBucket>

/** Whether two sets of settings name the same folder of the same bucket. */
export function isSamePlace(
    a: Pick<BackupBucketSettings, 'bucket' | 'endpoint' | 'prefix'>,
    b: { readonly bucket: string; readonly endpoint?: string; readonly prefix?: string }
): boolean {
    const origin = (endpoint: string | undefined) =>
        endpoint === undefined || endpoint === '' ? '' : new URL(endpoint).host
    const folder = (prefix: string | undefined) => (prefix ?? '').replace(/^\/+|\/+$/g, '')
    return (
        a.bucket === b.bucket &&
        origin(a.endpoint) === origin(b.endpoint) &&
        folder(a.prefix) === folder(b.prefix)
    )
}

async function answered<Result>(work: () => Promise<Result>): Promise<Result> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            work(),
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new BackupBucketError('unreachable', 'The bucket did not answer')),
                    answerTimeoutMs
                )
            }),
        ])
    } catch (error) {
        throw describeBucketFailure(error)
    } finally {
        clearTimeout(timer)
    }
}

export function describeBucketFailure(error: unknown): BackupBucketError {
    if (error instanceof BackupBucketError) return error
    const code = String((error as { readonly code?: unknown } | null)?.code ?? '')
    const message = error instanceof Error ? error.message : 'Unknown error'
    if (code === 'NoSuchBucket' || code === 'PermanentRedirect' || code === 'InvalidBucketName')
        return new BackupBucketError('bucket_unknown', message)
    if (/^(?:InvalidAccessKeyId|SignatureDoesNotMatch|InvalidToken|Unauthorized)$/.test(code))
        return new BackupBucketError('wrong_keys', message)
    if (/^(?:AccessDenied|AllAccessDisabled|Forbidden)$/.test(code))
        return new BackupBucketError('not_allowed', message)
    if (
        /^(?:ConnectionRefused|ConnectionClosed|FailedToOpenSocket|Timeout|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT)$/i.test(
            code
        ) ||
        /certificate|getaddrinfo|unable to connect/i.test(`${code} ${message}`)
    )
        return new BackupBucketError('unreachable', message)
    return new BackupBucketError('failed', message)
}

function counted(
    stream: ReadableStream<Uint8Array>,
    onBytes: (bytes: number) => void
): ReadableStream<Uint8Array> {
    return stream.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
                onBytes(chunk.byteLength)
                controller.enqueue(chunk)
            },
        })
    )
}
