import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAssistantLeadership } from './leadership'
import type { AssistantRuntime } from './runtime'

async function until(check: () => boolean) {
    const deadline = Date.now() + 2_000
    while (!check()) {
        if (Date.now() >= deadline) throw new Error('Assistant state did not change')
        await Bun.sleep(5)
    }
}

test('takes ownership only after the former leader drains and closes its conversation files', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-owner-'))
    const finishClose = Promise.withResolvers<void>()
    let leader = 'first'
    let writers = 0
    let largestWriterCount = 0
    const open = (name: string) =>
        createAssistantLeadership({
            directory,
            configured: () => true,
            isLeader: () => leader === name,
            publishAddress: async () => true,
            retryMs: 10,
            createRuntime() {
                writers++
                largestWriterCount = Math.max(writers, largestWriterCount)
                return {
                    async close() {
                        if (name === 'first') await finishClose.promise
                        writers--
                    },
                } as AssistantRuntime
            },
        })
    const first = open('first')
    const second = open('second')
    try {
        first.acquired()
        await until(() => first.current() !== undefined)
        leader = 'second'
        // PostgreSQL can transfer its lock while the former leader still has open files.
        second.acquired()
        await until(() => second.state().lastError === 'locked')
        expect(first.current()).toBeUndefined()
        expect(second.state()).toMatchObject({ ready: false, reason: 'handover' })

        const closing = first.stop()
        expect(writers).toBe(1)
        expect(second.current()).toBeUndefined()
        finishClose.resolve()
        await closing
        await until(() => second.current() !== undefined)
        expect(largestWriterCount).toBe(1)
        expect(writers).toBe(1)
        await second.stop()
        expect(writers).toBe(0)
    } finally {
        finishClose.resolve()
        await Promise.all([first.stop(), second.stop()])
        await rm(directory, { recursive: true, force: true })
    }
})

test('does not start a runtime if it loses leadership while publishing its address', async () => {
    const publication = Promise.withResolvers<boolean>()
    const directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-owner-'))
    let elected = true
    let starts = 0
    const leadership = createAssistantLeadership({
        directory,
        configured: () => true,
        isLeader: () => elected,
        publishAddress: () => publication.promise,
        createRuntime() {
            starts++
            throw new Error('Unexpected startup')
        },
    })
    try {
        leadership.acquired()
        elected = false
        const close = leadership.stop()
        publication.resolve(true)
        await close
        expect(starts).toBe(0)
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
})

test('starts only when configured and reports a failed conversation close', async () => {
    const root = await mkdtemp(join(tmpdir(), 'postdot-assistant-owner-'))
    const directory = join(root, 'conversations')
    let configured = false
    let healthy = true
    let published = 0
    const leadership = createAssistantLeadership({
        directory,
        configured: () => configured,
        isLeader: () => true,
        publishAddress: async () => {
            published++
            return true
        },
        createRuntime: () =>
            ({ healthy: () => healthy, close: async () => {} }) as AssistantRuntime,
    })
    try {
        leadership.acquired()
        expect(await Bun.file(join(directory, '.leader.sqlite')).exists()).toBe(false)
        expect(published).toBe(0)
        configured = true
        leadership.acquired()
        await until(() => leadership.state().ready)
        expect(await Bun.file(join(directory, '.leader.sqlite')).exists()).toBe(true)
        healthy = false
        expect(leadership.state()).toEqual({
            ready: false,
            reason: 'runtime_unavailable',
            lastError: 'close',
        })
    } finally {
        await leadership.stop()
        await rm(root, { recursive: true, force: true })
    }
})
