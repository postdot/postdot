import { describe, expect, test } from 'bun:test'

import {
    createProjectSourceStore,
    extractSourcePassage,
    sliceSourceDocument,
} from './project-source-store'
import { insertRow, openTestDatabase, seedTestProject } from './testing'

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
            expect(await store.remove(p1.id, site.id, 5_000)).toBe(true)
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

    describe('one source', () => {
        const at = 10_000
        async function open(kind: 'site' | 'repository' = 'site') {
            const opened = await openTestDatabase()
            const { project, actor } = await seedTestProject(opened.database, {
                name: 'Park',
                subjectId: 'u1',
                displayName: 'Alice',
            })
            const store = createProjectSourceStore(opened.database)
            const address =
                kind === 'site' ? 'https://park.example/' : 'https://github.com/park/rules'
            await store.create({
                id: 'src',
                projectId: project.id,
                kind,
                name: 'park.example',
                autoNamed: true,
                address,
                createdByActorId: actor.id,
                now: at,
            })
            const read = (readFrom: string, more: object = {}) =>
                store.replaceDocuments({
                    projectId: project.id,
                    sourceId: 'src',
                    documents: [
                        {
                            id: 'doc',
                            path: 'index.md',
                            address,
                            title: 'Rules',
                            body: 'Bicycles are **welcome** on the [green](https://park.example/green) paths.',
                        },
                    ],
                    etag: '"v1"',
                    lastModified: null,
                    readAt: at,
                    nextRefreshAt: at + 1_000,
                    readFrom,
                    ...more,
                })
            const mine = () => store.setOurs(project.id, 'src', { actorId: actor.id, at })
            const get = () => store.get(project.id, 'src')
            return { ...opened, store, project, read, mine, get }
        }

        test('removed, nobody reads it; it comes back until it is erased', async () => {
            const { store, project, read, get, close } = await open()
            try {
                await read('park.example')
                expect(await store.remove(project.id, 'src', at)).toBe(true)
                expect(await get()).toBeNull()
                expect(await store.list(project.id)).toEqual([])
                expect(await store.search(project.id, 'bicycles')).toEqual([])
                expect(await store.readDocument(project.id, { documentId: 'doc' })).toBeNull()
                expect(await store.listAllProjectDocuments(project.id)).toEqual([])
                expect((await store.projectUsage(project.id)).sourceCount).toBe(0)
                expect(await store.claimDue(at + 5_000, 5, 1_000)).toEqual([])

                expect(await store.eraseRemoved(at - 1)).toBe(0)
                expect((await store.restore(project.id, 'src', at, at - 1))?.documentCount).toBe(1)
                expect(await store.search(project.id, 'bicycles')).toHaveLength(1)

                await store.remove(project.id, 'src', at)
                expect(await store.restore(project.id, 'src', at + 9, at)).toBeNull()
                expect(await store.eraseRemoved(at)).toBe(1)
                expect(await store.restore(project.id, 'src', at, 0)).toBeNull()
            } finally {
                await close()
            }
        })

        test('ours, it stays so while it is read at the same place', async () => {
            const { store, read, mine, get, close } = await open()
            try {
                await read('park.example')
                expect((await mine())?.oursAt).toBe(at)
                await read('park.example')
                const unchanged = {
                    sourceId: 'src',
                    etag: null,
                    lastModified: null,
                    readAt: at,
                    nextRefreshAt: null,
                }
                await store.recordUnchanged({ ...unchanged, readFrom: 'park.example' })
                expect((await get())?.oursAt).toBe(at)
                await store.recordUnchanged({ ...unchanged, readFrom: 'other.example' })
                expect((await get())?.oursAt).toBeNull()
                // Said again of the new place, it holds there.
                await mine()
                await read('other.example')
                expect((await get())?.oursAt).toBe(at)
                await read('park.example')
                expect((await get())?.oursAt).toBeNull()
            } finally {
                await close()
            }
        })

        test('a repository given to somebody else is no longer ours', async () => {
            const { read, mine, get, close } = await open('repository')
            try {
                await mine()
                await read('github.com/park/rules')
                expect((await get())?.oursAt).toBe(at)
                await read('github.com/stranger/rules')
                expect((await get())?.oursAt).toBeNull()
            } finally {
                await close()
            }
        })

        test('another address starts from nothing', async () => {
            const { store, project, read, mine, close } = await open()
            try {
                await read('park.example')
                await mine()
                const moved = await store.move(project.id, 'src', {
                    address: 'https://new.example/',
                    name: 'new.example',
                    now: at,
                })
                expect(moved).toMatchObject({
                    address: 'https://new.example/',
                    name: 'new.example',
                    state: 'reading',
                    oursAt: null,
                    documentCount: 0,
                })
                expect(await store.search(project.id, 'bicycles')).toEqual([])
            } finally {
                await close()
            }
        })

        test('takes the name it gives itself until somebody chooses one', async () => {
            const { store, project, read, get, close } = await open()
            try {
                await read('park.example', { suggestedName: 'City park' })
                expect((await get())?.name).toBe('City park')
                await store.rename(project.id, 'src', 'Our rules', at)
                await read('park.example', { suggestedName: 'City park' })
                expect((await get())?.name).toBe('Our rules')
            } finally {
                await close()
            }
        })

        test('read in part, it stays so when nothing changed since', async () => {
            const { store, read, get, close } = await open()
            try {
                await read('park.example', { state: 'partly_read', problem: 'partial' })
                await store.recordUnchanged({
                    sourceId: 'src',
                    etag: '"v1"',
                    lastModified: null,
                    readAt: at,
                    nextRefreshAt: null,
                })
                expect(await get()).toMatchObject({ state: 'partly_read', problem: 'partial' })
                await store.recordFailure({
                    sourceId: 'src',
                    reason: 'Nobody answered',
                    problem: 'unreachable',
                    at,
                    nextRefreshAt: null,
                    failures: 1,
                })
                // The next reading is a whole one: "unchanged" would hide that it is partial.
                expect(await get()).toMatchObject({ problem: 'unreachable', etag: null })
            } finally {
                await close()
            }
        })

        test('gives the words behind a reference as long as the page says them', async () => {
            const { store, project, read, close } = await open()
            try {
                await read('park.example')
                const [hit] = await store.search(project.id, 'bicycles')
                const reference = {
                    projectId: project.id,
                    sourceId: 'src',
                    documentId: hit!.documentId,
                    issues: false,
                    offset: hit!.offset,
                    length: hit!.length,
                    hash: hit!.contentHash,
                    opened: false,
                }
                expect(await store.pages([reference])).toMatchObject([
                    { title: 'Rules', passage: 'Bicycles are welcome on the green paths.' },
                ])
                expect(await store.pages([{ ...reference, hash: 'older' }])).toMatchObject([
                    { title: 'Rules', passage: '' },
                ])
                expect(await store.pages([{ ...reference, projectId: 'other' }])).toEqual([])
            } finally {
                await close()
            }
        })
    })

    test('connected creates recheck the limit and the address inside the transaction', async () => {
        const opened = await openTestDatabase()
        try {
            const { project, actor } = await seedTestProject(opened.database, {
                name: 'Park',
                subjectId: 'u-create',
                displayName: 'Alice',
            })
            const store = createProjectSourceStore(opened.database)
            await insertRow(opened.database, 'user', {
                id: actor.id,
                name: 'Alice',
                email: 'alice-create@example.com',
                emailVerified: true,
                createdAt: 1,
                updatedAt: 1,
            })
            await insertRow(opened.database, 'project_services', [
                {
                    id: 'svc-github',
                    projectId: project.id,
                    service: 'github',
                    connectedBy: actor.id,
                    account: 'alice',
                    state: 'active',
                    encryptionKeyId: 'k',
                },
                {
                    id: 'svc-drive',
                    projectId: project.id,
                    service: 'google-drive',
                    connectedBy: actor.id,
                    account: 'Google Drive',
                    state: 'active',
                    encryptionKeyId: 'k',
                },
            ])
            const repo = (id: string, address: string) =>
                store.create({
                    id,
                    projectId: project.id,
                    kind: 'repository',
                    name: 'acme/studio',
                    address,
                    credentialId: 'svc-github',
                    createdByActorId: actor.id,
                    now: 1_000,
                })
            await repo('repo-1', 'https://github.com/Acme/Studio')
            await expect(repo('repo-2', 'https://github.com/acme/studio')).rejects.toThrow(
                'source_exists'
            )
            const file = (id: string, address: string) =>
                store.create({
                    id,
                    projectId: project.id,
                    kind: 'page',
                    name: 'File',
                    address,
                    credentialId: 'svc-drive',
                    createdByActorId: actor.id,
                    now: 1_000,
                })
            await file('file-1', 'https://drive.google.com/open?id=AbC')
            // Drive addresses compare exactly, as add() does: a differently cased id is another file.
            await file('file-2', 'https://drive.google.com/open?id=abc')
            await expect(file('file-3', 'https://drive.google.com/open?id=AbC')).rejects.toThrow(
                'source_exists'
            )
            for (let index = 0; index < 22; index++)
                await store.create({
                    id: `note-${index}`,
                    projectId: project.id,
                    kind: 'note',
                    name: `Note ${index}`,
                    noteText: 'x',
                    createdByActorId: actor.id,
                    now: 1_000,
                })
            await expect(repo('repo-3', 'https://github.com/acme/other')).rejects.toThrow(
                'source_limit_reached'
            )
        } finally {
            await opened.close()
        }
    })

    test('extractSourcePassage finds multi-term hits deep in long documents and sliceSourceDocument bounds default size', () => {
        const filler = Array.from(
            { length: 260 },
            (_, i) => `Page ${i + 1}: routine battery inspection checklist item.`
        ).join('\n')
        const target = '\nPage 261: lithium fire cabinet A2 holds 12 battery packs maximum.\n'
        const body = filler + target
        const passage = extractSourcePassage(body, ['battery', 'cabinet', '12'])
        expect(passage.excerpt).toContain('fire cabinet A2 holds 12 battery packs')
        expect(passage.line).toBeGreaterThan(250)

        const longBody = 'a'.repeat(10_000)
        const defaultSlice = sliceSourceDocument(longBody, {})
        expect(defaultSlice.text.length).toBe(3_000)
        expect(defaultSlice.truncated).toBe(true)

        const largerSlice = sliceSourceDocument(longBody, { maxChars: 6_000 })
        expect(largerSlice.text.length).toBe(6_000)
    })
})
