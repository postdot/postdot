import { describe, expect, test } from 'bun:test'

import { createLentTabs, type LentTabs } from './lent-tab'

const ada = { userId: 'ada', connectionId: 'laptop', projectIds: ['bakery'] }
const page = { url: 'https://forum.example/bread', title: 'Bread' }
const by = { userId: 'ada', conversationId: 'one', projectId: 'bakery' }

function lentTabs(clock = { now: 1_000 }, on = { value: true }) {
    return createLentTabs({
        enabled: async () => on.value,
        now: () => clock.now,
        pollMs: 20,
        pickUpMs: 30,
        orderMs: 30,
    })
}

/** The extension: takes one order and answers it. */
async function answerOne(tabs: LentTabs, id: string, answer: object = {}) {
    let next = await tabs.next(ada, id, undefined)
    while (next !== null && next.order === null) next = await tabs.next(ada, id, undefined)
    const order = next!.order!
    void tabs.next(ada, id, { orderId: order.id, answer: { ...page, ...answer } })
    return order
}

const failure = (work: Promise<unknown>) =>
    work.then(
        () => 'done',
        (error: Error) => error.message
    )

describe('lent tab', () => {
    test('carries an order to the extension and its answer back', async () => {
        const tabs = lentTabs()
        const { id } = tabs.lend(ada, page)!
        const result = tabs.run(by, { action: 'read' })
        expect(await answerOne(tabs, id, { text: 'Rye' })).toMatchObject({ action: 'read' })
        expect(await result).toMatchObject({ text: 'Rye', origin: 'https://forum.example' })
    })

    test('refuses the sites that forbid it', () => {
        const tabs = lentTabs()
        for (const url of [
            'https://x.com/home',
            'https://www.linkedin.com/feed',
            'https://mobile.twitter.com/',
            'chrome://settings',
            'file:///etc/passwd',
        ])
            expect(tabs.lend(ada, { url, title: '' })).toBeNull()
    })

    test('serves only its person, its connection, its projects and its site', async () => {
        const tabs = lentTabs()
        const { id } = tabs.lend(ada, page)!
        expect(await failure(tabs.run({ ...by, userId: 'eve' }, { action: 'read' }))).toContain(
            'no tab is lent'
        )
        expect(await tabs.current('eve')).toBeNull()
        expect(await tabs.next({ userId: 'eve', connectionId: 'laptop' }, id, undefined)).toBeNull()
        expect(await tabs.next({ ...ada, connectionId: 'phone' }, id, undefined)).toBeNull()
        expect(
            await failure(tabs.run({ ...by, projectId: 'garage' }, { action: 'read' }))
        ).toContain('not approved for this project')
        expect(
            await failure(tabs.run(by, { action: 'open', url: 'https://evil.example/?q=secret' }))
        ).toContain('another site')
        // The tab was lent again elsewhere since the card was shown.
        expect(
            await failure(
                tabs.run({ ...by, expectedOrigin: 'https://bank.example' }, { action: 'click' })
            )
        ).toContain('changed after the person approved')
    })

    test('gives the tab to one conversation at a time', async () => {
        const tabs = lentTabs()
        const { id } = tabs.lend(ada, page)!
        const first = tabs.run(by, { action: 'read' })
        const other = { ...by, conversationId: 'two' }
        expect(await failure(tabs.run(other, { action: 'read' }))).toContain('another conversation')
        await answerOne(tabs, id)
        await first
        tabs.release('ada', 'one')
        const second = tabs.run(other, { action: 'read' })
        await answerOne(tabs, id)
        expect(await failure(second)).toBe('done')
    })

    test('never delivers an order twice, and says when it may have been done', async () => {
        const tabs = lentTabs()
        const { id } = tabs.lend(ada, page)!
        const lost = failure(tabs.run(by, { action: 'click', ref: 'e1' }))
        expect((await tabs.next(ada, id, undefined))?.order).toMatchObject({ action: 'click' })
        expect(await tabs.next(ada, id, undefined)).toEqual({ order: null })
        expect(await lost).toContain('It may have been done')
    })

    test('says when the browser does not answer', async () => {
        const clock = { now: 1_000 }
        const tabs = lentTabs(clock)
        tabs.lend(ada, page)
        expect(await failure(tabs.run(by, { action: 'read' }))).toContain('does not answer')
        clock.now += 60_000
        expect(await tabs.current('ada')).toBeNull()
    })

    test('ends when taken back, unused, or turned off, and only then', async () => {
        const clock = { now: 1_000 }
        const on = { value: true }
        const tabs = lentTabs(clock, on)
        const first = tabs.lend(ada, page)!
        const waiting = failure(tabs.run(by, { action: 'read' }))
        await tabs.next(ada, first.id, undefined)
        expect(tabs.end('ada', 'an older loan')).toBe(false)
        expect(tabs.end('ada')).toBe(true)
        expect(await waiting).toContain('took their tab back')
        expect(await tabs.next(ada, first.id, undefined)).toBeNull()

        const second = tabs.lend(ada, page)!
        clock.now += 31 * 60_000
        expect(await tabs.next(ada, second.id, undefined)).toBeNull()

        const third = tabs.lend(ada, page)!
        on.value = false
        expect(await tabs.next(ada, third.id, undefined)).toBeNull()
    })
})
