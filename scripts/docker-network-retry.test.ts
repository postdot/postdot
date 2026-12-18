import { describe, expect, test } from 'bun:test'

import { isNetworkPullFailure, runWithNetworkRetry } from './docker-network-retry'

describe('network pull failures', () => {
    test('recognizes a dropped registry connection', () => {
        expect(
            isNetworkPullFailure(
                'failed to do request: Head "https://registry-1.docker.io/v2/": read tcp: connection reset by peer'
            )
        ).toBe(true)
        expect(
            isNetworkPullFailure('Get "https://ghcr.io/v2/": net/http: TLS handshake timeout')
        ).toBe(true)
    })

    test('keeps a real build failure out of the retry', () => {
        expect(isNetworkPullFailure('error: patch file not found: patches/example.patch')).toBe(
            false
        )
        expect(isNetworkPullFailure('COPY failed: file not found in build context')).toBe(false)
    })
})

describe('bounded network retry', () => {
    test('retries a pull that dropped and returns the successful attempt', async () => {
        const outputs = [
            { status: 1, output: 'connection reset by peer' },
            { status: 0, output: 'built' },
        ]
        let attempts = 0
        const result = await runWithNetworkRetry(
            async () => {
                attempts += 1
                return outputs[attempts - 1]!
            },
            { sleep: async () => {} }
        )

        expect(result.status).toBe(0)
        expect(attempts).toBe(2)
    })

    test('does not retry a real failure', async () => {
        let attempts = 0
        const result = await runWithNetworkRetry(
            async () => {
                attempts += 1
                return { status: 1, output: 'COPY failed: file not found in build context' }
            },
            { sleep: async () => {} }
        )

        expect(result.status).toBe(1)
        expect(attempts).toBe(1)
    })

    test('stops at the attempt bound and keeps the last failure', async () => {
        let attempts = 0
        const result = await runWithNetworkRetry(
            async () => {
                attempts += 1
                return { status: 1, output: `attempt ${attempts}: connection reset by peer` }
            },
            { attempts: 3, sleep: async () => {} }
        )

        expect(attempts).toBe(3)
        expect(result.output).toContain('attempt 3')
    })
})
