import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, type DatabaseHandle } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const day = 86_400_000

interface Page {
    page: {
        name: string | null
        url: string | null
        enabled: boolean
        revision: number
        content: { title: string; links: { id: string; label: string; url: string }[] }
    }
    suggestedName: string
    canEdit: boolean
    canPublish: boolean
}

let database: DatabaseHandle
let clock: number
let app: ReturnType<typeof createApp>
let access: ReturnType<typeof createAccessStore>
let owner: Person
let projectId: string

type Person = Awaited<ReturnType<typeof person>>

async function person(name: string) {
    let cookie = ''
    const call = async (path: string, method = 'GET', body?: unknown) =>
        app.handle(
            new Request(origin + path, {
                method,
                headers: { origin, 'content-type': 'application/json', cookie },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
    const signup = await call('/api/auth/sign-up/email', 'POST', {
        name,
        email: `${name}@postdot.local`,
        password: 'links-page-password-123',
    })
    expect(signup.status).toBe(200)
    cookie = signup.headers.get('set-cookie')!.split(';', 1)[0]!
    return { call, id: ((await signup.json()) as { user: { id: string } }).user.id }
}

const visit = (path: string, language = 'en') =>
    app.handle(new Request(origin + path, { headers: { 'accept-language': language } }))
const at = (id = projectId) => `/api/projects/${id}/links-page`
const read = async (who: Person, id = projectId) => (await (await who.call(at(id))).json()) as Page
const save = (who: Person, body: unknown, id = projectId) => who.call(at(id), 'PUT', body)
const code = async (response: Response) =>
    ((await response.json()) as { error: { code: string } }).error.code

async function createProject(name: string) {
    const created = await owner.call('/api/projects', 'POST', { name })
    return ((await created.json()) as { project: { id: string } }).project.id
}

async function member(name: string, role: 'editor' | 'viewer') {
    const who = await person(name)
    // Open sign-up makes everybody an owner of the first workspace.
    await database.sql.statement("update member set role = 'member' where user_id = ?1").run(who.id)
    await access.grantProjectUserAccess({ projectId, userId: who.id, role })
    return who
}

beforeEach(async () => {
    clock = 1_800_000_000_000
    database = (await openTestDatabase()).database
    access = createAccessStore(database, { now: () => clock })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'links-page-routes-secret-over-thirty-two-characters',
        access,
        allowAdditionalSignups: true,
    })
    app = createApp({
        database,
        access,
        auth,
        accountOrigins: [origin],
        publisher: createPublisherRuntime(database, {
            apiOrigin: origin,
            webOrigin: origin,
            publisherEncryptionKey: new Uint8Array(32).fill(7),
            publisherEncryptionKeyId: 'links-page-routes',
        }),
        manualStore: { now: () => clock },
    })
    owner = await person('owner')
    projectId = await createProject('Field notes')
})
afterEach(() => closeTestDatabase(database))

describe('who changes the page', () => {
    test('an editor writes it, an owner names it and turns it on', async () => {
        const editor = await member('editor', 'editor')
        expect(await read(editor)).toMatchObject({
            suggestedName: 'field-notes',
            canEdit: true,
            canPublish: false,
            page: { revision: 0, name: null, url: null, enabled: false },
        })
        expect((await save(editor, { revision: 0, content: { title: 'Notes' } })).status).toBe(200)
        for (const change of [{ enabled: true }, { name: 'notes' }]) {
            const refused = await save(editor, { revision: 1, ...change })
            expect(refused.status).toBe(403)
            expect(await code(refused)).toBe('links_page_owner_required')
        }
        const opened = await save(owner, { revision: 1, name: ' Notes ', enabled: true })
        expect(await opened.json()).toMatchObject({
            page: { name: 'notes', url: `${origin}/l/notes`, content: { title: 'Notes' } },
        })
        // What does not change is not a decision of the owner's.
        const again = await save(editor, {
            revision: 2,
            name: 'notes',
            enabled: true,
            content: { title: 'More notes' },
        })
        expect(again.status).toBe(200)
    })

    test('a viewer only reads it, and nobody reads it signed out', async () => {
        const viewer = await member('viewer', 'viewer')
        expect(await read(viewer)).toMatchObject({ canEdit: false, canPublish: false })
        expect((await save(viewer, { revision: 0, content: {} })).status).toBe(403)
        expect((await viewer.call(`${at()}/preview`, 'POST', { content: {} })).status).toBe(403)
        expect((await visit(at())).status).toBe(401)
    })
})

describe('what is kept', () => {
    test('two people never overwrite each other', async () => {
        await save(owner, { revision: 0, content: { title: 'First' } })
        const late = await save(owner, { revision: 0, content: { title: 'Lost' } })
        expect(late.status).toBe(409)
        expect(await code(late)).toBe('links_page_changed')
        expect((await read(owner)).page).toMatchObject({ revision: 1, content: { title: 'First' } })
    })

    test('a link that would run code or a name already used is refused', async () => {
        const link = { label: 'Shop', url: 'javascript:alert(1)' }
        expect(await code(await save(owner, { revision: 0, content: { links: [link] } }))).toBe(
            'links_page_invalid'
        )
        const other = await createProject('Other')
        await save(owner, { revision: 0, name: 'notes', enabled: true }, other)
        expect(await code(await save(owner, { revision: 0, name: 'notes' }))).toBe(
            'links_page_name_taken'
        )
        expect(await code(await save(owner, { revision: 0, name: 'login' }))).toBe(
            'links_page_name_invalid'
        )
        expect(await code(await save(owner, { revision: 0, enabled: true }))).toBe(
            'links_page_name_missing'
        )
        expect((await read(owner)).page.revision).toBe(0)
    })
})

describe('what visitors get', () => {
    test('the page while it is on, and nothing at once when it is turned off', async () => {
        await save(owner, {
            revision: 0,
            name: 'notes',
            content: { title: 'Notes', links: [{ label: 'Shop', url: 'shop.example' }] },
        })
        expect((await visit('/l/notes')).status).toBe(404)
        await save(owner, { revision: 1, enabled: true })
        const page = await visit('/l/notes')
        expect(page.status).toBe(200)
        const html = await page.text()
        expect(html).toContain('href="https://shop.example/"')
        expect(html).not.toContain('<script')
        expect(page.headers.get('content-security-policy')).toContain("default-src 'none'")
        expect(page.headers.get('set-cookie')).toBeNull()
        // A copy kept by a browser must be asked for again, or the page would stay open there.
        expect(page.headers.get('cache-control')).toBe('no-cache')
        await save(owner, { revision: 2, enabled: false })
        expect((await visit('/l/notes')).status).toBe(404)
        expect((await visit('/l/notes/image')).status).toBe(404)
    })

    test('a former name leads to the page for ninety days', async () => {
        await save(owner, { revision: 0, name: 'notes', enabled: true })
        await save(owner, { revision: 1, name: 'field-notes' })
        const moved = await visit('/l/notes')
        expect(moved.status).toBe(302)
        expect(moved.headers.get('location')).toBe('/l/field-notes')
        const typed = await visit('/l/Field-Notes')
        expect(typed.headers.get('location')).toBe('/l/field-notes')
        clock += 91 * day
        expect((await visit('/l/notes')).status).toBe(404)
        expect((await visit('/l/field-notes')).status).toBe(200)
    })

    test('search engines are kept out until they are let in', async () => {
        await save(owner, { revision: 0, name: 'notes', enabled: true })
        expect((await visit('/l/notes')).headers.get('x-robots-tag')).toContain('noindex')
        await save(owner, { revision: 1, content: { allowIndexing: true } })
        const page = await visit('/l/notes')
        expect(page.headers.get('x-robots-tag')).toBe('all')
        expect(await (await visit('/robots.txt')).text()).toContain('Allow: /l/')
        expect(await page.text()).not.toContain('noindex')
    })

    test('markup somebody typed is shown, not run', async () => {
        const typed = '"><img src=x onerror=alert(1)>'
        await save(owner, {
            revision: 0,
            name: 'notes',
            enabled: true,
            content: {
                title: typed,
                description: typed,
                links: [{ label: typed, url: 'a.example' }],
            },
        })
        expect(await (await visit('/l/notes')).text()).not.toContain('<img')
    })

    test('the fixed words in the language of the visitor', async () => {
        await save(owner, { revision: 0, name: 'notes', enabled: true })
        expect(await (await visit('/l/notes', 'fr-CA,fr;q=0.9')).text()).toContain('lang="fr"')
        expect(await (await visit('/l/notes', 'en')).text()).toContain('lang="en"')
    })
})

test('the preview is the page with changes that are not kept', async () => {
    const response = await owner.call(`${at()}/preview`, 'POST', {
        content: { title: 'Draft title' },
        language: 'ar',
    })
    expect(response.status).toBe(200)
    const { html, posts } = (await response.json()) as { html: string; posts: unknown[] }
    expect(html).toContain('Draft title')
    expect(html).toContain('lang="ar"')
    expect(posts).toEqual([])
    expect((await read(owner)).page.revision).toBe(0)
})

test('what happened is in the activity of the project', async () => {
    await save(owner, { revision: 0, name: 'notes', enabled: true })
    await save(owner, { revision: 1, name: 'field-notes' })
    await save(owner, { revision: 2, enabled: false })
    const events = await database.sql
        .statement<{ action: string }, [string]>(
            `select action from audit_events where project_id = ?1
             and action like 'project.links_page%' order by sequence`
        )
        .all(projectId)
    expect(events.map(event => event.action)).toEqual([
        'project.links_page_opened',
        'project.links_page_renamed',
        'project.links_page_closed',
    ])
})
