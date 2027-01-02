import { describe, expect, it } from 'bun:test'
import { existsSync, unlinkSync, writeFileSync } from 'node:fs'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { acquireRuntimeQuiescenceLock } from './runtime-quiescence'

const isRoot = typeof process.geteuid === 'function' && process.geteuid() === 0

describe('runtime quiescence lock', () => {
    it('allows one owner and blocks concurrent server, restore, or recovery owners', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')

        try {
            const serverLock = acquireRuntimeQuiescenceLock(databasePath, 'server')
            expect(serverLock.owner).toBe('server')
            expect(() => acquireRuntimeQuiescenceLock(databasePath, 'restore')).toThrow(
                'runtime lock'
            )
            expect(() => acquireRuntimeQuiescenceLock(databasePath, 'recovery')).toThrow(
                'runtime lock'
            )

            serverLock.release()
            expect(existsSync(serverLock.lockFilename)).toBe(false)

            const restoreLock = acquireRuntimeQuiescenceLock(databasePath, 'restore')
            expect(restoreLock.owner).toBe('restore')
            expect(restoreLock.release()).toBe(true)

            const recoveryLock = acquireRuntimeQuiescenceLock(databasePath, 'recovery')
            expect(recoveryLock.owner).toBe('recovery')
            expect(() => acquireRuntimeQuiescenceLock(databasePath, 'server')).toThrow(
                'runtime lock'
            )
            recoveryLock.release()
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('does not reclaim a stale marker automatically', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')
        const lockPath = `${databasePath}.runtime.lock`

        try {
            writeFileSync(
                lockPath,
                JSON.stringify({
                    version: 1,
                    owner: 'server',
                    pid: 999_999,
                    host: 'test-host',
                    acquiredAt: new Date(0).toISOString(),
                    token: 'stale-marker',
                })
            )

            expect(() => acquireRuntimeQuiescenceLock(databasePath, 'restore')).toThrow(
                'already held'
            )
            expect(existsSync(lockPath)).toBe(true)
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('rejects in-memory databases because they have no coordination path', () => {
        expect(() => acquireRuntimeQuiescenceLock(':memory:', 'server')).toThrow(
            'filesystem-backed database'
        )
    })

    it('reports a successful release and removes the marker', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')

        try {
            const serverLock = acquireRuntimeQuiescenceLock(databasePath, 'server')
            expect(serverLock.release()).toBe(true)
            expect(existsSync(serverLock.lockFilename)).toBe(false)
            expect(serverLock.release()).toBe(true)
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('reports success when the marker is already gone', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')

        try {
            const serverLock = acquireRuntimeQuiescenceLock(databasePath, 'server')
            unlinkSync(serverLock.lockFilename)

            expect(serverLock.release()).toBe(true)
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('does not remove a foreign marker and reports it as retained', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')
        const lockPath = `${databasePath}.runtime.lock`

        try {
            const serverLock = acquireRuntimeQuiescenceLock(databasePath, 'server')
            writeFileSync(
                lockPath,
                JSON.stringify({ version: 1, owner: 'server', token: 'foreign-token' })
            )

            expect(serverLock.release()).toBe(false)
            expect(existsSync(lockPath)).toBe(true)
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('keeps reporting a retained marker on repeated calls without retrying removal', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')
        const lockPath = `${databasePath}.runtime.lock`
        const foreignMarker = JSON.stringify({
            version: 1,
            owner: 'server',
            token: 'foreign-token',
        })

        try {
            const serverLock = acquireRuntimeQuiescenceLock(databasePath, 'server')
            writeFileSync(lockPath, foreignMarker)

            expect(serverLock.release()).toBe(false)
            expect(serverLock.release()).toBe(false)
            expect(existsSync(lockPath)).toBe(true)
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('does not remove an unreadable marker and reports it as retained', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')
        const lockPath = `${databasePath}.runtime.lock`

        try {
            const serverLock = acquireRuntimeQuiescenceLock(databasePath, 'server')
            writeFileSync(lockPath, 'not-json{{{')

            expect(serverLock.release()).toBe(false)
            expect(existsSync(lockPath)).toBe(true)
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    // Root bypasses directory permissions, so the denial below only applies to
    // ordinary operator and CI users.
    it.if(!isRoot)('reports a retained marker when the directory denies removal', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')
        const lockPath = `${databasePath}.runtime.lock`

        try {
            const serverLock = acquireRuntimeQuiescenceLock(databasePath, 'server')
            await chmod(directory, 0o500)

            expect(serverLock.release()).toBe(false)
            expect(existsSync(lockPath)).toBe(true)
        } finally {
            await chmod(directory, 0o700)
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('reclaims a stale lock left by a SIGKILLed process on the same host', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')
        const lockPath = `${databasePath}.runtime.lock`
        const holdPath = `${lockPath}.hold`
        const modulePath = join(import.meta.dir, 'runtime-quiescence.ts')
        const bootId = 'test-boot-id-same-host'

        try {
            // Spawn a child that acquires the lock and waits until SIGKILLed.
            const child = Bun.spawn(
                [
                    process.execPath,
                    '-e',
                    `import { acquireRuntimeQuiescenceLock } from ${JSON.stringify(modulePath)};
                     acquireRuntimeQuiescenceLock(${JSON.stringify(databasePath)}, 'server', { bootId: ${JSON.stringify(bootId)} });
                     console.log('LOCKED');
                     await Bun.sleep(60_000);`,
                ],
                { stdout: 'pipe', stderr: 'pipe' }
            )
            const reader = child.stdout.getReader()
            const { value } = await reader.read()
            reader.releaseLock()
            expect(new TextDecoder().decode(value)).toContain('LOCKED')
            expect(existsSync(lockPath)).toBe(true)
            expect(existsSync(holdPath)).toBe(true)

            // While the child is still alive on the same host, takeover is refused,
            // even if the marker has the caller's own PID (reused container PID) or
            // an extreme wall-clock timestamp (clock jumped forward or backward).
            expect(() => acquireRuntimeQuiescenceLock(databasePath, 'server', { bootId })).toThrow(
                'already held'
            )
            const liveMarker = JSON.parse(await Bun.file(lockPath).text()) as Record<
                string,
                unknown
            >
            for (const mutated of [
                { ...liveMarker, pid: process.pid },
                { ...liveMarker, acquiredAt: '1970-01-01T00:00:00.000Z' },
                { ...liveMarker, acquiredAt: '2099-01-01T00:00:00.000Z' },
            ]) {
                writeFileSync(lockPath, JSON.stringify(mutated))
                expect(() =>
                    acquireRuntimeQuiescenceLock(databasePath, 'server', { bootId })
                ).toThrow('already held')
            }
            writeFileSync(lockPath, JSON.stringify(liveMarker))

            // Hard-kill the child so it cannot run release().
            child.kill('SIGKILL')
            await child.exited
            expect(existsSync(lockPath)).toBe(true)

            const stale = JSON.parse(await Bun.file(lockPath).text()) as Record<string, unknown>

            // Even if a restarted container reuses the exact same PID (e.g. PID 1),
            // same host bootId + released kernel hold => safe takeover.
            writeFileSync(lockPath, JSON.stringify({ ...stale, pid: process.pid }))
            const reclaimed = acquireRuntimeQuiescenceLock(databasePath, 'server', { bootId })
            let released = false
            try {
                const updated = JSON.parse(await Bun.file(lockPath).text()) as {
                    token: string
                    pid: number
                }
                expect(updated.token).not.toBe(stale.token)
                expect(updated.pid).toBe(process.pid)
            } finally {
                released = reclaimed.release()
            }
            expect(released).toBe(true)
            expect(existsSync(lockPath)).toBe(false)
            expect(existsSync(holdPath)).toBe(false)
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('never reclaims a lock from a different host boot, without bootId, or when the hold file is missing', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')
        const lockPath = `${databasePath}.runtime.lock`
        const holdPath = `${lockPath}.hold`
        const modulePath = join(import.meta.dir, 'runtime-quiescence.ts')

        try {
            // Child acquires under boot-a and is SIGKILLed.
            const child = Bun.spawn(
                [
                    process.execPath,
                    '-e',
                    `import { acquireRuntimeQuiescenceLock } from ${JSON.stringify(modulePath)};
                     acquireRuntimeQuiescenceLock(${JSON.stringify(databasePath)}, 'server', { bootId: 'boot-a' });
                     console.log('LOCKED');
                     await Bun.sleep(60_000);`,
                ],
                { stdout: 'pipe', stderr: 'pipe' }
            )
            const reader = child.stdout.getReader()
            await reader.read()
            reader.releaseLock()
            child.kill('SIGKILL')
            await child.exited

            // Different bootId (different host / node / reboot): refuse.
            expect(() =>
                acquireRuntimeQuiescenceLock(databasePath, 'server', { bootId: 'boot-b' })
            ).toThrow('already held')
            expect(existsSync(lockPath)).toBe(true)

            // Unknown bootId (non-Linux / unreadable /proc): refuse.
            expect(() =>
                acquireRuntimeQuiescenceLock(databasePath, 'server', { bootId: null })
            ).toThrow('already held')
            expect(existsSync(lockPath)).toBe(true)

            // Missing hold file even with matching bootId: refuse.
            unlinkSync(holdPath)
            expect(() =>
                acquireRuntimeQuiescenceLock(databasePath, 'server', { bootId: 'boot-a' })
            ).toThrow('already held')
            expect(existsSync(lockPath)).toBe(true)
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('elects exactly one winner when two fresh processes race to acquire the lock', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')
        const modulePath = join(import.meta.dir, 'runtime-quiescence.ts')

        try {
            const script = `import { acquireRuntimeQuiescenceLock } from ${JSON.stringify(modulePath)};
                try {
                    const lock = acquireRuntimeQuiescenceLock(${JSON.stringify(databasePath)}, 'server', { bootId: 'race-boot' });
                    console.log('WON');
                    await Bun.sleep(150);
                    lock.release();
                } catch (error) {
                    console.log('LOST:' + (error instanceof Error ? error.message : String(error)));
                }`
            const a = Bun.spawn([process.execPath, '-e', script], {
                stdout: 'pipe',
                stderr: 'pipe',
            })
            const b = Bun.spawn([process.execPath, '-e', script], {
                stdout: 'pipe',
                stderr: 'pipe',
            })
            const [outA, outB] = await Promise.all([
                new Response(a.stdout).text(),
                new Response(b.stdout).text(),
            ])
            await Promise.all([a.exited, b.exited])
            const outputs = [outA.trim(), outB.trim()]
            expect(outputs.filter(line => line === 'WON')).toHaveLength(1)
            expect(outputs.filter(line => line.startsWith('LOST:'))).toHaveLength(1)
            expect(existsSync(`${databasePath}.runtime.lock`)).toBe(false)
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    it.if(!isRoot)('surfaces filesystem errors instead of misreporting already held', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-runtime-lock-'))
        const databasePath = join(directory, 'postdot.sqlite')

        try {
            await chmod(directory, 0o500)
            let caught: unknown
            try {
                acquireRuntimeQuiescenceLock(databasePath, 'server')
            } catch (error) {
                caught = error
            }
            expect(caught).toBeInstanceOf(Error)
            expect((caught as Error).message).not.toContain('already held')
        } finally {
            await chmod(directory, 0o700)
            await rm(directory, { recursive: true, force: true })
        }
    })
})
