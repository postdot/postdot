import { afterEach, describe, expect, test } from 'bun:test'

import { announceDriveFilesChanged, subscribeDriveFilesChanged } from './drive-files-sync'

type Listener = (event: { readonly data: unknown }) => void

class FakeBroadcastChannel {
    static readonly channels = new Map<string, Set<FakeBroadcastChannel>>()
    private readonly listeners = new Set<Listener>()
    private closed = false

    constructor(readonly name: string) {
        let group = FakeBroadcastChannel.channels.get(name)
        if (!group) {
            group = new Set()
            FakeBroadcastChannel.channels.set(name, group)
        }
        group.add(this)
    }

    addEventListener(type: string, listener: Listener) {
        if (type === 'message') this.listeners.add(listener)
    }

    postMessage(data: unknown) {
        if (this.closed) return
        for (const peer of FakeBroadcastChannel.channels.get(this.name) ?? []) {
            if (peer === this || peer.closed) continue
            for (const listener of peer.listeners) listener({ data })
        }
    }

    close() {
        this.closed = true
        FakeBroadcastChannel.channels.get(this.name)?.delete(this)
        this.listeners.clear()
    }
}

const originalBroadcastChannel = globalThis.BroadcastChannel
const originalDocument = globalThis.document

afterEach(() => {
    FakeBroadcastChannel.channels.clear()
    ;(globalThis as { BroadcastChannel: unknown }).BroadcastChannel = originalBroadcastChannel
    ;(globalThis as { document: unknown }).document = originalDocument
})

describe('drive-files-sync', () => {
    test('notifies an open card in another tab for the same project', () => {
        ;(globalThis as { BroadcastChannel: unknown }).BroadcastChannel = FakeBroadcastChannel
        ;(globalThis as { document: unknown }).document = undefined

        let count = 0
        const unsubscribe = subscribeDriveFilesChanged('proj-1', 'conn-1', () => {
            count += 1
        })

        announceDriveFilesChanged('proj-1')
        expect(count).toBe(1)

        announceDriveFilesChanged('proj-1', 'conn-1')
        expect(count).toBe(2)

        // Different project or different connection is ignored.
        announceDriveFilesChanged('proj-2')
        announceDriveFilesChanged('proj-1', 'conn-2')
        expect(count).toBe(2)

        unsubscribe()
        announceDriveFilesChanged('proj-1')
        expect(count).toBe(2)
    })

    test('refreshes when the tab becomes visible again', () => {
        ;(globalThis as { BroadcastChannel: unknown }).BroadcastChannel = undefined
        const listeners = new Set<() => void>()
        const fakeDocument = {
            visibilityState: 'hidden' as 'hidden' | 'visible',
            addEventListener(type: string, listener: () => void) {
                if (type === 'visibilitychange') listeners.add(listener)
            },
            removeEventListener(type: string, listener: () => void) {
                if (type === 'visibilitychange') listeners.delete(listener)
            },
        }
        ;(globalThis as { document: unknown }).document = fakeDocument

        let count = 0
        const unsubscribe = subscribeDriveFilesChanged('proj-1', 'conn-1', () => {
            count += 1
        })

        fakeDocument.visibilityState = 'hidden'
        for (const listener of listeners) listener()
        expect(count).toBe(0)

        fakeDocument.visibilityState = 'visible'
        for (const listener of listeners) listener()
        expect(count).toBe(1)

        unsubscribe()
        expect(listeners.size).toBe(0)
    })
})
