import { describe, expect, test } from 'bun:test'

import { createProjectSourceStore } from './project-source-store'
import { openTestDatabase, seedTestProject } from './testing'

describe('createProjectSourceStore', () => {
    test('creates, searches with excerpts and places, reads slices, and isolates projects', async () => {
        const opened = await openTestDatabase()
        try {
            const { project: p1, actor: a1 } = await seedTestProject(opened.database, {
                name: 'Park',
                subjectId: 'u1',
                displayName: 'Alice',
            })
            const { project: p2, actor: a2 } = await seedTestProject(opened.database, {
                name: 'Other',
                subjectId: 'u2',
                displayName: 'Bob',
            })
            const store = createProjectSourceStore(opened.database)

            const site = await store.create({
                id: 'src-site',
                projectId: p1.id,
                kind: 'site',
                name: 'Park rules',
                address: 'https://park.example',
                createdByActorId: a1.id,
                now: 1_000,
            })
            expect(site.state).toBe('reading')
            expect(site.nextRefreshAt).toBe(1_000)

            await store.replaceDocuments({
                projectId: p1.id,
                sourceId: site.id,
                documents: [
                    {
                        id: 'doc-faq',
                        path: 'faq.md',
                        address: 'https://park.example/faq',
                        title: 'Visitor FAQ',
                        body: 'Welcome to the park.\n\nLine 3.\nChildren may bring a child bicycle on the green paths until 18:00.\nDogs must stay on a leash.',
                        etag: '"v1"',
                    },
                    {
                        id: 'doc-hours',
                        path: 'hours.md',
                        address: 'https://park.example/hours',
                        title: 'Opening hours',
                        body: 'Open daily from 08:00 to 20:00.',
                    },
                ],
                etag: '"site-v1"',
                lastModified: null,
                readAt: 2_000,
                nextRefreshAt: 88_400_000,
            })

            const note = await store.create({
                id: 'src-note',
                projectId: p2.id,
                kind: 'note',
                name: 'Other project note',
                noteText: 'Secret child bicycle policy for project two only.',
                createdByActorId: a2.id,
                now: 2_500,
            })
            expect(note.state).toBe('ready')
            expect(note.documentCount).toBe(1)

            // Search in p1 finds only p1's document with accurate line and excerpt.
            const hitsP1 = await store.search(p1.id, 'child bicycle')
            expect(hitsP1).toHaveLength(1)
            expect(hitsP1[0]?.documentId).toBe('doc-faq')
            expect(hitsP1[0]?.address).toBe('https://park.example/faq')
            expect(hitsP1[0]?.line).toBeGreaterThanOrEqual(1)
            expect(hitsP1[0]?.excerpt).toContain('child bicycle')

            // Search in p2 never sees p1's documents.
            const hitsP2 = await store.search(p2.id, 'Opening hours')
            expect(hitsP2).toHaveLength(0)

            // Read slice around line 4.
            const slice = await store.readDocument(p1.id, {
                documentId: 'doc-faq',
                line: 4,
                maxChars: 250,
            })
            expect(slice?.text).toContain('child bicycle')
            expect(slice?.line).toBe(4)

            // Cross-project read is refused (returns null).
            expect(await store.readDocument(p2.id, { documentId: 'doc-faq' })).toBeNull()

            // Updating documents removes disappeared pages and updates FTS.
            await store.replaceDocuments({
                projectId: p1.id,
                sourceId: site.id,
                documents: [
                    {
                        id: 'doc-hours',
                        path: 'hours.md',
                        address: 'https://park.example/hours',
                        title: 'Opening hours',
                        body: 'Open daily from 09:00 to 21:00.',
                    },
                ],
                etag: '"site-v2"',
                lastModified: null,
                readAt: 3_000,
                nextRefreshAt: 89_400_000,
            })
            expect(await store.search(p1.id, 'child bicycle')).toHaveLength(0)
            expect(await store.search(p1.id, '21:00')).toHaveLength(1)

            // Removing the source erases its reading copies and FTS entries.
            expect(await store.remove(p1.id, site.id)).toBe(true)
            expect(await store.search(p1.id, '21:00')).toHaveLength(0)
        } finally {
            await opened.close()
        }
    })

    test('claims due sources, recovers interrupted reads on startup, and cascades on project delete', async () => {
        const opened = await openTestDatabase()
        try {
            const { project: p, actor: a } = await seedTestProject(opened.database, {
                name: 'Shop',
                subjectId: 'u3',
                displayName: 'Carol',
            })
            const store = createProjectSourceStore(opened.database)

            await store.create({
                id: 'src-1',
                projectId: p.id,
                kind: 'page',
                name: 'Pricing',
                address: 'https://shop.example/pricing',
                createdByActorId: a.id,
                now: 1_000,
            })

            const claimed = await store.claimDue(1_000, 5, 300_000)
            expect(claimed).toHaveLength(1)
            expect(claimed[0]?.nextRefreshAt).toBe(301_000)

            // Nothing else due while lease is active.
            expect(await store.claimDue(2_000, 5, 300_000)).toHaveLength(0)

            // Simulate restart in the middle of reading: recover resets next_refresh_at to now.
            expect(await store.recoverReadingOnStartup(2_500)).toBe(1)
            const resumed = await store.claimDue(2_500, 5, 300_000)
            expect(resumed).toHaveLength(1)
            expect(resumed[0]?.id).toBe('src-1')

            // Cascade on project delete erases sources and documents.
            await store.replaceDocuments({
                projectId: p.id,
                sourceId: 'src-1',
                documents: [
                    {
                        id: 'doc-1',
                        path: 'index.md',
                        address: 'https://shop.example/pricing',
                        title: 'Pricing',
                        body: 'Starter plan is 9 euros per month.',
                    },
                ],
                etag: null,
                lastModified: null,
                readAt: 3_000,
                nextRefreshAt: 90_000,
            })
            await opened.database.sql
                .statement<never, [string]>('delete from "projects" where "id" = ?1')
                .run(p.id)
            expect(await store.getById('src-1')).toBeNull()
            expect(await store.search(p.id, 'Starter plan')).toHaveLength(0)
        } finally {
            await opened.close()
        }
    })
})
