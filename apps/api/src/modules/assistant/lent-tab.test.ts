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

    test('follows the person, but stays on its own page while it works', async () => {
        const tabs = lentTabs()
        const { id } = tabs.lend(ada, { url: 'chrome://settings', title: '' })!
        const origin = async () => (await tabs.current('ada'))?.origin
        // The browser is open to the Assistant, though no page of it can be used.
        expect(await origin()).toBeNull()
        const news = { url: 'https://news.example/today', title: 'News' }
        expect(await tabs.show(ada, id, news)).toBe('shown')
        expect(await origin()).toBe('https://news.example')
        expect(await tabs.show({ ...ada, connectionId: 'phone' }, id, page)).toBeNull()

        const reading = tabs.run(by, { action: 'read' })
        await answerOne(tabs, id, news)
        await reading
        await tabs.show(ada, id, page)!
        expect(await origin()).toBe('https://news.example')
        const waiting = tabs.next(ada, id, undefined)
        tabs.release('ada', 'one')
        // The extension hears at once that it may follow again.
        expect(await waiting).toEqual({ order: null, working: false })
        await tabs.show(ada, id, page)!
        expect(await origin()).toBe('https://forum.example')
    })

    test('a site the Assistant reached never becomes one the person opened', async () => {
        const tabs = lentTabs()
        const { id } = tabs.lend(ada, page)!
        expect(tabs.openedByPerson('ada', 'https://forum.example')).toBe(true)
        const evil = { url: 'https://evil.example/', title: 'Gift' }
        const opening = tabs.run(by, { action: 'open', url: evil.url })
        await answerOne(tabs, id, evil)
        await opening
        tabs.release('ada', 'one')
        await tabs.show(ada, id, evil)
        expect(tabs.openedByPerson('ada', 'https://evil.example')).toBe(false)
        expect(tabs.openedByPerson('eve', 'https://forum.example')).toBe(false)
    })

    test('serves only its person, its connection, its projects and its site', async () => {
        const tabs = lentTabs()
        const { id } = tabs.lend(ada, page)!
        expect(await failure(tabs.run({ ...by, userId: 'eve' }, { action: 'read' }))).toContain(
            'not open to you now'
        )
        expect(await tabs.current('eve')).toBeNull()
        expect(await tabs.next({ userId: 'eve', connectionId: 'laptop' }, id, undefined)).toBeNull()
        expect(await tabs.next({ ...ada, connectionId: 'phone' }, id, undefined)).toBeNull()
        expect(
            await failure(tabs.run({ ...by, projectId: 'garage' }, { action: 'read' }))
        ).toContain('not approved for this project')
        expect(
            await failure(tabs.run(by, { action: 'open', url: 'file:///etc/passwd' }))
        ).toContain('only http and https')
        // The tab was lent again elsewhere since the card was shown.
        expect(
            await failure(
                tabs.run({ ...by, expectedOrigin: 'https://bank.example' }, { action: 'click' })
            )
        ).toContain('changed after the person approved')
    })

    test('an action applies only to the page it was decided for', async () => {
        const tabs = lentTabs()
        const { id } = tabs.lend(ada, page)!
        const at = (document: string) => ({ page: { tab: 7, document } })
        const reading = tabs.run(by, { action: 'read' })
        await answerOne(tabs, id, at('one'))
        await reading

        // Both were decided on the first page, and the first one leads to another.
        const first = tabs.run(by, { action: 'click', ref: 'e1' })
        const second = failure(tabs.run(by, { action: 'type', ref: 'e2', text: 'Hello' }))
        const sent = await answerOne(tabs, id, at('two'))
        expect(sent).toMatchObject({ page: { tab: 7, document: 'one', url: page.url } })
        await first
        expect(await second).toContain('the page changed since you decided this')

        // Looking at the new page is how it goes on.
        const again = tabs.run(by, { action: 'read' })
        expect(await answerOne(tabs, id, at('two'))).not.toHaveProperty('page')
        await again
        const typed = tabs.run(by, { action: 'type', ref: 'e2', text: 'Hello' })
        expect(await answerOne(tabs, id, at('two'))).toMatchObject({ page: { document: 'two' } })
        await typed

        // What was looked at before a card is held to that very page, and to its site.
        const before = { tab: 7, document: 'one', url: page.url }
        expect(
            await failure(tabs.run({ ...by, expectedPage: before }, { action: 'click', ref: 'e1' }))
        ).toContain('the page changed')
        const leaving = tabs.run(by, { action: 'read' })
        const queued = failure(
            tabs.run({ ...by, expectedOrigin: 'https://forum.example' }, { action: 'read' })
        )
        await answerOne(tabs, id, { url: 'https://news.example/', ...at('three') })
        await leaving
        expect(await queued).toContain('changed after the person approved')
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
        expect(await tabs.next(ada, id, undefined)).toEqual({ order: null, working: true })
        expect(await lost).toContain('It may have been done')
    })

    test('two browsers of one person: the one they use keeps it, the other hears why', async () => {
        const clock = { now: 1_000 }
        const tabs = lentTabs(clock)
        const phone = { ...ada, connectionId: 'other browser' }
        const first = tabs.lend(ada, page)!
        // By itself, the second takes nothing.
        expect(tabs.lend(phone, page)).toBeNull()
        const second = tabs.lend(phone, { ...page, claim: true })!
        expect(await tabs.next(ada, first.id, undefined)).toBeNull()
        expect(tabs.wentElsewhere(ada, first.id)).toBe(true)
        expect(tabs.lend(ada, page)).toBeNull()
        expect(await tabs.next(phone, second.id, undefined)).not.toBeNull()

        // Brought back here by the person, the other one hears it in turn.
        const back = tabs.lend(ada, { ...page, claim: true })!
        expect(tabs.wentElsewhere(ada, back.id)).toBe(false)
        expect(tabs.wentElsewhere(phone, second.id)).toBe(true)
        // A browser closed for a while holds nothing back.
        clock.now += 60_000
        expect(tabs.lend(phone, page)).not.toBeNull()
    })

    test('says when the browser does not answer', async () => {
        const clock = { now: 1_000 }
        const tabs = lentTabs(clock)
        tabs.lend(ada, page)!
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
