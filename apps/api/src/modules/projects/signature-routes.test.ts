import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000

interface SignatureItem {
    id: string
    text: string
    isDefault: boolean
    revision: number
}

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
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'signature-routes-secret-over-thirty-two-characters',
        access,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'signature-routes',
    })
    const app = createApp({
        database,
        access,
        auth,
        publisher,
        manualStore: { now: () => now },
    })
    let cookie = ''
    const call = (path: string, method = 'GET', body?: unknown) =>
        app.handle(
            new Request(origin + path, {
                method,
                headers: { origin, 'content-type': 'application/json', cookie },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )

    const signup = await call('/api/auth/sign-up/email', 'POST', {
        name: 'Signature operator',
        email: 'signatures@postdot.local',
        password: 'signature-password-123',
    })
    expect(signup.status).toBe(200)
    cookie = signup.headers.get('set-cookie')!.split(';', 1)[0]!

    const created = await call('/api/projects', 'POST', { name: 'Signatures' })
    expect(created.status).toBe(201)
    const projectId = ((await created.json()) as { project: { id: string } }).project.id
    const root = `/api/projects/${projectId}`

    const list = async () => {
        const response = await call(`${root}/signatures`)
        return { response, body: (await response.json()) as { signatures: SignatureItem[] } }
    }

    return { call, root, list, database }
}

test('create, edit and delete a signature', async () => {
    await fixture(async ({ call, root, list }) => {
        const created = await call(`${root}/signatures`, 'POST', { text: '#fieldnotes' })
        expect(created.status).toBe(201)
        const signature = (await created.json()) as SignatureItem
        expect(signature.text).toBe('#fieldnotes')
        expect(signature.isDefault).toBe(false)

        const edited = await call(`${root}/signatures/${signature.id}`, 'PATCH', {
            text: '#fieldnotes #weekly',
            revision: signature.revision,
        })
        expect(edited.status).toBe(200)
        const updated = (await edited.json()) as SignatureItem
        expect(updated.text).toBe('#fieldnotes #weekly')
        expect(updated.revision).toBe(2)

        const stale = await call(`${root}/signatures/${signature.id}`, 'PATCH', {
            text: 'stale',
            revision: signature.revision,
        })
        expect(stale.status).toBe(409)
        expect(((await stale.json()) as { error: { code: string } }).error.code).toBe(
            'signature_changed'
        )

        const removed = await call(
            `${root}/signatures/${signature.id}?revision=${updated.revision}`,
            'DELETE'
        )
        expect(removed.status).toBe(200)
        expect((await list()).body.signatures).toEqual([])
    })
})

test('at most one signature carries the default', async () => {
    await fixture(async ({ call, root, list }) => {
        const first = await call(`${root}/signatures`, 'POST', {
            text: 'First sign-off',
            isDefault: true,
        })
        expect(first.status).toBe(201)
        const firstSignature = (await first.json()) as SignatureItem
        expect(firstSignature.isDefault).toBe(true)

        const second = await call(`${root}/signatures`, 'POST', {
            text: 'Second sign-off',
            isDefault: true,
        })
        expect(second.status).toBe(201)

        let signatures = (await list()).body.signatures
        expect(signatures.filter(entry => entry.isDefault)).toHaveLength(1)
        expect(signatures.find(entry => entry.id === firstSignature.id)!.isDefault).toBe(false)
        expect(signatures.find(entry => entry.text === 'Second sign-off')!.isDefault).toBe(true)

        // Choosing the default on an existing signature moves it there.
        const moved = await call(`${root}/signatures/${firstSignature.id}`, 'PATCH', {
            isDefault: true,
            revision: signatures.find(entry => entry.id === firstSignature.id)!.revision,
        })
        expect(moved.status).toBe(200)
        signatures = (await list()).body.signatures
        expect(signatures.filter(entry => entry.isDefault)).toHaveLength(1)
        expect(signatures.find(entry => entry.id === firstSignature.id)!.isDefault).toBe(true)

        // Clearing the default leaves the project without one.
        const movedSignature = (await moved.json()) as SignatureItem
        const cleared = await call(`${root}/signatures/${firstSignature.id}`, 'PATCH', {
            isDefault: false,
            revision: movedSignature.revision,
        })
        expect(cleared.status).toBe(200)
        expect((await list()).body.signatures.every(entry => !entry.isDefault)).toBe(true)
    })
})

test('a signature refuses blank text', async () => {
    await fixture(async ({ call, root }) => {
        const refused = await call(`${root}/signatures`, 'POST', { text: '   ' })
        expect(refused.status).toBe(400)
        expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
            'signature_invalid'
        )
    })
})
