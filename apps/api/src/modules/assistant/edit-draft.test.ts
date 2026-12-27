import { describe, expect, test } from 'bun:test'

import type { AssistantApprovalSnapshot } from '@postdot/core'

import { captureApprovalSnapshot, type AssistantApi } from './assistant-tools'
import { createTestHarness, now } from './real-app-fixture'

const hour = 3_600_000

/** A project with three channels, and the tools called as its owner through the real API. */
async function editorial() {
    const harness = await createTestHarness()
    const owner = await harness.signUp('Ada', 'ada@postdot.test')
    const api = harness.createApiClient(await harness.credentials.ensure(owner.userId))
    const project = await harness.createProject(owner.cookie, 'Editorial')
    const base = `/api/projects/${project.id}`
    for (const [name, profile] of [
        ['Newsletter', 'manual-message'],
        ['Blog', 'manual-message'],
        ['Bluesky', 'bluesky'],
    ])
        expect((await api.call('POST', `${base}/channels`, { name, profile })).status).toBe(201)

    const run = (name: string, input: Record<string, unknown>, as: AssistantApi = api) =>
        harness.tool(name).run({ project: project.id, ...input }, as) as Promise<string>
    /** Asks for the card, then applies what it showed. */
    const approve = async (
        name: string,
        input: Record<string, unknown>,
        between?: () => Promise<unknown>
    ): Promise<{ card: AssistantApprovalSnapshot; text: string }> => {
        const call = { project: project.id, ...input }
        const card = await captureApprovalSnapshot(name, call, api)
        await between?.()
        return { card, text: (await harness.tool(name).run(call, api, card)) as string }
    }
    interface Editor {
        publication: { id: string; postId: string; state: string; scheduledAt: number | null }
        post: { sourceContent: { body: { text: string } } }
        draft: { content: { body?: string; text?: string; thread?: { text: string }[] } }
        selectedTarget: { content: { body?: string } } | null
    }
    const on = async (channel: string): Promise<Editor> => {
        const list = (await api.call('GET', `${base}/publications?limit=50`)).body as {
            publications: { id: string; channelName: string }[]
        }
        const id = list.publications.find(item => item.channelName === channel)!.id
        const { body } = await api.call('GET', `${base}/publications/${id}/editor`)
        return (body as { editor: Editor }).editor
    }
    return { run, approve, on, api, base }
}

describe('edit_draft', () => {
    test('changes the whole post from the id of one publication, and shows the text first', async () => {
        const { run, approve, on } = await editorial()
        await run('create_draft', { text: 'A long text.', channels: ['Newsletter', 'Blog'] })
        const { card, text } = await approve('edit_draft', {
            post: (await on('Blog')).publication.id,
            text: 'Short.',
        })

        expect(card.summaryLines).toEqual(['Short.'])
        expect(card.targets.map(target => target.channelName).toSorted()).toEqual([
            'Blog',
            'Newsletter',
        ])
        expect(text).toContain('Text changed on')
        expect((await on('Newsletter')).draft.content.body).toBe('Short.')
        expect((await on('Blog')).draft.content.body).toBe('Short.')
        expect((await on('Blog')).post.sourceContent.body.text).toBe('Short.')
    })

    test('changes one channel and leaves the others and the shared text', async () => {
        const { run, approve, on } = await editorial()
        await run('create_draft', {
            title: 'Opening',
            text: 'We open at nine.',
            channels: ['Newsletter', 'Blog'],
        })
        const { card } = await approve('edit_draft', {
            post: 'opening',
            text: 'Open at nine!',
            channels: ['Blog'],
        })

        expect(card.targets.map(target => target.channelName)).toEqual(['Blog'])
        expect((await on('Blog')).draft.content.body).toBe('Open at nine!')
        expect((await on('Newsletter')).draft.content.body).toBe('We open at nine.')
        expect((await on('Newsletter')).post.sourceContent.body.text).toBe('We open at nine.')
    })

    test('a scheduled post keeps its time and sends the new text', async () => {
        const { run, approve, on } = await editorial()
        await run('create_draft', { text: 'Old.', channels: ['Blog'] })
        const { id } = (await on('Blog')).publication
        await approve('schedule_publications', { publications: [id], time: '2027-02-01 10:00' })
        const before = await on('Blog')
        expect(before.publication.state).toBe('scheduled')

        const { text } = await approve('edit_draft', { post: id, text: 'New.' })

        const after = await on('Blog')
        expect(text).toContain('Blog stays scheduled for 2027-02-01 10:00')
        expect(after.publication.state).toBe('scheduled')
        expect(after.publication.scheduledAt).toBe(before.publication.scheduledAt)
        expect(after.selectedTarget?.content.body).toBe('New.')
    })

    test('a planned post is confirmed by scheduling it', async () => {
        const { run, approve, on, api, base } = await editorial()
        await run('create_draft', { text: 'Planned.', channels: ['Blog'] })
        const { id } = (await on('Blog')).publication
        expect(
            (
                await api.call('POST', `${base}/publications/${id}/draft/promote`, {
                    expectedRevision: 1,
                    scheduledAt: now + 48 * hour,
                    planned: true,
                })
            ).status
        ).toBe(200)
        expect((await on('Blog')).publication.state).toBe('planned')

        await approve('schedule_publications', { publications: [id], time: '2027-02-01 10:00' })

        expect((await on('Blog')).publication.state).toBe('scheduled')
    })

    test('a planned post takes the new text and still waits for somebody to confirm it', async () => {
        const { run, approve, on, api, base } = await editorial()
        await run('create_draft', { text: 'Old.', channels: ['Blog'] })
        const { id } = (await on('Blog')).publication
        const planned = await api.call('POST', `${base}/publications/${id}/draft/promote`, {
            expectedRevision: 1,
            scheduledAt: now + 48 * hour,
            planned: true,
        })
        expect(planned.status).toBe(200)

        await approve('edit_draft', { post: id, text: 'New.' })

        const after = await on('Blog')
        expect(after.publication.state).toBe('planned')
        expect(after.selectedTarget?.content.body).toBe('New.')
    })

    test('keeps the rest of a thread when only its first message changes', async () => {
        const { run, approve, on } = await editorial()
        await run('create_draft', {
            text: 'One.',
            thread: ['Two.', 'Three.'],
            channels: ['Bluesky'],
        })
        await approve('edit_draft', {
            post: (await on('Bluesky')).publication.id,
            text: 'First.',
            thread: [],
        })

        const { content } = (await on('Bluesky')).draft
        expect(content.text).toBe('First.')
        expect(content.thread?.map(message => message.text)).toEqual(['Two.', 'Three.'])
    })

    test('refuses when the text changed between the card and the answer', async () => {
        const { run, approve, on } = await editorial()
        await run('create_draft', { text: 'Old.', channels: ['Blog'] })
        const post = (await on('Blog')).publication.id

        await expect(
            approve('edit_draft', { post, text: 'From the assistant.' }, () =>
                approve('edit_draft', { post, text: 'From somebody else.' })
            )
        ).rejects.toThrow('changed after approval')
        expect((await on('Blog')).draft.content.body).toBe('From somebody else.')
    })

    test('says why a cancelled post cannot be edited', async () => {
        const { run, approve, on } = await editorial()
        await run('create_draft', { text: 'Old.', channels: ['Blog'] })
        const { id } = (await on('Blog')).publication
        await approve('schedule_publications', { publications: [id], time: '2027-02-01 10:00' })
        await approve('cancel_publications', { publications: [id] })

        await expect(approve('edit_draft', { post: id, text: 'New.' })).rejects.toThrow('cancelled')
    })
})

describe('what a model often gets wrong', () => {
    test('one post holds a different text per channel', async () => {
        const { run, on } = await editorial()
        await run('create_draft', {
            text: 'Three friendly sentences.',
            channels: ['Newsletter', 'Bluesky'],
            versions: [{ channel: 'bluesky', text: 'One.' }],
        })

        expect((await on('Newsletter')).draft.content.body).toBe('Three friendly sentences.')
        expect((await on('Bluesky')).draft.content.text).toBe('One.')
        expect((await on('Bluesky')).publication.postId).toBe(
            (await on('Newsletter')).publication.postId
        )
    })

    test('a version for a channel outside the list is refused before anything is created', async () => {
        const { run } = await editorial()
        await expect(
            run('create_draft', {
                text: 'Shared.',
                channels: ['Newsletter'],
                versions: [{ channel: 'Blog', text: 'Own.' }],
            })
        ).rejects.toThrow('Add it to channels too')
        expect(await run('list_publications', {})).toBe('No publications.')
    })

    test('cancelling a whole post by its title or one channel asks which was meant', async () => {
        const { run, approve, on } = await editorial()
        await run('create_draft', {
            title: 'Roadmap',
            text: 'Spring.',
            channels: ['Newsletter', 'Blog'],
        })
        const ids = [(await on('Newsletter')).publication.id, (await on('Blog')).publication.id]
        await approve('schedule_publications', { publications: ids, time: '2027-02-01 10:00' })

        for (const post of ['Roadmap', ids[1]])
            await expect(approve('cancel_post', { post })).rejects.toThrow(
                'use cancel_publications'
            )
        await approve('cancel_post', { post: (await on('Blog')).publication.postId })
        expect((await on('Newsletter')).publication.state).toBe('cancelled')
    })

    test('a comment reaches the post behind a publication id', async () => {
        const { run, on } = await editorial()
        await run('create_draft', { text: 'Draft.', channels: ['Blog'] })
        const { id, postId } = (await on('Blog')).publication
        await run('add_post_comment', { post: id, body: 'Check the numbers.' })
        expect(await run('list_post_comments', { post: postId })).toContain('Check the numbers.')
    })

    test('reading a post id reads its one publication, or lists them', async () => {
        const { run, on } = await editorial()
        await run('create_draft', { text: 'Alone.', channels: ['Blog'] })
        expect(
            await run('read_publication', { publication: (await on('Blog')).publication.postId })
        ).toContain('Alone.')
    })

    test('"now" is close enough to publish and still ahead when somebody approves late', async () => {
        const { run, approve, on } = await editorial()
        await run('create_draft', { text: 'Go.', channels: ['Blog'] })
        const { card } = await approve('schedule_publications', {
            publications: [(await on('Blog')).publication.id],
            time: 'now',
        })
        expect(card.scheduledAt).toBeGreaterThan(now)
        expect(card.scheduledAt).toBeLessThanOrEqual(now + hour / 30)
    })

    test('a date that forgot the new year is refused with the year it needs', async () => {
        const { run, approve, on } = await editorial()
        await run('create_draft', { text: 'Go.', channels: ['Blog'] })
        // The clock says 15 January 2027.
        await expect(
            approve('schedule_publications', {
                publications: [(await on('Blog')).publication.id],
                time: '2026-02-01 10:00',
            })
        ).rejects.toThrow('2027-02-01 10:00')
    })
})
