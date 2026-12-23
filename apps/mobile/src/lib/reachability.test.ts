import { describe, expect, it } from 'bun:test'

import { Reachability } from './reachability'

const failing = async (): Promise<Response> => {
    throw new TypeError('Network request failed')
}

describe('Reachability', () => {
    it('turns on with the first unanswered request and off with the next answer', async () => {
        const reachability = new Reachability()
        const seen: boolean[] = []
        reachability.subscribe(() => seen.push(reachability.isUnreachable()))
        const failed = reachability.watch(failing)
        await expect(failed('/a')).rejects.toThrow('Network request failed')
        await expect(failed('/b')).rejects.toThrow('Network request failed')
        // A refusal is still an answer: the server is there.
        await reachability.watch(async () => new Response(null, { status: 500 }))('/c')
        expect(seen).toEqual([true, false])
    })

    it('ignores a request the app itself gave up', async () => {
        const reachability = new Reachability()
        const controller = new AbortController()
        controller.abort()
        await expect(
            reachability.watch(failing)('/a', { signal: controller.signal })
        ).rejects.toThrow()
        expect(reachability.isUnreachable()).toBe(false)
    })
})
