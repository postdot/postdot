import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import { createZipWriter } from '@postdot/core'
import {
    createAccessStore,
    createMediaAssetStore,
    createProjectArchiveStore,
    createProjectGuidelineStore,
    createProjectMethodsStore,
    createProjectSourceStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { writeProjectArchive } from './project-archive'

const baseURL = 'http://localhost:3000'

async function setupImporter() {
    const { database } = await openTestDatabase()
    const rootDirectory = mkdtempSync(join(tmpdir(), 'import-access-media-'))
    const store = createLocalMediaStore({
        storeId: 'import-access',
        rootDirectory,
        maxObjectBytes: 10_000_000,
    })
    const access = createAccessStore(database, {})
    const auth = createAuth(database, {
        baseURL,
        secret: 'a-test-secret-which-is-long-enough-to-sign',
        access,
        allowAdditionalSignups: true,
    })
    const app = createApp({
        auth,
        access,
        database,
        publisher: createPublisherRuntime(database, {
            apiOrigin: baseURL,
            webOrigin: 'http://localhost:5173',
            publisherEncryptionKey: new Uint8Array(32).fill(7),
            publisherEncryptionKeyId: 'test-v1',
            bluesky: {
                clientMetadataUrl:
                    'https://postdot.example.test/oauth/bluesky/client-metadata.json',
                handleResolver: 'https://bsky.social',
            },
        }),
        media: createMediaAssetStore(database, store),
    })
    const signedUp = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email: 'editor@example.test',
                name: 'Editor',
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    const cookie = signedUp.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
    const ask = (path: string, init: RequestInit = {}, type = 'application/json') =>
        app.handle(
            new Request(`${baseURL}${path}`, {
                ...init,
                headers: { cookie, 'content-type': type },
            })
        )
    const created = await ask('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'Field notes' }),
    })
    const { project } = (await created.json()) as { readonly project: { readonly id: string } }
    return {
        database,
        store,
        ask,
        project,
        cleanup: async () => {
            await closeTestDatabase(database)
            rmSync(rootDirectory, { recursive: true, force: true })
        },
    }
}

const validContent = (headline: string) =>
    JSON.stringify({ headline, body: { text: 'Body', format: 'plain_text' }, media: [] })

/** A hand-built archive, for rows a real export would never produce. */
async function handBuiltArchive(collections: Record<string, unknown[]>): Promise<Uint8Array> {
    const chunks: Uint8Array[] = []
    const zip = createZipWriter(async chunk => {
        chunks.push(chunk)
    })
    const write = async (name: string, value: unknown) => {
        const sink = await zip.begin(name)
        await sink.write(new TextEncoder().encode(JSON.stringify(value)))
        await sink.close()
    }
    await write('manifest.json', {
        format: 'postdot-project-archive',
        schemaVersion: 1,
        exportedAt: 1_800_000_000_000,
        generator: 'test',
        project: { id: 'source-project', name: 'Source', timeZone: 'UTC' },
        counts: Object.fromEntries(
            Object.entries(collections).map(([name, rows]) => [name, rows.length])
        ),
        media: { assets: 0, bytes: 0, missing: 0 },
        skipped: [],
    })
    await write('project.json', { name: 'Source', time_zone: 'UTC' })
    for (const [name, rows] of Object.entries(collections))
        await write(`collections/${name}.json`, rows)
    await zip.finish()
    const archive = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
    let offset = 0
    for (const chunk of chunks) {
        archive.set(chunk, offset)
        offset += chunk.byteLength
    }
    return archive
}

const postRow = {
    id: 'post-1',
    title: 'Post 1',
    source_content: validContent('Post 1'),
    created_at: 10,
    updated_at: 10,
}

test('the person who imports an archive can open the project it became', async () => {
    const { database, store, ask, project, cleanup } = await setupImporter()
    try {
        const chunks: Uint8Array<ArrayBuffer>[] = []
        await writeProjectArchive({
            projectId: project.id,
            store: createProjectArchiveStore(database),
            media: store,
            mediaObjects: [],
            write: async chunk => {
                chunks.push(new Uint8Array(chunk))
            },
            now: Date.now,
            generator: 'test',
        })
        const imported = await ask(
            '/api/exports/import',
            { method: 'POST', body: new Blob(chunks) },
            'application/zip'
        )
        expect(imported.status).toBe(201)
        const { projectId } = (await imported.json()) as { readonly projectId: string }
        expect(projectId).not.toBe(project.id)
        expect((await ask(`/api/projects/${projectId}/channels`)).status).toBe(200)
    } finally {
        await cleanup()
    }
})

test('imports sources, methods and guidelines uploaded over HTTP', async () => {
    const { database, ask, cleanup } = await setupImporter()
    try {
        const archive = await handBuiltArchive({
            posts: [postRow],
            sources: [
                { id: 'garden', kind: 'page', name: 'Garden', address: 'https://garden.example' },
                { id: 'note-1', kind: 'note', name: 'Field notes', note_text: 'Harvest words' },
                { id: 'secret', kind: 'page', name: 'Secret handbook', private: 1 },
            ],
            methods: [
                {
                    id: 'builtin-1',
                    key: 'developers',
                    origin: 'postdot',
                    name: '',
                    serves: '',
                    lines: '[]',
                    state: 'kept',
                    portraits: '[]',
                },
                {
                    id: 'own-1',
                    origin: 'person',
                    name: 'Harvest report',
                    serves: 'News',
                    lines: JSON.stringify(['Name the harvest first', 'Close with what changed']),
                    state: 'kept',
                    portraits: '[]',
                },
            ],
            guidelines: [
                {
                    id: 'guide-1',
                    topic: 'tone',
                    statement: 'Write in a warm voice',
                    source: 'studio',
                },
            ],
        })
        const imported = await ask(
            '/api/exports/import',
            { method: 'POST', body: new Blob([archive]) },
            'application/zip'
        )
        expect(imported.status).toBe(201)
        const result = (await imported.json()) as {
            readonly projectId: string
            readonly counts: Readonly<Record<string, number>>
            readonly skipped: readonly string[]
        }
        expect(result.counts).toMatchObject({
            posts: 1,
            sources: 2,
            methods: 2,
            guidelines: 1,
        })
        expect(result.skipped).toContain('sourcesPrivate')
        const sourceStore = createProjectSourceStore(database)
        const sources = await sourceStore.list(result.projectId)
        expect(sources.map(source => source.name).sort()).toEqual(['Field notes', 'Garden'])
        const note = sources.find(source => source.kind === 'note')
        expect(
            note === undefined ? null : await sourceStore.noteText(result.projectId, note.id)
        ).toBe('Harvest words')
        expect(await createProjectMethodsStore(database).list(result.projectId)).toHaveLength(2)
        const guidelines = await createProjectGuidelineStore(database).list(result.projectId)
        expect(guidelines.map(guideline => guideline.statement)).toEqual(['Write in a warm voice'])
    } finally {
        await cleanup()
    }
})

test('brings the posts back from an archive with an unknown method, too many sources and a private address', async () => {
    const { database, ask, cleanup } = await setupImporter()
    try {
        const archive = await handBuiltArchive({
            posts: [postRow],
            methods: [
                {
                    id: 'unknown-1',
                    key: 'no_such_method',
                    origin: 'postdot',
                    name: '',
                    serves: '',
                    lines: '[]',
                    state: 'kept',
                    portraits: '[]',
                },
            ],
            sources: [
                {
                    id: 'loopback',
                    kind: 'site',
                    name: 'Loopback',
                    address: 'https://127.0.0.1/admin',
                },
                ...Array.from({ length: 25 }, (_, index) => ({
                    id: `site-${index}`,
                    kind: 'site' as const,
                    name: `Site ${index}`,
                    address: `https://site${index}.example`,
                })),
            ],
        })
        const imported = await ask(
            '/api/exports/import',
            { method: 'POST', body: new Blob([archive]) },
            'application/zip'
        )
        expect(imported.status).toBe(201)
        const result = (await imported.json()) as {
            readonly projectId: string
            readonly counts: Readonly<Record<string, number>>
            readonly skipped: readonly string[]
        }
        expect(result.counts.posts).toBe(1)
        expect(result.counts.methods).toBeUndefined()
        // The first 25 rows in archive order are eligible: the loopback one is
        // left out, the 26th row is past the limit.
        expect(result.counts.sources).toBe(24)
        expect(result.skipped).toContain('sources')
        expect(result.skipped).toContain('methods')
        const posts = await database.sql
            .statement<{ readonly count: number }, [string]>(
                'select count(*) as count from "posts" where "project_id" = ?1'
            )
            .get(result.projectId)
        expect(Number(posts?.count)).toBe(1)
    } finally {
        await cleanup()
    }
})
