import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { readBackupAbout } from '@postdot/db'

import { backupBaseName, freeBackupName, type BackupFolder } from './files'
import {
    BackupRefusedError,
    hasEnoughDiskSpace,
    outOfSpace,
    requiredDiskBytes,
    type DiskSpace,
} from './problems'

/** Small enough for the proxies people put in front of Postdot, large enough to be quick. */
export const uploadChunkBytes = 8 * 1024 * 1024
const idleMs = 60 * 60_000

interface Upload {
    readonly id: string
    readonly userId: string
    readonly size: number
    readonly path: string
    received: number
    touchedAt: number
    writing: boolean
}

export interface BackupUploadsOptions {
    readonly files: BackupFolder
    readonly readDisk: (directory: string) => Promise<DiskSpace>
    readonly timeZone: () => Promise<string>
    readonly now: () => number
}

/**
 * Receives a backup file in order, piece by piece. Nothing is believed of it but its first
 * bytes, which say whether it may be a backup at all: the full check comes before a restore.
 */
export function createBackupUploads(options: BackupUploadsOptions) {
    const { files, now } = options
    const uploads = new Map<string, Upload>()

    async function drop(upload: Upload): Promise<void> {
        uploads.delete(upload.id)
        await rm(upload.path, { force: true })
    }

    function find(id: string, userId: string): Upload {
        const upload = uploads.get(id)
        if (upload === undefined || upload.userId !== userId)
            throw new BackupRefusedError('not_found', 'This upload has ended')
        return upload
    }

    async function complete(upload: Upload): Promise<string> {
        const about = await readBackupAbout(Bun.file(upload.path))
        const taken = new Set((await files.list()).map(backup => backup.name))
        const base = backupBaseName(about.createdAt, await options.timeZone())
        const name = freeBackupName(`${base}-uploaded`, taken)
        await rename(upload.path, files.path(name))
        uploads.delete(upload.id)
        return name
    }

    return {
        async begin(size: number, userId: string) {
            for (const upload of uploads.values())
                // One file per person at a time: a page that was reloaded starts again.
                if (upload.userId === userId || now() - upload.touchedAt > idleMs)
                    await drop(upload)
            await mkdir(files.directory, { recursive: true, mode: 0o700 })
            const disk = await options.readDisk(files.directory)
            const neededBytes = requiredDiskBytes(size, disk)
            if (!hasEnoughDiskSpace(disk, neededBytes)) throw outOfSpace({ ...disk, neededBytes })
            const id = crypto.randomUUID()
            const path = join(files.directory, `.upload-${id}.partial`)
            await (await open(path, 'wx', 0o600)).close()
            uploads.set(id, {
                id,
                userId,
                size,
                path,
                received: 0,
                touchedAt: now(),
                writing: false,
            })
            return { id, chunkBytes: uploadChunkBytes }
        },

        /** Adds the piece that starts at `offset`; `name` is set once the file is whole. */
        async append(id: string, userId: string, offset: number, bytes: Uint8Array) {
            const upload = find(id, userId)
            // A piece sent twice after a lost answer: say where the file is, and go on.
            if (upload.writing || offset !== upload.received)
                return { receivedBytes: upload.received, name: null }
            if (upload.received + bytes.byteLength > upload.size) {
                await drop(upload)
                throw new BackupRefusedError('invalid', 'More was sent than announced')
            }
            upload.writing = true
            try {
                const handle = await open(upload.path, 'r+')
                try {
                    for (let at = 0; at < bytes.byteLength;)
                        at += (await handle.write(bytes, at, undefined, offset + at)).bytesWritten
                    if (offset + bytes.byteLength === upload.size) await handle.sync()
                } finally {
                    await handle.close()
                }
                upload.received = offset + bytes.byteLength
                upload.touchedAt = now()
                if (offset === 0) await readBackupAbout(Bun.file(upload.path))
                const whole = upload.received === upload.size
                return {
                    receivedBytes: upload.received,
                    name: whole ? await complete(upload) : null,
                }
            } catch (error) {
                await drop(upload)
                throw error
            } finally {
                upload.writing = false
            }
        },

        async cancel(id: string, userId: string): Promise<void> {
            const upload = uploads.get(id)
            if (upload?.userId === userId) await drop(upload)
        },
    }
}

export type BackupUploads = ReturnType<typeof createBackupUploads>
