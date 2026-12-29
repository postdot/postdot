import { describe, expect, it } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
    checkImportArchiveSize,
    projectArchiveImportLimitBytes,
    writeDownloadedArchive,
} from './export-commands'

async function tempDir(): Promise<string> {
    return mkdtemp(join(tmpdir(), 'postdot-exports-download-'))
}

describe('exports download overwrite safety', () => {
    it('writes a new file', async () => {
        const dir = await tempDir()
        try {
            const path = join(dir, 'project.zip')
            await writeDownloadedArchive(path, new Uint8Array([1, 2, 3]))
            expect(await readFile(path)).toEqual(Buffer.from([1, 2, 3]))
        } finally {
            await rm(dir, { recursive: true, force: true })
        }
    })

    it('refuses to overwrite an existing file by default and keeps its bytes', async () => {
        const dir = await tempDir()
        try {
            const path = join(dir, 'project.zip')
            await writeFile(path, 'original')
            await expect(writeDownloadedArchive(path, new Uint8Array([9, 9, 9]))).rejects.toThrow(
                'Refusing to overwrite'
            )
            await expect(
                writeDownloadedArchive(path, new Uint8Array([9, 9, 9]), { force: false })
            ).rejects.toMatchObject({
                code: 'invalid_input',
                exitCode: 2,
                message: expect.stringContaining('--force'),
            })
            expect(await readFile(path, 'utf8')).toBe('original')
        } finally {
            await rm(dir, { recursive: true, force: true })
        }
    })

    it('overwrites an existing file only with force', async () => {
        const dir = await tempDir()
        try {
            const path = join(dir, 'project.zip')
            await writeFile(path, 'original')
            await writeDownloadedArchive(path, new Uint8Array([7]), { force: true })
            expect(await readFile(path)).toEqual(Buffer.from([7]))
        } finally {
            await rm(dir, { recursive: true, force: true })
        }
    })
})

describe('exports import size check', () => {
    it('accepts an archive at the limit and refuses one past it', () => {
        expect(projectArchiveImportLimitBytes).toBe(128 * 1024 * 1024)
        expect(() => checkImportArchiveSize(0)).not.toThrow()
        expect(() => checkImportArchiveSize(projectArchiveImportLimitBytes)).not.toThrow()
        expect(() => checkImportArchiveSize(projectArchiveImportLimitBytes + 1)).toThrow(
            '128 MiB import limit'
        )
    })
})
