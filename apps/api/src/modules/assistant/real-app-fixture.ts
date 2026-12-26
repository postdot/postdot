import { afterEach, expect } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createAssistantPeopleStore,
    createManualStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { assistantKeyCapabilities, assistantTools, type AssistantApi } from './assistant-tools'
import { createAssistantCredentials } from './credentials'
import { createPostActionTransaction } from './post-action-transaction'

/** The real application on a test database, for tools whose value lies in what the API does. */
export const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
export const now = 1_800_000_000_000
const encryptionKey = new Uint8Array(32).fill(7)

type TestDatabase = Awaited<ReturnType<typeof openTestDatabase>>['database']
const openDatabases: TestDatabase[] = []

afterEach(async () => {
    while (openDatabases.length > 0) {
        await closeTestDatabase(openDatabases.pop()!)
    }
})

export async function createTestHarness() {
    const { database } = await openTestDatabase()
    openDatabases.push(database)
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: encryptionKey,
        publisherEncryptionKeyId: 'test-v1',
        bluesky: {
            clientMetadataUrl: 'https://postdot.example.test/oauth/bluesky/client-metadata.json',
            handleResolver: 'https://bsky.social',
        },
    })
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL,
        secret,
        access,
        allowAdditionalSignups: true,
    })
    const app = createApp({ auth, access, database, publisher, manualStore: { now: () => now } })
    const store = createManualStore(database, { now: () => now })
    const people = createAssistantPeopleStore(
        database,
        createSecretCipher({
            domain: 'postdot.assistant-people',
            keyId: 'test-v1',
            key: encryptionKey,
        })
    )
    const credentials = createAssistantCredentials({
        auth,
        people,
        capabilities: async () => assistantKeyCapabilities,
        now: () => now,
    })

    async function signUp(name: string, email: string) {
        const response = await app.handle(
            new Request(`${baseURL}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name, email, password: 'Password123!' }),
            })
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as { user: { id: string } }
        const cookie = response.headers
            .getSetCookie()
            .map(c => c.split(';')[0])
            .join('; ')
        return { userId: body.user.id, cookie }
    }

    function createApiClient(token: string): AssistantApi {
        return {
            now: () => now,
            async call(method, path, body) {
                const response = await app.handle(
                    new Request(`${baseURL}${path}`, {
                        method,
                        headers: {
                            authorization: `Bearer ${token}`,
                            accept: 'application/json',
                            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
                        },
                        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                    })
                )
                const text = await response.text()
                return {
                    status: response.status,
                    body: text === '' ? null : JSON.parse(text),
                }
            },
        }
    }

    const tool = (name: string) => {
        const found = assistantTools.find(item => item.name === name)
        if (!found) throw new Error(`Unknown tool ${name}`)
        return found
    }

    async function createProject(ownerCookie: string, name: string) {
        const response = await app.handle(
            new Request(`${baseURL}/api/projects`, {
                method: 'POST',
                headers: { cookie: ownerCookie, 'content-type': 'application/json' },
                body: JSON.stringify({ name, timeZone: 'UTC' }),
            })
        )
        expect(response.status).toBe(201)
        const body = (await response.json()) as { project: { id: string; name: string } }
        return body.project
    }

    const postActionTransaction = createPostActionTransaction(database.sql)

    return {
        database,
        auth,
        access,
        app,
        store,
        people,
        credentials,
        postActionTransaction,
        signUp,
        createProject,
        createApiClient,
        tool,
    }
}
