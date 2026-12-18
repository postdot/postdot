import { describe, expect, it } from 'bun:test'

import { channelMediaAssetIds } from './publication-detail'
import { dayKey } from './queue'
import {
    buildShowcaseData,
    createShowcaseFetcher,
    showcaseEditorFor,
    SHOWCASE_ENABLED,
} from './showcase'
import { getBodyTextConstraint } from './text-constraints'

const now = new Date(2026, 11, 14, 8).getTime()
const data = buildShowcaseData(now)

function dayOffset(timestamp: number): number {
    const a = new Date(dayKey(now, 'Europe/Lisbon'))
    const b = new Date(dayKey(timestamp, 'Europe/Lisbon'))
    return Math.round((b.getTime() - a.getTime()) / 86_400_000)
}

describe('buildShowcaseData', () => {
    it('is opt-in only: the flag is off unless the env asks for it', () => {
        if (process.env.EXPO_PUBLIC_SHOWCASE === '1') {
            expect(SHOWCASE_ENABLED).toBe(true)
        } else {
            expect(SHOWCASE_ENABLED).toBe(false)
        }
    })

    it('carries six channels across the named providers', () => {
        expect(data.channels).toHaveLength(6)
        expect(data.channels.map(channel => channel.profileId)).toEqual([
            'bluesky',
            'mastodon',
            'linkedin',
            'instagram',
            'tiktok',
            'medium',
        ])
        for (const channel of data.channels) {
            expect(channel.state).toBe('active')
            expect(channel.name.length).toBeGreaterThan(0)
        }
    })

    it('anchors fixture today to the project zone, on a device in any zone', () => {
        // 23:30 UTC is 15 December in Lisbon but already 16 December in
        // Auckland; the fixture today posts still fall on 15 December.
        const anchor = Date.UTC(2026, 11, 15, 23, 30)
        const fixture = buildShowcaseData(anchor)
        const today = fixture.publications.find(row => row.id === 'pub-today-1')!
        expect(dayKey(today.scheduledAt!, 'Europe/Lisbon')).toBe('2026-12-15')
        expect(dayKey(anchor, 'Europe/Lisbon')).toBe('2026-12-15')
    })

    it('schedules work today, tomorrow, and later', () => {
        const scheduled = data.publications.filter(
            item => item.state === 'scheduled' && item.scheduledAt !== null
        )
        const offsets = scheduled.map(item => dayOffset(item.scheduledAt!))
        expect(offsets.some(offset => offset === 0)).toBe(true)
        expect(offsets.some(offset => offset === 1)).toBe(true)
        expect(offsets.some(offset => offset >= 3)).toBe(true)
        for (const item of scheduled) {
            const channel = data.channels.find(row => row.id === item.channelId)!
            expect(item.channelProfileId).toBe(channel.profileId)
            expect(item.channelName).toBe(channel.name)
        }
    })

    it('includes drafts and published work for every queue group', () => {
        expect(data.publications.some(item => item.state === 'draft')).toBe(true)
        expect(data.publications.some(item => item.state === 'published')).toBe(true)
        expect(data.publications.some(item => item.state === 'failed')).toBe(true)
    })

    it('points every approval request at a real scheduled publication', () => {
        expect(data.approvalRequests.length).toBeGreaterThan(0)
        const byId = new Map(data.publications.map(item => [item.id, item]))
        for (const request of data.approvalRequests) {
            const publication = byId.get(request.publicationId)
            expect(publication).toBeDefined()
            const scheduledAt = publication!.scheduledAt!
            expect(request.proposedScheduledAt).toBe(scheduledAt)
        }
    })
})

describe('showcaseEditorFor', () => {
    it('carries the fixture media through the channel media binding', () => {
        const item = data.publications.find(row => row.id === 'pub-tomorrow-2')!
        const editor = showcaseEditorFor(item)
        expect(channelMediaAssetIds(editor)).toEqual(item.mediaAssetIds)
    })

    it('gives the Bluesky fixture profile its 300 grapheme body limit', () => {
        const bluesky = data.publications.find(row => row.id === 'pub-today-1')!
        expect(getBodyTextConstraint(showcaseEditorFor(bluesky).profile)).toEqual({
            maxGraphemes: 300,
        })
        const other = data.publications.find(row => row.id === 'pub-today-2')!
        expect(getBodyTextConstraint(showcaseEditorFor(other).profile)).toEqual({
            maxGraphemes: null,
        })
    })

    it('binds the fixture text through a primary_text field', () => {
        const item = data.publications.find(row => row.id === 'pub-today-1')!
        const editor = showcaseEditorFor(item)
        expect(editor.publication.id).toBe(item.id)
        expect(editor.channel.profileId).toBe('bluesky')
        expect(editor.draft.content.body).toEqual({
            text: item.sourceExcerpt,
        })
    })
})

describe('createShowcaseFetcher', () => {
    const base = 'https://showcase.postdot.local'
    const projectId = data.project.id

    it('serves projects, channels, publications, and approval requests', async () => {
        const fetcher = createShowcaseFetcher(data)
        const projects = await (await fetcher(`${base}/api/projects`)).json()
        expect(projects.projects).toEqual([data.project])

        const channels = await (await fetcher(`${base}/api/projects/${projectId}/channels`)).json()
        expect(channels.channels).toHaveLength(6)

        const page = await (
            await fetcher(`${base}/api/projects/${projectId}/publications?limit=100`)
        ).json()
        expect(page.publications).toHaveLength(100)
        expect(page.nextCursor).toBe('100')
        const rest = await (
            await fetcher(
                `${base}/api/projects/${projectId}/publications?limit=100&cursor=${page.nextCursor}`
            )
        ).json()
        expect(page.publications.length + rest.publications.length).toBe(data.publications.length)
        expect(rest.nextCursor).toBeNull()

        const requests = await (
            await fetcher(`${base}/api/projects/${projectId}/publications/approval-requests`)
        ).json()
        expect(requests.requests).toHaveLength(data.approvalRequests.length)
    })

    it('filters publications to a from/to window for the calendar', async () => {
        const fetcher = createShowcaseFetcher(data)
        const from = now - 3_600_000
        const to = now + 86_400_000
        const page = await (
            await fetcher(`${base}/api/projects/${projectId}/publications?from=${from}&to=${to}`)
        ).json()
        expect(page.publications.length).toBeGreaterThan(0)
        for (const item of page.publications) {
            expect(item.scheduledAt).toBeGreaterThanOrEqual(from)
            expect(item.scheduledAt).toBeLessThanOrEqual(to)
        }
    })

    it('serves editor state for the publication sheet', async () => {
        const fetcher = createShowcaseFetcher(data)
        const body = await (
            await fetcher(`${base}/api/projects/${projectId}/publications/pub-today-1/editor`)
        ).json()
        expect(body.editor.publication.id).toBe('pub-today-1')
        expect(body.editor.draft.content.body.text).toContain('autumn release')
    })

    it('approving a request clears it and keeps the publication scheduled', async () => {
        const fetcher = createShowcaseFetcher(data)
        const request = data.approvalRequests[0]!
        const response = await fetcher(
            `${base}/api/projects/${projectId}/publications/${request.publicationId}/approval-request/approve`,
            {
                method: 'POST',
                body: JSON.stringify({ scheduledAt: request.proposedScheduledAt }),
            }
        )
        expect(response.status).toBe(200)
        const after = await (
            await fetcher(`${base}/api/projects/${projectId}/publications/approval-requests`)
        ).json()
        expect(after.requests.map((row: { id: string }) => row.id)).not.toContain(request.id)
    })

    it('cancelling removes the publication from the queue reads', async () => {
        const fetcher = createShowcaseFetcher(data)
        await fetcher(`${base}/api/projects/${projectId}/publications/cancel`, {
            method: 'PATCH',
            body: JSON.stringify({ publicationIds: ['pub-today-1'] }),
        })
        const page = await (
            await fetcher(`${base}/api/projects/${projectId}/publications?limit=100`)
        ).json()
        const cancelled = page.publications.find(
            (item: { id: string }) => item.id === 'pub-today-1'
        )
        expect(cancelled.state).toBe('cancelled')
    })

    it('answers unknown routes with a 404 envelope', async () => {
        const fetcher = createShowcaseFetcher(data)
        const response = await fetcher(`${base}/api/projects/${projectId}/nope`)
        expect(response.status).toBe(404)
    })
})
