import { describe, expect, test } from 'bun:test'

import {
    browserQueueLimits,
    createBrowserSessionQueue,
    type BrowserQueueRequestResult,
    type BrowserSessionQueue,
} from './browser-queue'

/**
 * The browser start queue (SPEC-022 PR 5): six live sessions per
 * installation, two per project, two per person, sixteen waiting, thirty
 * seconds at most, and a cancel that removes the request.
 *
 * Time is injected, so the thirty second wait and the idle release are proven
 * without a sleep.
 */

function clock(start = 1_000_000) {
    let at = start
    return {
        now: () => at,
        advance: (ms: number) => {
            at += ms
        },
    }
}

function start(
    queue: BrowserSessionQueue,
    projectId: string,
    userId: string,
    profile = 'default'
): BrowserQueueRequestResult {
    const result = queue.request({ projectId, userId, profile })
    if (result.ticket !== undefined && result.state === 'ready') queue.claim(result.ticket)
    return result
}

describe('browser start queue', () => {
    test('admits six sessions installation-wide and queues the seventh with its position', () => {
        const queue = createBrowserSessionQueue()
        const live = ['a', 'b', 'c', 'd', 'e', 'f'].map(project =>
            start(queue, project, `person-${project}`)
        )
        for (const result of live) {
            expect(result.state).toBe('ready')
            expect(result.position).toBe(0)
        }

        const seventh = queue.request({ projectId: 'g', userId: 'person-g', profile: 'default' })
        expect(seventh.state).toBe('queued')
        expect(seventh.position).toBe(1)
        expect(seventh.waiting).toBe(1)
        expect(seventh.maxWaitMs).toBe(browserQueueLimits.maxWaitMs)

        const eighth = queue.request({ projectId: 'h', userId: 'person-h', profile: 'default' })
        expect(eighth.position).toBe(2)

        // Releasing one live slot gives it to the head of the line.
        queue.release(live[0]!.ticket!)
        expect(queue.status(seventh.ticket!)?.state).toBe('ready')
        expect(queue.status(eighth.ticket!)?.state).toBe('queued')
    })

    test('two sessions per project and two per person, whichever comes first', () => {
        const byProject = createBrowserSessionQueue()
        expect(start(byProject, 'a', 'one').state).toBe('ready')
        expect(start(byProject, 'a', 'two', 'blog').state).toBe('ready')
        const thirdForProject = byProject.request({
            projectId: 'a',
            userId: 'three',
            profile: 'third',
        })
        expect(thirdForProject.state).toBe('queued')

        const byPerson = createBrowserSessionQueue()
        expect(start(byPerson, 'a', 'one').state).toBe('ready')
        expect(start(byPerson, 'b', 'one').state).toBe('ready')
        const thirdForPerson = byPerson.request({
            projectId: 'c',
            userId: 'one',
            profile: 'third',
        })
        expect(thirdForPerson.state).toBe('queued')
    })

    test('a full line reports busy, and the request expires after thirty seconds', () => {
        const queue = createBrowserSessionQueue({ maxLive: 1 })
        start(queue, 'a', 'one')
        for (let index = 0; index < browserQueueLimits.maxWaiting; index += 1) {
            const result = queue.request({
                projectId: `p-${index}`,
                userId: `u-${index}`,
                profile: 'default',
            })
            expect(result.state).toBe('queued')
        }
        const full = queue.request({
            projectId: 'overflow',
            userId: 'overflow',
            profile: 'default',
        })
        expect(full.state).toBe('busy')
        expect(full.ticket).toBeUndefined()

        const time = clock()
        const timed = createBrowserSessionQueue({ now: time.now, maxLive: 1 })
        start(timed, 'a', 'one')
        const queued = timed.request({ projectId: 'b', userId: 'two', profile: 'default' })
        expect(timed.status(queued.ticket!)?.state).toBe('queued')
        time.advance(browserQueueLimits.maxWaitMs)
        expect(timed.status(queued.ticket!)?.state).toBe('busy')
    })

    test('cancel removes the request, so nothing starts', () => {
        const queue = createBrowserSessionQueue({ maxLive: 1 })
        start(queue, 'a', 'one')
        const queued = queue.request({ projectId: 'b', userId: 'two', profile: 'default' })
        expect(queue.cancel(queued.ticket!)).toBe('cancelled')
        expect(queue.status(queued.ticket!)?.state).toBe('busy')
        expect(queue.snapshot().waiting).toBe(0)
        expect(queue.claim(queued.ticket!)).toBe('cancelled')
    })

    test('cancelling a live session leaves it live: sign out instead', () => {
        const queue = createBrowserSessionQueue()
        const live = start(queue, 'a', 'one')
        expect(queue.cancel(live.ticket!)).toBe('live')
        expect(queue.snapshot().live).toBe(1)
    })

    test('a slot nobody touched for five minutes is released to a new start', () => {
        const time = clock()
        const queue = createBrowserSessionQueue({ now: time.now, maxLive: 1 })
        start(queue, 'a', 'one')
        expect(queue.request({ projectId: 'b', userId: 'two', profile: 'default' }).state).toBe(
            'queued'
        )

        time.advance(browserQueueLimits.liveIdleMs - 1)
        expect(queue.snapshot().live).toBe(1)

        // The idle slot comes back, so a new start needs no wait.
        time.advance(1)
        expect(queue.snapshot().live).toBe(0)
        expect(queue.request({ projectId: 'c', userId: 'three', profile: 'default' }).state).toBe(
            'ready'
        )
    })

    test('touching a live session keeps its slot', () => {
        const time = clock()
        const queue = createBrowserSessionQueue({ now: time.now, maxLive: 1 })
        const live = start(queue, 'a', 'one')
        for (let step = 0; step < 3; step += 1) {
            time.advance(4 * 60_000)
            queue.touch(live.ticket!)
        }
        expect(queue.snapshot().live).toBe(1)
        expect(queue.request({ projectId: 'b', userId: 'two', profile: 'default' }).state).toBe(
            'queued'
        )
    })

    test('a session that already holds a slot is found, not queued behind itself', () => {
        const queue = createBrowserSessionQueue({ maxLive: 1 })
        const live = start(queue, 'a', 'one')
        // The same project and profile reuses the slot, even for another person.
        expect(queue.liveTicketFor('a', 'default')).toBe(live.ticket)
        expect(queue.liveTicketFor('a', 'blog')).toBeUndefined()
        expect(queue.projectOf(live.ticket!)).toBe('a')
        expect(queue.projectOf('missing')).toBeUndefined()
    })

    test('a reserved slot nobody claimed lapses after the wait window', () => {
        const time = clock()
        const queue = createBrowserSessionQueue({ now: time.now, maxLive: 1 })
        const reserved = queue.request({ projectId: 'a', userId: 'one', profile: 'default' })
        expect(reserved.state).toBe('ready')
        time.advance(browserQueueLimits.maxWaitMs)
        expect(queue.status(reserved.ticket!)?.state).toBe('busy')
        expect(queue.snapshot().live).toBe(0)
    })

    test('releasing two slots promotes two waiting starts', () => {
        const queue = createBrowserSessionQueue({ maxLive: 2 })
        const first = start(queue, 'a', 'one')
        const second = start(queue, 'b', 'two')
        const third = queue.request({ projectId: 'c', userId: 'three', profile: 'default' })
        const fourth = queue.request({ projectId: 'd', userId: 'four', profile: 'default' })
        queue.release(first.ticket!)
        queue.release(second.ticket!)
        expect(queue.status(third.ticket!)?.state).toBe('ready')
        expect(queue.status(fourth.ticket!)?.state).toBe('ready')
    })

    test('cancel is bound to the requesting project and person', () => {
        const queue = createBrowserSessionQueue({ maxLive: 1 })
        start(queue, 'a', 'one')
        const waiting = queue.request({ projectId: 'b', userId: 'two', profile: 'default' })
        expect(waiting.state).toBe('queued')
        expect(queue.requesterOf(waiting.ticket!)).toBe('two')
        // Another project cannot cancel it, and neither can another person.
        expect(queue.cancel(waiting.ticket!, { projectId: 'a', userId: 'two' })).toBeNull()
        expect(queue.cancel(waiting.ticket!, { projectId: 'b', userId: 'one' })).toBeNull()
        expect(queue.status(waiting.ticket!)?.state).toBe('queued')
        expect(queue.cancel(waiting.ticket!, { projectId: 'b', userId: 'two' })).toBe('cancelled')
    })

    test('signing out frees every slot the project held', () => {
        const queue = createBrowserSessionQueue({ maxLive: 1 })
        start(queue, 'a', 'one')
        const waiting = queue.request({ projectId: 'b', userId: 'two', profile: 'default' })
        expect(waiting.state).toBe('queued')
        queue.releaseProject('a')
        expect(queue.status(waiting.ticket!)?.state).toBe('ready')

        const many = createBrowserSessionQueue()
        start(many, 'a', 'one')
        start(many, 'a', 'two', 'blog')
        many.releaseProject('a')
        expect(many.snapshot().live).toBe(0)
    })
})
