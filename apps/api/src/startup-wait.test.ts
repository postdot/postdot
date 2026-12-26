import { describe, expect, it } from 'bun:test'

import {
    isTransientStartupError,
    StartupDependencyTimeoutError,
    waitForStartupDependency,
} from './startup-wait'

function fakeClock() {
    let time = 1_000
    const sleeps: number[] = []
    return {
        now: () => time,
        sleeps,
        sleep: async (delayMs: number, signal?: AbortSignal) => {
            if (signal?.aborted) throw new Error('Startup wait aborted')
            sleeps.push(delayMs)
            time += delayMs
        },
    }
}

function codedError(message: string, props: { code?: string; errno?: string; cause?: unknown }) {
    return Object.assign(new Error(message, props.cause ? { cause: props.cause } : undefined), {
        ...(props.code === undefined ? {} : { code: props.code }),
        ...(props.errno === undefined ? {} : { errno: props.errno }),
    })
}

describe('startup dependency wait', () => {
    it('succeeds immediately with no pause and no log when the dependency is ready', async () => {
        const clock = fakeClock()
        const waited: string[] = []
        const value = await waitForStartupDependency({
            name: 'PostgreSQL',
            attempt: async () => 'connected',
            onWait: name => waited.push(name),
            now: clock.now,
            sleep: clock.sleep,
        })
        expect(value).toBe('connected')
        expect(clock.sleeps).toEqual([])
        expect(waited).toEqual([])
    })

    it('waits with growing pauses and logs once when a dependency is late', async () => {
        const clock = fakeClock()
        const waited: string[] = []
        let attempts = 0
        const value = await waitForStartupDependency({
            name: 'S3 media storage',
            attempt: async () => {
                attempts += 1
                if (attempts < 5) {
                    throw codedError('an unexpected error has occurred', {
                        code: 'ConnectionRefused',
                    })
                }
                return 'ready'
            },
            onWait: name => waited.push(name),
            now: clock.now,
            sleep: clock.sleep,
        })
        expect(value).toBe('ready')
        expect(attempts).toBe(5)
        expect(clock.sleeps).toEqual([250, 500, 1000, 2000])
        expect(waited).toEqual(['S3 media storage'])
    })

    it('caps individual pauses and stops cleanly at the total wait budget', async () => {
        const clock = fakeClock()
        const waited: string[] = []
        let attempts = 0
        const error = await waitForStartupDependency({
            name: 'PostgreSQL',
            initialDelayMs: 250,
            maximumDelayMs: 5_000,
            maxWaitMs: 15_000,
            attempt: async () => {
                attempts += 1
                throw codedError('Failed to connect to pg:5432', {
                    code: 'ERR_POSTGRES_CONNECTION_REFUSED',
                })
            },
            onWait: name => waited.push(name),
            now: clock.now,
            sleep: clock.sleep,
        }).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(StartupDependencyTimeoutError)
        expect((error as Error).message).toContain('PostgreSQL')
        expect((error as Error).message).toContain('15s')
        expect((error as Error).message).toContain('ERR_POSTGRES_CONNECTION_REFUSED')
        expect(waited).toEqual(['PostgreSQL'])
        expect(clock.sleeps).toEqual([250, 500, 1000, 2000, 4000, 5000, 2250])
        expect(clock.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(15_000)
        expect(attempts).toBe(8)
    })

    it('fails at once without waiting on wrong credentials, missing bucket, or refused certificate', async () => {
        const permanentErrors = [
            codedError('password authentication failed for user "postdot"', {
                code: 'ERR_POSTGRES_SERVER_ERROR',
                errno: '28P01',
            }),
            codedError('database "postdot" does not exist', {
                code: 'ERR_POSTGRES_SERVER_ERROR',
                errno: '3D000',
            }),
            codedError('The specified bucket does not exist', { code: 'NoSuchBucket' }),
            codedError('The Access Key Id you provided does not exist', {
                code: 'InvalidAccessKeyId',
            }),
            codedError('The request signature we calculated does not match', {
                code: 'SignatureDoesNotMatch',
            }),
            codedError('Access Denied', { code: 'AccessDenied' }),
            codedError('TLS handshake failed', { code: 'TLSHandshakeFailed' }),
            codedError('unable to verify the first certificate', {
                code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
            }),
            new Error('Another Postdot server is already using this PostgreSQL database.'),
        ]

        for (const permanent of permanentErrors) {
            const clock = fakeClock()
            const waited: string[] = []
            let attempts = 0
            const thrown = await waitForStartupDependency({
                name: 'S3 media storage',
                attempt: async () => {
                    attempts += 1
                    throw permanent
                },
                onWait: name => waited.push(name),
                now: clock.now,
                sleep: clock.sleep,
            }).catch((caught: unknown) => caught)

            expect(thrown).toBe(permanent)
            expect(attempts).toBe(1)
            expect(clock.sleeps).toEqual([])
            expect(waited).toEqual([])
        }
    })

    it('recognizes transient startup errors including wrapped causes and PostgreSQL starting up', () => {
        expect(
            isTransientStartupError(
                codedError('wrapped', {
                    cause: codedError('refused', { code: 'ConnectionRefused' }),
                })
            )
        ).toBe(true)
        expect(
            isTransientStartupError(
                codedError('the database system is starting up', {
                    code: 'ERR_POSTGRES_SERVER_ERROR',
                    errno: '57P03',
                })
            )
        ).toBe(true)
        expect(isTransientStartupError(codedError('dns', { code: 'DNSResolveFailed' }))).toBe(true)
        expect(
            isTransientStartupError(
                codedError('tls wrapped', {
                    code: 'TLSHandshakeFailed',
                    cause: codedError('closed', { code: 'ConnectionClosed' }),
                })
            )
        ).toBe(false)
    })

    it('stops waiting immediately when aborted', async () => {
        const controller = new AbortController()
        const clock = fakeClock()
        const thrown = await waitForStartupDependency({
            name: 'PostgreSQL',
            signal: controller.signal,
            attempt: async () => {
                controller.abort()
                throw codedError('refused', { code: 'ERR_POSTGRES_CONNECTION_REFUSED' })
            },
            now: clock.now,
            sleep: clock.sleep,
        }).catch((caught: unknown) => caught)

        expect(thrown).toBeInstanceOf(Error)
        expect(clock.sleeps).toEqual([])
    })
})
