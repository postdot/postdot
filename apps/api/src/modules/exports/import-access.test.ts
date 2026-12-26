import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createMediaAssetStore, createProjectArchiveStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { writeProjectArchive } from './project-archive'

const baseURL = 'http://localhost:3000'

test('the person who imports an archive can open the project it became', async () => {
    const { database } = await openTestDatabase()
    const rootDirectory = mkdtempSync(join(tmpdir(), 'import-access-media-'))
    try {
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
        await closeTestDatabase(database)
        rmSync(rootDirectory, { recursive: true, force: true })
    }
})
