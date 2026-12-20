import { describe, expect, it } from 'bun:test'

import { createManualStore } from '../manual-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../testing'
import {
    CsvImportReceiptConflictError,
    csvImportReceiptLeaseMs,
    csvImportReceiptRetentionMs,
} from './csv-import-receipt-store'

const DAY = 24 * 60 * 60 * 1000

async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
    const f = await setup()
    try {
        await run(f)
    } finally {
        await closeTestDatabase(f.database)
    }
}

async function setup() {
    const database = (await openTestDatabase()).database
    let now = 1_800_000_000_000
    let sequence = 0
    const store = createManualStore(database, {
        now: () => now,
        createId: () => `generated-${++sequence}`,
    })
    const project = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Import receipts',
        subjectId: 'user-1',
        displayName: 'Operator',
    })
    const channel = await store.createChannel({
        projectId: project.project.id,
        subjectId: 'user-1',
        name: 'Main channel',
    })
    if (channel === null) throw new Error('channel fixture failed')
    const projectId = project.project.id
    const postCount = async () =>
        (await database.sql
            .statement<{ n: number }, [string]>(
                'select count(*) as n from posts where project_id = ?1'
            )
            .get(projectId))!.n
    const advance = (ms: number) => {
        now += ms
    }
    const createWithReceipt = (token: string, text: string, importId = 'import-1', rowIndex = 0) =>
        store.createPost({
            projectId,
            subjectId: 'user-1',
            sourceContent: { body: { text, format: 'plain_text' }, media: [] },
            publications: [{ channelId: channel.id }],
            importReceipt: { importId, rowIndex, ownershipToken: token },
        })
    return { database, store, projectId, channel, postCount, advance, createWithReceipt }
}

describe('CSV import receipts', () => {
    it('replays the committed post when the same import is claimed again', async () => {
        await fixture(async f => {
            const claim = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 0,
            })
            expect(claim.kind).toBe('claimed')
            if (claim.kind !== 'claimed') throw new Error('unreachable')
            const created = await f.createWithReceipt(claim.ownershipToken, 'First post')
            if (created === null) throw new Error('creation must succeed')

            // The response was lost; the retry claims the same row and gets
            // the original post back without creating another one.
            const replay = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 0,
            })
            expect(replay).toEqual({ kind: 'succeeded', postId: created.post.id })
            expect(await f.postCount()).toBe(1)
        })
    })

    it('reports a live claim as in progress and takes over after the lease lapses', async () => {
        await fixture(async f => {
            const first = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 0,
            })
            if (first.kind !== 'claimed') throw new Error('first claim must win')
            const concurrent = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 0,
            })
            expect(concurrent.kind).toBe('in_progress')

            f.advance(csvImportReceiptLeaseMs + 1)
            const takeover = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 0,
            })
            expect(takeover.kind).toBe('claimed')
            if (takeover.kind !== 'claimed') throw new Error('unreachable')
            expect(takeover.ownershipToken).not.toBe(first.ownershipToken)

            // The superseded attempt cannot finish: its creation rolls back
            // and creates no post. The takeover attempt creates the one post.
            await expect(
                f.createWithReceipt(first.ownershipToken, 'Stale attempt post')
            ).rejects.toBeInstanceOf(CsvImportReceiptConflictError)
            expect(await f.postCount()).toBe(0)

            const created = await f.createWithReceipt(takeover.ownershipToken, 'Taken over post')
            if (created === null) throw new Error('creation must succeed')
            expect(await f.postCount()).toBe(1)
            const replay = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 0,
            })
            expect(replay).toEqual({ kind: 'succeeded', postId: created.post.id })
        })
    })

    it('lets a failed row be corrected and retried under the same import id', async () => {
        await fixture(async f => {
            const claim = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 1,
            })
            if (claim.kind !== 'claimed') throw new Error('unreachable')

            // A failure recorded with the wrong token changes nothing.
            expect(
                await f.store.failCsvImportReceipt({
                    projectId: f.projectId,
                    importId: 'import-1',
                    rowIndex: 1,
                    ownershipToken: 'someone-else',
                    error: 'Unknown channel',
                })
            ).toBe(false)
            expect(
                await f.store.claimCsvImportReceipt({
                    projectId: f.projectId,
                    importId: 'import-1',
                    rowIndex: 1,
                })
            ).toMatchObject({ kind: 'in_progress' })

            expect(
                await f.store.failCsvImportReceipt({
                    projectId: f.projectId,
                    importId: 'import-1',
                    rowIndex: 1,
                    ownershipToken: claim.ownershipToken,
                    error: 'Unknown channel',
                })
            ).toBe(true)

            // Corrected row, same import id: claimed again and created.
            const retry = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 1,
            })
            if (retry.kind !== 'claimed') throw new Error('failed row must be retryable')
            const created = await f.createWithReceipt(
                retry.ownershipToken,
                'Corrected post',
                'import-1',
                1
            )
            expect(created?.post.id).toBeTruthy()
            expect(await f.postCount()).toBe(1)
        })
    })

    it('creates new posts for a deliberate re-import under a fresh import id', async () => {
        await fixture(async f => {
            const first = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 0,
            })
            if (first.kind !== 'claimed') throw new Error('unreachable')
            const firstPost = await f.createWithReceipt(first.ownershipToken, 'Same text')

            const second = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-2',
                rowIndex: 0,
            })
            if (second.kind !== 'claimed') throw new Error('fresh id must claim')
            const secondPost = await f.createWithReceipt(
                second.ownershipToken,
                'Same text',
                'import-2',
                0
            )
            expect(secondPost?.post.id).not.toBe(firstPost?.post.id)
            expect(await f.postCount()).toBe(2)
        })
    })

    it('stops replaying after the retention window and purges expired receipts', async () => {
        await fixture(async f => {
            const claim = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 0,
            })
            if (claim.kind !== 'claimed') throw new Error('unreachable')
            await f.createWithReceipt(claim.ownershipToken, 'Old post')

            f.advance(csvImportReceiptRetentionMs + DAY)
            const afterWindow = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 0,
            })
            expect(afterWindow.kind).toBe('claimed')

            // The takeover refreshed the window; once that passes too, the
            // purge removes the row.
            f.advance(csvImportReceiptRetentionMs + DAY)
            expect(await f.store.purgeExpiredCsvImportReceipts()).toBe(1)
            expect(await f.store.purgeExpiredCsvImportReceipts()).toBe(0)
        })
    })

    it('renews a live lease on touch but cannot revive a lapsed one', async () => {
        await fixture(async f => {
            const claim = await f.store.claimCsvImportReceipt({
                projectId: f.projectId,
                importId: 'import-1',
                rowIndex: 0,
            })
            if (claim.kind !== 'claimed') throw new Error('unreachable')
            expect(
                await f.store.touchCsvImportReceipt({
                    projectId: f.projectId,
                    importId: 'import-1',
                    rowIndex: 0,
                    ownershipToken: 'someone-else',
                })
            ).toBe(false)

            f.advance(csvImportReceiptLeaseMs - 60_000)
            expect(
                await f.store.touchCsvImportReceipt({
                    projectId: f.projectId,
                    importId: 'import-1',
                    rowIndex: 0,
                    ownershipToken: claim.ownershipToken,
                })
            ).toBe(true)
            // Past the original lease, still owned thanks to the renewal.
            f.advance(csvImportReceiptLeaseMs - 60_000)
            expect(
                await f.store.claimCsvImportReceipt({
                    projectId: f.projectId,
                    importId: 'import-1',
                    rowIndex: 0,
                })
            ).toMatchObject({ kind: 'in_progress' })

            // Once the renewed lease lapses, touch can no longer revive it.
            f.advance(120_000)
            expect(
                await f.store.touchCsvImportReceipt({
                    projectId: f.projectId,
                    importId: 'import-1',
                    rowIndex: 0,
                    ownershipToken: claim.ownershipToken,
                })
            ).toBe(false)
        })
    })

    it('rejects a negative row index', async () => {
        await fixture(async f => {
            await expect(
                f.store.claimCsvImportReceipt({
                    projectId: f.projectId,
                    importId: 'import-1',
                    rowIndex: -1,
                })
            ).rejects.toThrow('rowIndex')
        })
    })
})
