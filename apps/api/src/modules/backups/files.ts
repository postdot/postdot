import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

import { readBackupAbout, type BackupAbout } from '@postdot/db'

/** A name Postdot can show, sort and put in an address: no folder, no hidden file. */
const backupNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.tar$/

export function isBackupName(name: string): boolean {
    return backupNamePattern.test(name)
}

export function backupsDirectory(databaseFilename: string): string {
    return join(dirname(resolve(databaseFilename)), 'backups')
}

/** `postdot-2026-12-25-0412`, in the time zone people read the page in. */
export function backupBaseName(at: number, timeZone: string): string {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-GB', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
        })
            .formatToParts(at)
            .map(part => [part.type, part.value])
    )
    return `postdot-${parts.year}-${parts.month}-${parts.day}-${parts.hour}${parts.minute}`
}

export function freeBackupName(base: string, taken: ReadonlySet<string>): string {
    for (let index = 1; ; index += 1) {
        const name = index === 1 ? `${base}.tar` : `${base}-${index}.tar`
        if (!taken.has(name)) return name
    }
}

export interface StoredBackup {
    readonly name: string
    readonly size: number
    /** When it was made, or when the file arrived if it does not say. */
    readonly createdAt: number
    /** Null for a file that is not a backup, or was cut short: it can only be deleted. */
    readonly about: BackupAbout | null
}

/** The backups kept beside the database, newest first. Only their first bytes are read, once. */
export function createBackupFolder(directory: string) {
    const known = new Map<string, { readonly stamp: string; readonly about: BackupAbout | null }>()

    async function describe(name: string): Promise<StoredBackup | null> {
        const filename = join(directory, name)
        const file = await stat(filename).catch(() => null)
        if (file === null || !file.isFile()) return null
        const stamp = `${file.size}:${file.mtimeMs}`
        let entry = known.get(name)
        if (entry?.stamp !== stamp) {
            entry = { stamp, about: await readBackupAbout(Bun.file(filename)).catch(() => null) }
            known.set(name, entry)
        }
        return {
            name,
            size: file.size,
            createdAt: entry.about?.createdAt ?? Math.round(file.mtimeMs),
            about: entry.about,
        }
    }

    return {
        directory,
        path(name: string): string {
            if (!isBackupName(name)) throw new Error('Invalid backup name')
            return join(directory, name)
        },
        async list(): Promise<readonly StoredBackup[]> {
            const names: string[] = await readdir(directory).catch(
                (error: NodeJS.ErrnoException) => {
                    if (error.code === 'ENOENT') return []
                    throw error
                }
            )
            for (const name of known.keys()) if (!names.includes(name)) known.delete(name)
            const found = await Promise.all(names.filter(isBackupName).map(describe))
            return found
                .filter(backup => backup !== null)
                .sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name))
        },
        async find(name: string): Promise<StoredBackup | null> {
            return isBackupName(name) ? describe(name) : null
        },
        async remove(name: string): Promise<void> {
            await rm(this.path(name), { force: true })
        },
        /** Removes what an interrupted backup, upload or download left behind. */
        async sweep(olderThan: number): Promise<void> {
            await mkdir(directory, { recursive: true, mode: 0o700 })
            for (const name of await readdir(directory)) {
                if (!name.startsWith('.') || !name.includes('.partial')) continue
                const file = await stat(join(directory, name)).catch(() => null)
                if (file !== null && file.mtimeMs < olderThan)
                    await rm(join(directory, name), { force: true })
            }
        },
    }
}

export type BackupFolder = ReturnType<typeof createBackupFolder>
