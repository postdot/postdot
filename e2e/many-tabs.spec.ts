import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { resetAssistantSettings } from './support/assistant'
import { createAuthenticatedProject } from './support/session'

const setVisible = (page: Page, visible: boolean) =>
    page.evaluate(isVisible => {
        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            value: isVisible ? 'visible' : 'hidden',
        })
        document.dispatchEvent(new Event('visibilitychange'))
    }, visible)

/**
 * Observes real EventSource instances without mocking or replacing their network behavior.
 * Counts how many real SSE connections are currently open (CONNECTING or OPEN) across tabs.
 */
async function installEventSourceCounter(page: Page) {
    await page.addInitScript(() => {
        const RealEventSource = window.EventSource
        const live = new Set<EventSource>()
        const tracked = new Map<EventSource, string>()
        ;(window as unknown as Record<string, unknown>).__openEventSources = () =>
            [...live]
                .filter(source => source.readyState !== RealEventSource.CLOSED)
                .map(source => tracked.get(source) ?? source.url)

        function ObservedEventSource(url: string | URL, init?: EventSourceInit) {
            const instance = new RealEventSource(url, init)
            const label = typeof url === 'string' ? url : url.toString()
            live.add(instance)
            tracked.set(instance, label)
            const originalClose = instance.close.bind(instance)
            instance.close = () => {
                live.delete(instance)
                originalClose()
            }
            return instance
        }
        ObservedEventSource.prototype = RealEventSource.prototype
        Object.assign(ObservedEventSource, {
            CONNECTING: RealEventSource.CONNECTING,
            OPEN: RealEventSource.OPEN,
            CLOSED: RealEventSource.CLOSED,
        })
        window.EventSource = ObservedEventSource as unknown as typeof EventSource
    })
}

async function countOpenStreams(pages: readonly Page[]): Promise<readonly string[]> {
    const lists = await Promise.all(
        pages.map(tab =>
            tab.evaluate(() => {
                const read = (window as unknown as { __openEventSources?: () => readonly string[] })
                    .__openEventSources
                return read ? read() : []
            })
        )
    )
    return lists.flat()
}

test('keeps at least three HTTP connections free across 10 tabs, 6 projects, and 3 bots without losing events or refetching quiet tabs', async ({
    page,
    context,
}) => {
    test.setTimeout(90_000)

    await installEventSourceCounter(page)
    const suffix = randomUUID().slice(0, 8)
    const { projectId: firstProjectId, workspaceId } = await createAuthenticatedProject(page, {
        freshAccount: true,
        freshWorkspaceName: `Many tabs workspace ${suffix}`,
        name: `Project 1 ${suffix}`,
        navigateToOverview: true,
    })
    const origin = new URL(page.url()).origin
    const headers = { origin }

    const projectIds = [firstProjectId]
    for (let index = 2; index <= 6; index += 1) {
        const created = await page.request.post('/api/projects', {
            headers,
            data: { name: `Project ${index} ${suffix}`, workspaceId },
        })
        expect(created.status()).toBe(201)
        const body = (await created.json()) as { project: { id: string } }
        projectIds.push(body.project.id)
    }

    // Configure an assistant connection and create 3 bots.
    const connResponse = await page.request.post('/api/settings/assistant/connections', {
        headers,
        data: {
            provider: 'openai-compatible',
            label: 'Stand-in',
            baseUrl: 'http://127.0.0.1:9/v1',
            enabled: true,
            models: [{ id: 'stand-in' }],
            contextWindow: null,
            defaultModel: 'stand-in',
        },
    })
    expect(connResponse.ok()).toBe(true)
    const { connection } = (await connResponse.json()) as { connection: { id: string } }
    const settingsResponse = await page.request.put('/api/settings/assistant', {
        headers,
        data: {
            enabled: true,
            defaultConnectionId: connection.id,
            defaultModel: 'stand-in',
            limits: { maxRunning: 2, maxTurns: 4, answerTimeoutSeconds: 30, retentionDays: 30 },
        },
    })
    expect(settingsResponse.ok()).toBe(true)

    const botIds: string[] = []
    for (let index = 1; index <= 3; index += 1) {
        const botResponse = await page.request.post('/api/assistant/dots', {
            headers,
            data: {
                name: `Bot ${index}`,
                face: 'moss',
                projects: [projectIds[index - 1]],
                level: 'alone',
            },
        })
        expect(botResponse.ok()).toBe(true)
        const { id } = (await botResponse.json()) as { id: string }
        botIds.push(id)
    }

    const tabs: Page[] = [page]
    const tabUrls = [
        // Tab 0 (existing `page`): Project 1 queue
        `/dashboard/projects/${projectIds[0]}/queue`,
        // Tabs 1-5: Projects 2-6 queues
        ...projectIds.slice(1).map(id => `/dashboard/projects/${id}/queue`),
        // Tabs 6-8: 3 bots
        ...botIds.map(id => `/dashboard/bots/${id}`),
        // Tab 9: extra tab on Project 1 overview
        `/dashboard/projects/${projectIds[0]}/overview`,
    ]
    expect(tabUrls).toHaveLength(10)

    try {
        await page.goto(tabUrls[0]!)
        await setVisible(page, false)

        for (let index = 1; index < tabUrls.length; index += 1) {
            const tab = await context.newPage()
            await installEventSourceCounter(tab)
            tabs.push(tab)
            await tab.goto(tabUrls[index]!)
            // Hide every tab except the last opened one so only one tab is visible.
            if (index < tabUrls.length - 1) await setVisible(tab, false)
        }

        // Wait for BroadcastChannel leader election to settle across all 10 tabs.
        await expect
            .poll(async () => (await countOpenStreams(tabs)).length, { timeout: 10_000 })
            .toBeLessThanOrEqual(3)

        // Prove at least 3 HTTP/1.1 connections are free right now by running 3 concurrent
        // requests from the visible tab while all 10 tabs remain open.
        const statusesOnProjectTab = await tabs[9]!.evaluate(async () => {
            const responses = await Promise.all([
                fetch('/api/projects'),
                fetch('/api/projects'),
                fetch('/api/projects'),
            ])
            return responses.map(response => response.status)
        })
        expect(statusesOnProjectTab).toEqual([200, 200, 200])

        // Switch visibility to a bot tab (Tab 6) and verify <= 3 live SSE streams and 3 free connections.
        await setVisible(tabs[9]!, false)
        await setVisible(tabs[6]!, true)
        await expect
            .poll(async () => (await countOpenStreams(tabs)).length, { timeout: 10_000 })
            .toBeLessThanOrEqual(3)
        const statusesOnBotTab = await tabs[6]!.evaluate(async () => {
            const responses = await Promise.all([
                fetch('/api/projects'),
                fetch('/api/projects'),
                fetch('/api/projects'),
            ])
            return responses.map(response => response.status)
        })
        expect(statusesOnBotTab).toEqual([200, 200, 200])

        // Proof 2: No event is lost when a hidden project tab comes back.
        // Tab 1 (Project 2 queue) is currently hidden; create a channel + post in Project 2 via API.
        const channelResponse = await page.request.post(`/api/projects/${projectIds[1]}/channels`, {
            headers,
            data: { name: `Queue Channel ${suffix}`, platform: 'manual' },
        })
        expect(channelResponse.status()).toBe(201)
        const { channel } = (await channelResponse.json()) as { channel: { id: string } }
        const hiddenPostBody = `Hidden tab catchup ${suffix}`
        const createdPost = await page.request.post(`/api/projects/${projectIds[1]}/posts`, {
            headers,
            data: {
                title: hiddenPostBody,
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
                sourceContent: {
                    body: { format: 'plain_text', text: hiddenPostBody },
                    media: [],
                },
            },
        })
        expect(createdPost.status()).toBe(201)

        await setVisible(tabs[6]!, false)
        await setVisible(tabs[1]!, true)
        await expect(tabs[1]!.getByRole('link', { name: hiddenPostBody })).toBeVisible({
            timeout: 10_000,
        })

        // Proof 3: Nothing is read again needlessly when switching to a quiet project tab.
        // Tab 2 (Project 3 queue) had no changes while hidden.
        const quietReads: string[] = []
        const onQuietRequest = (request: { method: () => string; url: () => string }) => {
            if (
                request.method() === 'GET' &&
                request.url().includes(`/api/projects/${projectIds[2]}/publications`)
            ) {
                quietReads.push(request.url())
            }
        }
        tabs[2]!.on('request', onQuietRequest)
        try {
            await setVisible(tabs[1]!, false)
            await setVisible(tabs[2]!, true)
            // Wait until Tab 2's resumed project stream is open, then assert 0 needless reads.
            await expect
                .poll(
                    async () =>
                        (await countOpenStreams([tabs[2]!])).some(url =>
                            url.includes(`/api/projects/${projectIds[2]}/events`)
                        ),
                    { timeout: 10_000 }
                )
                .toBe(true)
            await expect
                .poll(async () => (await countOpenStreams(tabs)).length, { timeout: 10_000 })
                .toBeLessThanOrEqual(3)
            // Wait past any debounced resync window so a delayed refetch would be caught.
            await tabs[2]!.waitForTimeout(400)
            expect(quietReads).toEqual([])
        } finally {
            tabs[2]!.off('request', onQuietRequest)
        }
    } finally {
        for (const tab of tabs.slice(1)) {
            if (!tab.isClosed()) await tab.close()
        }
        for (const id of botIds) {
            await page.request.delete(`/api/assistant/dots/${id}`, { headers }).catch(() => {})
        }
        await resetAssistantSettings(page)
    }
})
