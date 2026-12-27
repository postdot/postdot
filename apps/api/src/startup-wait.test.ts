import { describe, expect, it } from 'bun:test'

import {
    isTransientStartupError,
    StartupDependencyTimeoutError,
    waitForStartupDependency,
    waitForStartupReachability,
} from './startup-wait'

function fakeClock() {
    let time = 1_000
    const sleeps: number[] = []
    return {
        now: () => time,
        sleeps,
        sleep: async (delayMs: number, signal?: AbortSignal) => {
            if (signal?.aborted) return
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

describe('startup dependency wait (PostgreSQL)', () => {
    it('succeeds immediately with no pause and no log when the dependency is ready', async () => {
        const clock = fakeClock()
        const waited: string[] = []
        const result = await waitForStartupDependency({
            name: 'PostgreSQL',
            attempt: async () => 'connected',
            onWait: name => waited.push(name),
            now: clock.now,
            sleep: clock.sleep,
        })
        expect(result).toEqual({ status: 'ready', value: 'connected' })
        expect(clock.sleeps).toEqual([])
        expect(waited).toEqual([])
    })

    it('waits with growing pauses and logs once when a dependency is late', async () => {
        const clock = fakeClock()
        const waited: string[] = []
        let attempts = 0
        const result = await waitForStartupDependency({
            name: 'PostgreSQL',
            attempt: async () => {
                attempts += 1
                if (attempts < 5) {
                    throw codedError('Failed to connect to pg:5432', {
                        code: 'ERR_POSTGRES_CONNECTION_REFUSED',
                    })
                }
                return 'ready'
            },
            onWait: name => waited.push(name),
            now: clock.now,
            sleep: clock.sleep,
        })
        expect(result).toEqual({ status: 'ready', value: 'ready' })
        expect(attempts).toBe(5)
        expect(clock.sleeps).toEqual([250, 500, 1000, 2000])
        expect(waited).toEqual(['PostgreSQL'])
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

    it('fails at once without waiting on wrong credentials, missing database, refused certificate, or lock conflict', async () => {
        const permanentErrors = [
            codedError('password authentication failed for user "postdot"', {
                code: 'ERR_POSTGRES_SERVER_ERROR',
                errno: '28P01',
            }),
            codedError('database "postdot" does not exist', {
                code: 'ERR_POSTGRES_SERVER_ERROR',
                errno: '3D000',
            }),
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
                name: 'PostgreSQL',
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

    it('returns aborted cleanly without throwing when stopped during wait', async () => {
        const controller = new AbortController()
        const clock = fakeClock()
        const waited: string[] = []
        const result = await waitForStartupDependency({
            name: 'PostgreSQL',
            signal: controller.signal,
            attempt: async () => {
                controller.abort()
                throw codedError('refused', { code: 'ERR_POSTGRES_CONNECTION_REFUSED' })
            },
            onWait: name => waited.push(name),
            now: clock.now,
            sleep: clock.sleep,
        })

        expect(result).toEqual({ status: 'aborted' })
        expect(clock.sleeps).toEqual([])
        expect(waited).toEqual([])
    })
})

describe('startup reachability wait (S3)', () => {
    it('treats any S3 answer (AccessDenied, NoSuchKey, NoSuchBucket, InvalidAccessKeyId, TLS) as reachable and continues at once', async () => {
        const answers = [
            codedError('Access Denied', { code: 'AccessDenied' }),
            codedError('The specified key does not exist.', { code: 'NoSuchKey' }),
            codedError('The specified bucket does not exist', { code: 'NoSuchBucket' }),
            codedError('The Access Key Id you provided does not exist', {
                code: 'InvalidAccessKeyId',
            }),
            codedError('The request signature we calculated does not match', {
                code: 'SignatureDoesNotMatch',
            }),
            codedError('TLS handshake failed', { code: 'TLSHandshakeFailed' }),
        ]

        for (const answer of answers) {
            const clock = fakeClock()
            const waited: string[] = []
            const timeouts: string[] = []
            let attempts = 0
            const result = await waitForStartupReachability({
                name: 'S3 media storage',
                probe: async () => {
                    attempts += 1
                    throw answer
                },
                onWait: name => waited.push(name),
                onTimeout: message => timeouts.push(message),
                now: clock.now,
                sleep: clock.sleep,
            })

            expect(result).toEqual({ status: 'reachable' })
            expect(attempts).toBe(1)
            expect(clock.sleeps).toEqual([])
            expect(waited).toEqual([])
            expect(timeouts).toEqual([])
        }
    })

    it('does not hold the start when S3 accepts the connection and never answers', async () => {
        const clock = fakeClock()
        const timeouts: string[] = []
        const result = await waitForStartupReachability({
            name: 'S3 media storage',
            probe: () => new Promise<void>(() => {}),
            probeTimeoutMs: 1,
            onWait: () => {},
            onTimeout: message => timeouts.push(message),
            now: clock.now,
            sleep: clock.sleep,
        })

        expect(result).toEqual({ status: 'timed_out' })
        expect(timeouts).toHaveLength(1)
    })

    it('waits calmly when S3 refuses connections, then continues once S3 answers', async () => {
        const clock = fakeClock()
        const waited: string[] = []
        const timeouts: string[] = []
        let attempts = 0
        const result = await waitForStartupReachability({
            name: 'S3 media storage',
            probe: async () => {
                attempts += 1
                if (attempts < 4) {
                    throw codedError('an unexpected error has occurred', {
                        code: 'ConnectionRefused',
                    })
                }
                throw codedError('The specified key does not exist.', { code: 'NoSuchKey' })
            },
            onWait: name => waited.push(name),
            onTimeout: message => timeouts.push(message),
            now: clock.now,
            sleep: clock.sleep,
        })

        expect(result).toEqual({ status: 'reachable' })
        expect(attempts).toBe(4)
        expect(clock.sleeps).toEqual([250, 500, 1000])
        expect(waited).toEqual(['S3 media storage'])
        expect(timeouts).toEqual([])
    })

    it('logs one error line and continues startup when S3 never becomes reachable within the budget', async () => {
        const clock = fakeClock()
        const waited: string[] = []
        const timeouts: string[] = []
        const result = await waitForStartupReachability({
            name: 'S3 media storage',
            maxWaitMs: 15_000,
            probe: async () => {
                throw codedError('an unexpected error has occurred', { code: 'ConnectionRefused' })
            },
            onWait: name => waited.push(name),
            onTimeout: message => timeouts.push(message),
            now: clock.now,
            sleep: clock.sleep,
        })

        expect(result).toEqual({ status: 'timed_out' })
        expect(waited).toEqual(['S3 media storage'])
        expect(timeouts).toHaveLength(1)
        expect(timeouts[0]).toContain('S3 media storage')
        expect(timeouts[0]).toContain('15s')
        expect(timeouts[0]).toContain('ConnectionRefused')
        expect(clock.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(15_000)
    })

    it('returns aborted cleanly without throwing when stopped during S3 wait', async () => {
        const controller = new AbortController()
        const clock = fakeClock()
        const timeouts: string[] = []
        const result = await waitForStartupReachability({
            name: 'S3 media storage',
            signal: controller.signal,
            probe: async () => {
                throw codedError('refused', { code: 'ConnectionRefused' })
            },
            onWait: () => controller.abort(),
            onTimeout: message => timeouts.push(message),
            now: clock.now,
            sleep: clock.sleep,
        })

        expect(result).toEqual({ status: 'aborted' })
        expect(timeouts).toEqual([])
    })
})

describe('isTransientStartupError', () => {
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
})
