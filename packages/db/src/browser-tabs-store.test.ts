import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createLocalMediaStore } from '@postdot/media'

import { createAssistantConversationStore } from './assistant-conversation-store'
import {
    BrowserTabConversationGoneError,
    BrowserTabPopupRateLimitedError,
    BrowserTabProjectMismatchError,
    browserTabSetLimit,
    createBrowserTabRecorder,
    createBrowserTabStore,
    sanitizeBrowserTabUrl,
    type BrowserTabScope,
    type BrowserTabStore,
} from './browser-tabs-store'
import type { DatabaseHandle } from './client'
import { createManualStore } from './manual-store'
import { createResourceLifecycleStore } from './resource-lifecycle-store'
import { runPortableMigrations } from './sql/migrator'
import { testEngines } from './sql/test-engines'
import { seedTestWorkspace } from './testing'

async function seedUser(database: DatabaseHandle) {
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ('person', 'Person', 'person@postdot.test', 1, 100, 100)`
        )
        .run()
}

async function createProject(database: DatabaseHandle, name: string) {
    const manual = createManualStore(database)
    const { project } = await manual.createProject({
        workspaceId: await seedTestWorkspace(database),
        name,
        subjectId: 'person',
        displayName: 'person',
    })
    return project
}

async function createConversation(database: DatabaseHandle, id: string) {
    await createAssistantConversationStore(database).create('person', id, 'model-1', 100)
}

for (const engine of testEngines) {
    describe(`browser tabs on ${engine.name}`, () => {
        test('twelve tabs restore from a fresh store instance with the active tab', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                await createConversation(database, 'conversation-1')
                let current = 1_000
                const store = createBrowserTabStore(database, () => current)
                const scope: BrowserTabScope = {
                    kind: 'conversation',
                    userId: 'person',
                    conversationId: 'conversation-1',
                }
                for (let index = 1; index <= browserTabSetLimit; index++) {
                    current += 10
                    await store.openTab(scope, {
                        projectId: project.id,
                        url: `https://example.com/page-${index}`,
                        title: `Page ${index}`,
                    })
                }
                current += 10
                await store.activateTab(scope, 3)

                // A restart means a new store over the same rows: the strip
                // and its active tab come back exactly as left.
                const restored = createBrowserTabStore(database, () => current)
                const set = await restored.readSet(scope)
                expect(set.projectId).toBe(project.id)
                expect(set.activeOrdinal).toBe(3)
                expect(set.tabs.map(tab => tab.url)).toEqual(
                    Array.from(
                        { length: 12 },
                        (_, index) => `https://example.com/page-${index + 1}`
                    )
                )
                expect(set.tabs[2]).toMatchObject({ title: 'Page 3' })
            } finally {
                await close()
            }
        })

        test('opening past the cap evicts the least recently active tab, not the oldest', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                let current = 0
                const store = createBrowserTabStore(database, () => current)
                const scope: BrowserTabScope = { kind: 'project', projectId: project.id }
                for (let index = 1; index <= browserTabSetLimit; index++) {
                    current += 10
                    await store.openTab(scope, {
                        projectId: project.id,
                        url: `https://example.com/${index}`,
                    })
                }
                // Tab 1 becomes recent again, so tab 2 is now least recent.
                current += 10
                await store.activateTab(scope, 1)
                current += 10
                await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://example.com/13',
                })

                const set = await store.readSet(scope)
                expect(set.tabs).toHaveLength(browserTabSetLimit)
                expect(set.tabs.map(tab => tab.ordinal)).not.toContain(2)
                expect(set.tabs.map(tab => tab.ordinal)).toContain(1)
                expect(set.activeOrdinal).toBe(13)
            } finally {
                await close()
            }
        })

        test('an OAuth callback URL is stored without its code, state, or fragment', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                let current = 0
                const store = createBrowserTabStore(database, () => current)
                const scope: BrowserTabScope = { kind: 'project', projectId: project.id }
                const callback =
                    'https://app.example/callback?code=secret-code&state=xyz&token=abc&next=%2Fhome#frag'
                const { tab } = await store.openTab(scope, { projectId: project.id, url: callback })
                expect(tab.url).toBe('https://app.example/callback?next=%2Fhome')
                expect(sanitizeBrowserTabUrl('https://x.example/?SESSION=1&sig=2&ok=3')).toBe(
                    'https://x.example/?ok=3'
                )

                current += 10
                const navigated = await store.recordNavigation(scope, tab.ordinal, {
                    url: 'https://app.example/after?access_token=leak&view=mine#section',
                    projectId: project.id,
                })
                expect(navigated?.url).toBe('https://app.example/after?view=mine')
            } finally {
                await close()
            }
        })

        test('a popup loop evicts popups before tabs a person opened', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                let current = 0
                const store = createBrowserTabStore(database, () => current)
                const scope: BrowserTabScope = { kind: 'project', projectId: project.id }
                for (let index = 1; index <= 4; index++) {
                    current += 10
                    await store.openTab(scope, {
                        projectId: project.id,
                        url: `https://person.example/${index}`,
                    })
                }
                for (let index = 1; index <= browserTabSetLimit - 4; index++) {
                    // Past the popup rate window each time: this test is
                    // about eviction, not the per-minute cap.
                    current += 61_000
                    await store.openTab(scope, {
                        projectId: project.id,
                        url: `https://popup.example/${index}`,
                        source: 'popup',
                    })
                }
                // One more popup than the cap holds: the oldest popup goes,
                // every person tab stays.
                current += 61_000
                const overflow = await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://popup.example/overflow',
                    source: 'popup',
                })
                const set = await store.readSet(scope)
                expect(set.tabs).toHaveLength(browserTabSetLimit)
                expect(set.tabs.filter(tab => tab.source === 'user')).toHaveLength(4)
                expect(set.tabs.map(tab => tab.url)).not.toContain('https://popup.example/1')
                expect(set.tabs.map(tab => tab.ordinal)).toContain(overflow.tab.ordinal)
            } finally {
                await close()
            }
        })

        test('one popup reported twice collapses to one tab, whatever the credential parameters', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                await createConversation(database, 'conversation-1')
                let current = 1_000
                const store = createBrowserTabStore(database, () => current)
                const scope: BrowserTabScope = {
                    kind: 'conversation',
                    userId: 'person',
                    conversationId: 'conversation-1',
                }
                // The command drain reports the popup first, raw address
                // and all; the panel announce reports it again after.
                const first = await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://oauth.example/authorize?code=one-time#frag',
                    source: 'popup',
                })
                current += 10
                const second = await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://oauth.example/authorize?code=one-time&state=xyz',
                    title: 'Sign in',
                    source: 'popup',
                })
                expect(second.tab.ordinal).toBe(first.tab.ordinal)
                const set = await store.readSet(scope)
                expect(set.tabs).toHaveLength(1)
                expect(set.tabs[0]).toMatchObject({
                    url: 'https://oauth.example/authorize',
                    title: 'Sign in',
                    source: 'popup',
                })
                expect(set.activeOrdinal).toBe(first.tab.ordinal)

                // A person opening the same address still gets their own tab.
                const person = await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://oauth.example/authorize',
                })
                expect(person.tab.ordinal).not.toBe(first.tab.ordinal)
                expect((await store.readSet(scope)).tabs).toHaveLength(2)
            } finally {
                await close()
            }
        })

        test('popup opens are capped per rolling minute in the write path', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                let current = 1_000
                const store = createBrowserTabStore(database, () => current)
                const scope: BrowserTabScope = { kind: 'project', projectId: project.id }
                for (let index = 1; index <= 6; index++) {
                    current += 10
                    await store.openTab(scope, {
                        projectId: project.id,
                        url: `https://popup.example/${index}`,
                        source: 'popup',
                    })
                }
                // A repeat of an existing popup is dedupe, not a new open.
                await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://popup.example/1',
                    source: 'popup',
                })
                await expect(
                    store.openTab(scope, {
                        projectId: project.id,
                        url: 'https://popup.example/seventh',
                        source: 'popup',
                    })
                ).rejects.toBeInstanceOf(BrowserTabPopupRateLimitedError)
                // Person-opened tabs are not popups and never count.
                await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://person.example/tab',
                })
                // Past the window the cap resets.
                current += 61_000
                await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://popup.example/seventh',
                    source: 'popup',
                })
                const set = await store.readSet(scope)
                expect(set.tabs.map(tab => tab.url)).toContain('https://popup.example/seventh')
                expect(set.tabs.map(tab => tab.url)).toContain('https://person.example/tab')
            } finally {
                await close()
            }
        })

        test('opening a tab for a deleted conversation fails and leaves no set row', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                await createConversation(database, 'conversation-1')
                const store = createBrowserTabStore(database, () => 100)
                const scope: BrowserTabScope = {
                    kind: 'conversation',
                    userId: 'person',
                    conversationId: 'conversation-1',
                }
                await createAssistantConversationStore(database).remove('person', 'conversation-1')

                await expect(
                    store.openTab(scope, { projectId: project.id, url: 'https://blog.example/' })
                ).rejects.toThrow(BrowserTabConversationGoneError)
                const set = await store.readSet(scope)
                expect(set.projectId).toBeNull()
                expect(set.tabs).toEqual([])
            } finally {
                await close()
            }
        })

        test('a tab set refuses a second browser session', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                const store = createBrowserTabStore(database, () => 100)
                const scope: BrowserTabScope = { kind: 'project', projectId: project.id }
                await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://blog.example/',
                    sessionName: 'my-blog',
                })
                expect((await store.readSet(scope)).sessionName).toBe('my-blog')

                await expect(
                    store.openTab(scope, { projectId: project.id, url: 'https://mail.example/' })
                ).rejects.toThrow(BrowserTabProjectMismatchError)
                expect((await store.readSet(scope)).tabs).toHaveLength(1)
            } finally {
                await close()
            }
        })

        test('two conversations keep different strips bound to one project session', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                await createConversation(database, 'conversation-a')
                await createConversation(database, 'conversation-b')
                let current = 0
                const store = createBrowserTabStore(database, () => current)
                const scopeA: BrowserTabScope = {
                    kind: 'conversation',
                    userId: 'person',
                    conversationId: 'conversation-a',
                }
                const scopeB: BrowserTabScope = {
                    kind: 'conversation',
                    userId: 'person',
                    conversationId: 'conversation-b',
                }

                current += 10
                await store.openTab(scopeA, {
                    projectId: project.id,
                    url: 'https://blog.example/draft',
                })
                current += 10
                await store.openTab(scopeA, {
                    projectId: project.id,
                    url: 'https://mail.example/inbox',
                })
                current += 10
                await store.openTab(scopeB, {
                    projectId: project.id,
                    url: 'https://analytics.example/report',
                })

                const setA = await store.readSet(scopeA)
                const setB = await store.readSet(scopeB)
                expect(setA.tabs.map(tab => tab.url)).toEqual([
                    'https://blog.example/draft',
                    'https://mail.example/inbox',
                ])
                expect(setB.tabs.map(tab => tab.url)).toEqual(['https://analytics.example/report'])
                expect(setA.projectId).toBe(project.id)
                expect(setB.projectId).toBe(project.id)

                // The pane opened outside any conversation has its own set.
                const projectSet = await store.readSet({
                    kind: 'project',
                    projectId: project.id,
                })
                expect(projectSet.tabs).toEqual([])
                expect(projectSet.projectId).toBe(project.id)
            } finally {
                await close()
            }
        })

        test('a conversation tab set refuses a second project', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const projectA = await createProject(database, 'Autumn')
                const projectB = await createProject(database, 'Winter')
                await createConversation(database, 'conversation-1')
                const store = createBrowserTabStore(database, () => 100)
                const scope: BrowserTabScope = {
                    kind: 'conversation',
                    userId: 'person',
                    conversationId: 'conversation-1',
                }
                await store.openTab(scope, {
                    projectId: projectA.id,
                    url: 'https://blog.example/',
                })

                await expect(
                    store.openTab(scope, {
                        projectId: projectB.id,
                        url: 'https://other.example/',
                    })
                ).rejects.toThrow(BrowserTabProjectMismatchError)

                const set = await store.readSet(scope)
                expect(set.projectId).toBe(projectA.id)
                expect(set.tabs.map(tab => tab.url)).toEqual(['https://blog.example/'])
            } finally {
                await close()
            }
        })

        test('closing a conversation deletes its tab strip', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                await createConversation(database, 'conversation-1')
                const store = createBrowserTabStore(database, () => 100)
                const scope: BrowserTabScope = {
                    kind: 'conversation',
                    userId: 'person',
                    conversationId: 'conversation-1',
                }
                await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://blog.example/',
                })
                expect((await store.readSet(scope)).tabs).toHaveLength(1)

                await createAssistantConversationStore(database).remove('person', 'conversation-1')

                const set = await store.readSet(scope)
                expect(set.projectId).toBeNull()
                expect(set.tabs).toEqual([])
                expect(set.activeOrdinal).toBeNull()
            } finally {
                await close()
            }
        })

        test('deleting a project deletes its tab strips', async () => {
            const { database, close } = await engine.open()
            const directory = await mkdtemp(join(tmpdir(), 'postdot-browser-tabs-'))
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Disposable')
                await createConversation(database, 'conversation-1')
                const store = createBrowserTabStore(database, () => 100)
                const scope: BrowserTabScope = {
                    kind: 'conversation',
                    userId: 'person',
                    conversationId: 'conversation-1',
                }
                await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://blog.example/',
                })
                await store.openTab(
                    { kind: 'project', projectId: project.id },
                    { projectId: project.id, url: 'https://mail.example/' }
                )

                const lifecycle = createResourceLifecycleStore(database)
                const impact = (await lifecycle.impact('project', project.id))!
                await lifecycle.mutate({
                    kind: 'project',
                    id: project.id,
                    action: 'delete',
                    actorId: 'person',
                    fingerprint: impact.fingerprint,
                    confirmName: project.name,
                    authorize: async () => true,
                })
                const storage = createLocalMediaStore({
                    rootDirectory: join(directory, 'media'),
                    storeId: 'test-store',
                    maxObjectBytes: 2_000_000,
                })
                await lifecycle.reconcile(storage)
                expect(await lifecycle.state('project', project.id)).toBe('deleted')

                expect((await store.readSet(scope)).tabs).toEqual([])
                expect(
                    (
                        await store.readSet({
                            kind: 'project',
                            projectId: project.id,
                        })
                    ).tabs
                ).toEqual([])
            } finally {
                await close()
                await rm(directory, { recursive: true, force: true })
            }
        })

        test('the recorder coalesces rapid page changes into one latest write', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                const store: BrowserTabStore = createBrowserTabStore(database, () => 100)
                const scope: BrowserTabScope = { kind: 'project', projectId: project.id }
                const { tab } = await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://example.com/start',
                })

                const timers = new Map<unknown, () => void>()
                const recorder = createBrowserTabRecorder(store, {
                    scheduler: {
                        schedule(callback) {
                            const handle = Symbol('timer')
                            timers.set(handle, callback)
                            return handle
                        },
                        cancel(handle) {
                            timers.delete(handle)
                        },
                    },
                })
                const write = (url: string) => ({
                    ordinal: tab.ordinal,
                    projectId: project.id,
                    url,
                })
                recorder.scheduleNavigation(scope, write('https://example.com/one'))
                recorder.scheduleNavigation(scope, write('https://example.com/two'))
                recorder.scheduleNavigation(scope, write('https://example.com/three'))
                expect(recorder.pendingCount()).toBe(1)
                expect((await store.readSet(scope)).tabs[0]?.url).toBe('https://example.com/start')

                await recorder.flush()
                expect((await store.readSet(scope)).tabs[0]?.url).toBe('https://example.com/three')
            } finally {
                await close()
            }
        })

        test('a coalesced navigation lands in the tab that navigated, not the newly active tab', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                let current = 0
                const store = createBrowserTabStore(database, () => current)
                const scope: BrowserTabScope = { kind: 'project', projectId: project.id }
                current += 10
                const first = await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://example.com/first',
                })
                current += 10
                const second = await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://example.com/second',
                })
                current += 10
                await store.activateTab(scope, first.tab.ordinal)

                const recorder = createBrowserTabRecorder(store, {
                    scheduler: {
                        schedule(callback) {
                            return callback
                        },
                        cancel() {},
                    },
                })
                recorder.scheduleNavigation(scope, {
                    ordinal: first.tab.ordinal,
                    projectId: project.id,
                    url: 'https://example.com/first-moved',
                })
                // The person switches tabs inside the debounce window.
                current += 10
                await store.activateTab(scope, second.tab.ordinal)
                await recorder.flush()

                const set = await store.readSet(scope)
                expect(set.tabs.find(tab => tab.ordinal === first.tab.ordinal)?.url).toBe(
                    'https://example.com/first-moved'
                )
                expect(set.tabs.find(tab => tab.ordinal === second.tab.ordinal)?.url).toBe(
                    'https://example.com/second'
                )
                expect(set.activeOrdinal).toBe(second.tab.ordinal)
            } finally {
                await close()
            }
        })

        test('a navigation for another project is refused and reported, never discarded', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await seedUser(database)
                const project = await createProject(database, 'Autumn')
                const other = await createProject(database, 'Winter')
                const store = createBrowserTabStore(database, () => 100)
                const scope: BrowserTabScope = { kind: 'project', projectId: project.id }
                const { tab } = await store.openTab(scope, {
                    projectId: project.id,
                    url: 'https://example.com/start',
                })

                await expect(
                    store.recordNavigation(scope, tab.ordinal, {
                        url: 'https://example.com/moved',
                        projectId: other.id,
                    })
                ).rejects.toThrow(BrowserTabProjectMismatchError)
                expect((await store.readSet(scope)).tabs[0]?.url).toBe('https://example.com/start')

                const errors: unknown[] = []
                const recorder = createBrowserTabRecorder(store, {
                    scheduler: {
                        schedule(callback) {
                            return callback
                        },
                        cancel() {},
                    },
                    onError: error => {
                        errors.push(error)
                    },
                })
                recorder.scheduleNavigation(scope, {
                    ordinal: tab.ordinal,
                    projectId: other.id,
                    url: 'https://example.com/moved',
                })
                await recorder.flush()
                expect(errors).toHaveLength(1)
                expect(errors[0]).toBeInstanceOf(BrowserTabProjectMismatchError)
                expect((await store.readSet(scope)).tabs[0]?.url).toBe('https://example.com/start')
            } finally {
                await close()
            }
        })
    })
}
