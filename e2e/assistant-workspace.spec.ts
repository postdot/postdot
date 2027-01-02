import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

import { expect, test, type Locator, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { file as mediaFile } from './media-upload-fixture'
import AxeBuilder from './support/accessibility'
import { renderCatalogMessage } from './support/catalog'
import { authenticateAsAdmin, joinProject, signUpFreshAccount } from './support/session'

const screenshots = process.env.POSTDOT_ASSISTANT_SCREENSHOTS

async function prepare(page: Page, enabled: boolean | null = true, rich = false) {
    // Assistant conversations, model choices, and memories are user-scoped, so each test
    // uses its own account through the API.
    await signUpFreshAccount(page, {
        name: 'Avery Morgan',
        email: `assistant-${randomUUID()}@postdot.local`,
        password: 'assistant-workspace-password',
    })
    const created = await page.request.post('/api/projects', {
        data: { name: 'Field Notes Editorial', timeZone: 'UTC' },
    })
    expect(created.status()).toBe(201)
    const { project } = await created.json()
    const channelNames = ['Community newsletter', 'Daily.dev personal', 'Editorial updates']
    if (rich) channelNames.push('Field reports')
    const channelIds = await Promise.all(
        channelNames.map(async name => {
            const channel = await page.request.post(`/api/projects/${project.id}/channels`, {
                data: { name },
            })
            expect(channel.status()).toBe(201)
            return ((await channel.json()) as { channel: { id: string } }).channel.id
        })
    )
    const scheduled = new Date()
    scheduled.setDate(scheduled.getDate() + 1)
    const post = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title: 'December field notes and community events',
            sourceContent: {
                body: { format: 'plain_text', text: 'A look at the month ahead.' },
                media: [],
            },
            publications: channelIds.map(channelId => ({
                channelId,
                deliveryMode: 'manual',
                scheduledAt: scheduled.getTime(),
            })),
        },
    })
    expect(post.status()).toBe(201)
    const base = `/dashboard/projects/${project.id}`
    const createdPost = await post.json()
    const { id: postId } = createdPost.post
    const publicationId: string = createdPost.publications[0].id
    const scheduledDay = new Date(`${scheduled.toISOString().slice(0, 10)}T00:00:00Z`)
    scheduledDay.setUTCDate(scheduledDay.getUTCDate() - ((scheduledDay.getUTCDay() + 6) % 7))
    const calendarDate = scheduledDay.toISOString().slice(0, 10)
    const from = scheduledDay.getTime()
    const to = from + 7 * 86_400_000
    const scope = { projectId: project.id, timeZone: 'UTC' }
    const richEntries = [
        { id: '3', block: { ...scope, kind: 'post-preview', postId, publicationId } },
        {
            id: '4',
            block: {
                ...scope,
                kind: 'publication-list',
                publicationIds: [publicationId],
                channelId: channelIds[0],
                state: 'scheduled',
                more: true,
            },
        },
        {
            id: '5',
            block: {
                ...scope,
                kind: 'calendar-extract',
                publicationIds: createdPost.publications.map((item: { id: string }) => item.id),
                date: calendarDate,
                view: 'week',
                from,
                to,
                more: false,
            },
        },
        {
            id: '6',
            block: {
                ...scope,
                kind: 'performance-chart',
                publicationId,
                provider: 'bluesky',
                metric: 'likeCount',
                observationIds: ['snapshot-1', 'snapshot-2'],
                from: from - 86_400_000,
                to,
            },
        },
        {
            id: '7',
            block: {
                kind: 'choices',
                question: 'Which channel should we use?',
                options: ['Community newsletter', 'Editorial updates'],
            },
        },
    ].map(entry => ({ ...entry, role: 'tool', text: '' }))
    let choice: string | undefined
    if (rich) {
        await page.route(`**/api/projects/${project.id}/analytics/provider/bluesky?*`, route =>
            route.fulfill({
                json: {
                    observations: [16, 26].map((value, index) => ({
                        id: `snapshot-${index + 1}`,
                        projectId: project.id,
                        provider: 'bluesky',
                        postdotEntityId: publicationId,
                        postdotEntityType: 'publication',
                        subjectType: 'content',
                        providerSubjectId: 'saved-post',
                        providerContentRevisionId: null,
                        metricName: 'likeCount',
                        unit: 'count',
                        aggregation: 'cumulative_snapshot',
                        fetchedAt: from + index * 3_600_000,
                        observedAt: null,
                        reportingPeriodStart: null,
                        reportingPeriodEnd: null,
                        freshness: 'fresh',
                        availability: 'measured',
                        value,
                    })),
                    limit: 100,
                    hasMore: false,
                    nextCursor: null,
                },
            })
        )
        await page.route('**/api/assistant/conversations', route =>
            route.fulfill({
                json: {
                    conversations: [
                        {
                            id: 'fixture',
                            title: 'Editorial planning',
                            model: 'fixture',
                            pinned: 0,
                            pendingApproval: 1,
                            createdAt: from,
                            updatedAt: from,
                        },
                    ],
                },
            })
        )
        await page.route('**/api/assistant/messages?conversationId=fixture', async route => {
            const body = route.request().postDataJSON()
            expect(body).toMatchObject({ choiceEntryId: '7', text: 'Editorial updates' })
            choice = body.text
            await route.fulfill({ json: { submissionId: '8' } })
        })
    }
    const frame = {
        entries: [
            {
                id: '1',
                role: 'user',
                text: 'Where can I check the time zone for Field Notes Editorial?',
            },
            {
                id: '2',
                role: 'assistant',
                text: `The project currently uses **UTC** for all scheduled posts. You can change this in [Project settings](${base}/settings).\n\n- Choose the time zone your editorial team uses.\n- Save the change before scheduling the next post.\n\n<script>document.body.remove()</script>${rich ? '\n\n[Read the newsletter](https://news.example.test/issue/1) [Unsafe](javascript:alert%281%29)' : ''}`,
            },
        ],
        approvals: [
            {
                callId: 'pending-schedule',
                name: 'schedule_publications',
                arguments: {
                    ...(rich ? { project: project.id } : {}),
                    publications: rich
                        ? createdPost.publications.map((item: { id: string }) => item.id)
                        : ['newsletter', 'announcement', 'editorial'],
                    time: scheduled.toISOString().slice(0, 16).replace('T', ' '),
                },
                // The server pins what the card shows before it parks the call (ADR-105).
                // Without one (the plain fixture) the card can only be declined.
                ...(rich
                    ? {
                          snapshot: {
                              project: {
                                  id: project.id,
                                  name: 'Field Notes Editorial',
                                  timeZone: 'UTC',
                              },
                              targets: createdPost.publications.map(
                                  ({ id }: { id: string }, index: number) => ({
                                      id,
                                      postId,
                                      title: 'December field notes and community events',
                                      channelId: channelIds[index],
                                      channelName: channelNames[index],
                                      state: 'scheduled',
                                      scheduledAt: scheduled.getTime(),
                                      draftRevision: null,
                                      updatedAt: 1,
                                  })
                              ),
                              scheduledAt: Math.floor(scheduled.getTime() / 60_000) * 60_000,
                          },
                      }
                    : {}),
            },
        ],
    }
    if (enabled !== null) {
        await page.route('**/api/assistant', route =>
            route.fulfill({
                json: {
                    enabled,
                    ...(enabled ? {} : { reason: 'not_configured' }),
                    hasConversation: enabled,
                    ...(rich ? { models: [{ id: 'fixture' }], model: 'fixture' } : {}),
                },
            })
        )
        await page.route(
            rich ? '**/api/assistant/stream?conversationId=fixture' : '**/api/assistant/stream',
            route =>
                route.fulfill({
                    contentType: 'text/event-stream',
                    body: `event: frame\ndata: ${JSON.stringify(
                        rich
                            ? {
                                  ...frame,
                                  entries: [
                                      ...frame.entries,
                                      ...richEntries,
                                      ...(choice
                                          ? [
                                                {
                                                    id: '8',
                                                    role: 'user',
                                                    text: choice,
                                                    choiceEntryId: '7',
                                                },
                                            ]
                                          : []),
                                  ],
                              }
                            : frame
                    )}\n\n`,
                })
        )
    }
    await page.goto(`${base}/overview`)
    await expect(page.getByRole('heading', { name: en.nav_overview, exact: true })).toBeVisible()
    return base
}

async function capture(page: Page, surface: string, locator?: Locator) {
    if (!screenshots) return
    for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme })
        await expect(page.locator('html')).toHaveClass(new RegExp(theme))
        await page.evaluate(async () => document.fonts.ready.then(() => undefined))
        await (locator ?? page).screenshot({
            path: join(screenshots, `${page.viewportSize()!.width}-${theme}-${surface}.png`),
            animations: 'disabled',
        })
    }
    await page.emulateMedia({ colorScheme: 'light' })
}

async function captureUnconfigured(page: Page, administrator: boolean) {
    if (!screenshots) return
    await capture(page, 'assistant-unconfigured-en')
    await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'fr'))
    await page.reload()
    await page.getByRole('button', { name: fr.assistant_title, exact: true }).click()
    await expect(
        page.getByText(
            administrator ? fr.assistant_unconfigured_admin : fr.assistant_unconfigured_member
        )
    ).toBeVisible()
    await capture(page, 'assistant-unconfigured-fr')
    await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await page.reload()
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
}

// The installation is shared by the whole suite: a model left enabled here shows the assistant on
// every later page and changes what their accessibility checks see.
let restoreSettings: (() => Promise<unknown>) | undefined
test.afterEach(async () => {
    await restoreSettings?.()
    restoreSettings = undefined
})

const modalLocator = '[role="alertdialog"], [role="dialog"]:not([data-slot="toast"])'

async function resetAssistantSettings(page: Page) {
    const response = await page.request.get('/api/settings/assistant')
    if (!response.ok()) return
    const current = (await response.json()) as {
        connections: { id: string }[]
        limits: {
            maxRunning: number
            maxTurns: number
            answerTimeoutSeconds: number
            retentionDays: number
        }
    }
    const disabled = await page.request.put('/api/settings/assistant', {
        data: { enabled: false, limits: current.limits },
    })
    expect(disabled.ok()).toBe(true)
    for (const connection of current.connections) {
        const deleted = await page.request.delete(
            `/api/settings/assistant/connections/${encodeURIComponent(connection.id)}`
        )
        expect(deleted.ok()).toBe(true)
    }
}

async function configureAssistantConnection(
    page: Page,
    options: {
        readonly baseUrl: string
        readonly models: readonly { readonly id: string; readonly note?: string }[]
        readonly defaultModel?: string
        readonly limits?: {
            readonly maxRunning: number
            readonly maxTurns: number
            readonly answerTimeoutSeconds: number
            readonly retentionDays: number
        }
        readonly memory?: Record<string, unknown>
    }
): Promise<string> {
    await resetAssistantSettings(page)
    const defaultModel = options.defaultModel ?? options.models[0]!.id
    const created = await page.request.post('/api/settings/assistant/connections', {
        data: {
            provider: 'openai-compatible',
            label: 'Test server',
            baseUrl: options.baseUrl,
            enabled: true,
            models: options.models,
            contextWindow: null,
            defaultModel,
        },
    })
    expect(created.ok(), await created.text()).toBe(true)
    const { connection } = (await created.json()) as { connection: { id: string } }
    const saved = await page.request.put('/api/settings/assistant', {
        data: {
            enabled: true,
            defaultConnectionId: connection.id,
            defaultModel,
            limits: options.limits ?? {
                maxRunning: 4,
                maxTurns: 12,
                answerTimeoutSeconds: 120,
                retentionDays: 90,
            },
            ...(options.memory === undefined ? {} : { memory: options.memory }),
        },
    })
    expect(saved.ok(), await saved.text()).toBe(true)
    return connection.id
}

test('opens the unconfigured assistant and enables it without reloading', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const workspaceStreamRequests: string[] = []
    page.on('request', request => {
        if (request.url().includes('/api/assistant/stream?scope=workspace'))
            workspaceStreamRequests.push(request.url())
    })
    const base = await prepare(page, null)
    const mode = page.getByRole('button', { name: en.assistant_title, exact: true })
    await expect(mode).toBeVisible()
    await page.getByRole('button', { name: en.nav_hide_menu, exact: true }).click()
    await expect(mode).toBeVisible()
    await mode.click()
    await expect(page.getByText(en.assistant_unconfigured_admin)).toBeVisible()
    await page.reload()
    await expect(page.getByText(en.assistant_unconfigured_admin)).toBeVisible()
    await expect(page.getByRole('textbox', { name: en.assistant_placeholder })).toBeHidden()
    expect(workspaceStreamRequests).toEqual([])
    await captureUnconfigured(page, true)
    const documentRequests: string[] = []
    page.on('request', request => {
        if (request.isNavigationRequest()) documentRequests.push(request.url())
    })
    await page.getByRole('link', { name: en.assistant_open_settings }).click()
    await expect(page).toHaveURL(/\/dashboard\/settings\/assistant\?/)
    const section = page.locator('section[aria-labelledby="assistant-settings-title"]')
    const enabledSwitch = section.getByRole('switch', {
        name: en.assistant_settings_enabled,
        exact: true,
    })
    await expect(enabledSwitch).toBeDisabled()
    await expect(enabledSwitch).toHaveAttribute(
        'aria-describedby',
        'assistant-enabled-connection-note'
    )
    await expect(section.getByText(en.assistant_settings_connection_note)).toBeVisible()
    await section.getByRole('button', { name: en.assistant_connection_add, exact: true }).click()
    const dialog = page.locator(modalLocator)
    await expect(dialog).toBeVisible()
    await dialog
        .getByLabel(en.assistant_settings_base_url, { exact: true })
        .fill('http://127.0.0.1:1/v1')
    await dialog.getByLabel(en.assistant_settings_model, { exact: true }).fill('editorial')
    restoreSettings = () => resetAssistantSettings(page)
    await dialog.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(enabledSwitch).toBeEnabled()
    await expect(section.getByText(en.assistant_settings_connection_note)).toBeHidden()
    await enabledSwitch.click()
    const saveBar = page.locator('[data-unsaved-changes-bar]')
    await expect(saveBar).toHaveCount(1)
    await saveBar.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(section.getByRole('status')).toHaveText(en.assistant_settings_saved_on)
    await page.locator('[data-settings-return]').click()
    await expect(page).toHaveURL(`${base}/overview`)
    await mode.click()
    await expect(page.getByRole('textbox', { name: en.assistant_placeholder })).toBeEditable()
    expect(documentRequests).toEqual([])
})

test('opens the unconfigured assistant for a member on a phone', async ({ page, browser }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const base = await prepare(page, null)
    const access = await (await page.request.get('/api/access')).json()
    const administrator = await browser.newContext()
    try {
        const adminPage = await administrator.newPage()
        await authenticateAsAdmin(adminPage)
        const demote = await adminPage.request.patch(
            `/api/access/members/${access.membership.userId}`,
            {
                data: { role: 'member' },
            }
        )
        expect(demote.ok()).toBe(true)
    } finally {
        await administrator.close()
    }
    await page.goto(`${base}/overview`)
    expect((await (await page.request.get('/api/access')).json()).isAdmin).toBe(false)
    const mode = page.getByRole('button', { name: en.assistant_title, exact: true })
    await expect(mode).toBeVisible()
    await mode.click()
    await expect(page.getByText(en.assistant_unconfigured_member)).toBeVisible()
    await expect(page.getByRole('link', { name: en.assistant_open_settings })).toBeHidden()
    await expect(page.getByRole('textbox', { name: en.assistant_placeholder })).toBeHidden()
    await captureUnconfigured(page, false)

    // Non-administrators can pick models when enabled, without seeing management controls.
    await page.route('**/api/assistant', route =>
        route.fulfill({
            json: {
                enabled: true,
                hasConversation: false,
                defaultConnectionId: 'openrouter-1',
                model: 'qwen/qwen-3:free',
                connections: [
                    {
                        id: 'openrouter-1',
                        provider: 'openrouter',
                        label: 'OpenRouter',
                        models: [
                            { id: 'qwen/qwen-3:free', name: 'Qwen: Qwen 3 (free)' },
                            { id: 'meta-llama/llama-3', name: 'Meta: Llama 3' },
                        ],
                    },
                ],
            },
        })
    )
    await page.route('**/api/assistant/conversations', route =>
        route.fulfill({ json: { conversations: [] } })
    )
    await page.route(
        url =>
            url.pathname === '/api/assistant/stream' &&
            url.searchParams.get('scope') === 'workspace',
        route =>
            route.fulfill({
                contentType: 'text/event-stream',
                body: ': assistant\n\nevent: keepalive\ndata: {}\n\n',
            })
    )
    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    const picker = page.getByRole('button', { name: new RegExp(en.assistant_pick_model) })
    await expect(picker).toContainText('Qwen 3')
    await picker.click()
    await expect(page.getByRole('option', { name: /Llama 3/ })).toBeVisible()
    await expect(page.getByRole('button', { name: en.assistant_manage_models })).toHaveCount(0)
    await expect(page.getByRole('button', { name: en.assistant_add_connection })).toHaveCount(0)
})

test('distinguishes Assistant outages from missing models and links administrators to Diagnostics', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page, null)
    let state:
        | 'unreachable'
        | 'handover'
        | 'leader_unreachable'
        | 'runtime_unavailable'
        | 'no-model' = 'unreachable'
    await page.route('**/api/assistant', route =>
        state === 'unreachable'
            ? route.fulfill({ status: 503 })
            : state === 'no-model'
              ? route.fulfill({ json: { enabled: true, models: [] } })
              : route.fulfill({ status: 503, json: { enabled: false, reason: state } })
    )
    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await expect(page.getByText(en.assistant_temporarily_unreachable)).toBeVisible()
    await expect(page.getByRole('link', { name: en.assistant_open_settings })).toBeHidden()
    const retry = page.getByRole('button', { name: en.common_retry, exact: true })
    const diagnostics = page.getByRole('link', { name: en.diagnostics_title, exact: true })
    for (const [reason, message] of [
        ['handover', en.assistant_handover],
        ['leader_unreachable', en.assistant_leader_unreachable],
        ['runtime_unavailable', en.assistant_runtime_unavailable],
    ] as const) {
        state = reason
        await retry.click()
        await expect(page.getByText(message)).toBeVisible()
        await expect(diagnostics).toHaveAttribute('href', /\/dashboard\/settings\/diagnostics\?/)
        await expect(page.getByRole('link', { name: en.assistant_open_settings })).toBeHidden()
        if (screenshots && reason === 'handover') {
            await capture(page, 'assistant-handover')
            await page.setViewportSize({ width: 390, height: 844 })
            await capture(page, 'assistant-handover')
            await page.setViewportSize({ width: 1440, height: 900 })
        }
    }
    state = 'no-model'
    await retry.click()
    await expect(page.getByText(en.assistant_no_model_admin)).toBeVisible()
    await expect(page.getByRole('link', { name: en.assistant_open_settings })).toBeVisible()
    await expect(diagnostics).toBeHidden()
    await expect(page.getByRole('textbox', { name: en.assistant_placeholder })).toBeHidden()
})

test('recovers from a handover outage through the workspace stream', async ({ page }) => {
    const base = await prepare(page, null)
    let releaseHandover = false
    let workspaceAttempts = 0
    await page.route('**/api/assistant', route =>
        releaseHandover
            ? route.fulfill({
                  json: {
                      enabled: true,
                      hasConversation: false,
                      defaultConnectionId: 'local',
                      model: 'editorial',
                      connections: [
                          {
                              id: 'local',
                              provider: 'openai-compatible',
                              label: 'Local',
                              models: [{ id: 'editorial' }],
                          },
                      ],
                  },
              })
            : route.fulfill({ status: 503, json: { enabled: false, reason: 'handover' } })
    )
    await page.route('**/api/assistant/conversations', route =>
        route.fulfill({ json: { conversations: [] } })
    )
    await page.route(
        url =>
            url.pathname === '/api/assistant/stream' &&
            url.searchParams.get('scope') === 'workspace',
        route => {
            workspaceAttempts++
            if (!releaseHandover) {
                return route.fulfill({
                    status: 503,
                    json: {
                        error: {
                            code: 'assistant_unavailable',
                            message:
                                'The Assistant is waiting for a server to take over conversations.',
                        },
                    },
                })
            }
            return route.fulfill({
                contentType: 'text/event-stream',
                body: ': assistant\n\nevent: keepalive\ndata: {}\n\n',
            })
        }
    )
    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await expect(page.getByText(en.assistant_handover)).toBeVisible()
    await expect.poll(() => workspaceAttempts).toBeGreaterThanOrEqual(1)
    const beforeRelease = workspaceAttempts
    releaseHandover = true
    await expect(page.getByRole('textbox', { name: en.assistant_placeholder })).toBeEditable({
        timeout: 10_000,
    })
    await expect(page.getByText(en.assistant_handover)).toBeHidden()
    expect(workspaceAttempts).toBeGreaterThan(beforeRelease)
})

test('reopens an Assistant stream after a handover response', async ({ page }) => {
    const base = await prepare(page, null)
    await page.route('**/api/assistant', route =>
        route.fulfill({ json: { enabled: true, hasConversation: true } })
    )
    await page.route(
        url =>
            url.pathname === '/api/assistant/stream' &&
            url.searchParams.get('scope') === 'workspace',
        route =>
            route.fulfill({
                contentType: 'text/event-stream',
                body: ': assistant\n\nevent: keepalive\ndata: {}\n\n',
            })
    )
    let attempts = 0
    await page.route(
        url =>
            url.pathname === '/api/assistant/stream' &&
            url.searchParams.get('scope') !== 'workspace',
        route => {
            attempts++
            if (attempts === 1) return route.fulfill({ status: 503 })
            return route.fulfill({
                contentType: 'text/event-stream',
                body: `event: frame\ndata: ${JSON.stringify({
                    entries: [
                        {
                            id: '1',
                            role: 'assistant',
                            text: '',
                            toolCalls: [{ id: 'c1', name: 'list_publications', arguments: {} }],
                        },
                        { id: '2', role: 'tool', text: '[]', toolCallId: 'c1' },
                        {
                            id: '3',
                            role: 'assistant',
                            text: '',
                            toolCalls: [{ id: 'c2', name: 'list_publications', arguments: {} }],
                        },
                        { id: '4', role: 'tool', text: '[]', toolCallId: 'c2' },
                        {
                            id: '5',
                            role: 'assistant',
                            text: '',
                            toolCalls: [{ id: 'c3', name: 'list_publications', arguments: {} }],
                        },
                        { id: '6', role: 'tool', text: '[]', toolCallId: 'c3' },
                        { id: '7', role: 'assistant', text: 'The conversation resumed.' },
                    ],
                    usage: {
                        input: 900,
                        output: 20,
                        total: 920,
                        contextTokens: 920,
                        contextWindow: 4096,
                        compactedAt: 1796100000000,
                    },
                })}\n\n`,
            })
        }
    )
    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await expect(page.getByText('The conversation resumed.')).toBeVisible()
    const lookupRows = page
        .getByRole('log')
        .getByRole('listitem')
        .filter({ hasText: en.assistant_action_list_publications })
    await expect(lookupRows).toHaveCount(1)
    await expect(lookupRows.first()).toContainText('3×')
    const composer = page.locator('[data-assistant-composer]')
    const usage = composer.getByRole('button', { name: en.assistant_usage_title })
    await expect(usage).toBeVisible()
    await expect(
        page.locator('section header').getByRole('button', { name: en.assistant_usage_title })
    ).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await usage.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByText('22%', { exact: true })).toBeVisible()
    await expect(page.getByText('920 of 4,096 tokens')).toBeVisible()
    await expect(page.getByText(/Context summarized on/)).toBeVisible()
    await capture(page, 'assistant-usage')
    await page.keyboard.press('Escape')
    await expect(usage).toBeFocused()
    expect(attempts).toBeGreaterThan(1)
})

test('manages history and models and inserts references from the keyboard', async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page, null)
    const settingsPath = '/api/settings/assistant'
    const initial = await page.request.get(settingsPath)
    expect(initial.ok()).toBe(true)
    const models = [
        { id: 'editorial', note: 'Long posts' },
        { id: 'quick', note: 'Fast' },
    ]
    const connectionId = await configureAssistantConnection(page, {
        baseUrl: 'http://127.0.0.1:1/v1',
        models,
        defaultModel: 'editorial',
    })
    restoreSettings = () => resetAssistantSettings(page)
    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()

    const create = page
        .getByRole('button', { name: en.assistant_new_conversation, exact: true })
        .first()
    const actions = (title: string) =>
        page.getByRole('button', {
            name: renderCatalogMessage(en.assistant_history_actions, 'en', { title: title }),
        })
    const search = page.getByRole('searchbox', { name: en.assistant_search_conversations })
    async function rename(previous: string, next: string) {
        await actions(previous).first().click()
        await page.getByRole('menuitem', { name: en.assistant_rename }).click()
        const dialog = page.locator(modalLocator)
        await expect(dialog).toBeVisible()
        await dialog.getByRole('textbox', { name: en.assistant_conversation_title }).fill(next)
        await dialog.getByRole('button', { name: en.common_save }).click()
        await expect(dialog).toBeHidden()
    }
    // A press stores nothing before the first message, so the row is made by the server.
    await create.click()
    await expect(actions(en.assistant_untitled_conversation)).toHaveCount(0)
    expect((await page.request.post('/api/assistant/conversations')).ok()).toBe(true)
    const history = await page.request.get('/api/assistant/conversations')
    const { conversations } = (await history.json()) as { conversations: { id: string }[] }
    const conversationPath = ['/api/assistant/conversations', conversations[0]!.id].join('/')
    const externalRename = await page.request.patch(conversationPath, {
        data: { title: 'Editorial plan' },
    })
    expect(externalRename.ok()).toBe(true)
    await expect(actions('Editorial plan')).toBeVisible()
    await rename('Editorial plan', 'December editorial planning')
    const picker = page.getByRole('button', { name: new RegExp(en.assistant_pick_model) })
    await picker.click()
    await expect(page.getByRole('option', { name: /quick/ })).toContainText('Fast')
    await capture(page, 'model-picker')
    await page.getByRole('button', { name: en.assistant_manage_models }).click()
    await page.getByRole('button', { name: /Test server/ }).click()
    const modelDialog = page.getByRole('dialog', { name: en.assistant_connection_edit })
    await expect(modelDialog).toBeVisible()
    // Cancelling the connection dialog closes it without reopening the model picker.
    await modelDialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
    await expect(modelDialog).toBeHidden()
    await expect(page.getByRole('combobox', { name: en.assistant_search_models })).toBeHidden()
    await picker.click()
    await page.getByRole('button', { name: en.assistant_manage_models }).click()
    await page.getByRole('button', { name: /Test server/ }).click()
    await expect(modelDialog).toBeVisible()
    await modelDialog.getByRole('button', { name: en.assistant_add_model }).click()
    await modelDialog
        .getByLabel(en.assistant_settings_model, { exact: true })
        .last()
        .fill('compact')
    await modelDialog.getByRole('button', { name: en.common_save, exact: true }).click()
    await page.getByRole('option', { name: /compact/ }).click()
    await expect(picker).toContainText('compact')
    // It stays open after a choice.
    await page.getByRole('option', { name: /quick/ }).click()
    await expect(picker).toContainText('quick')
    await page.keyboard.press('Escape')
    // A new conversation starts with the installation default.
    await create.click()
    await expect(picker).toContainText('editorial')
    expect((await page.request.post('/api/assistant/conversations')).ok()).toBe(true)
    await rename(en.assistant_untitled_conversation, 'Channel review')
    await actions('December editorial planning').click()
    await page.getByRole('menuitem', { name: en.assistant_pin }).click()
    await expect(page.getByText(en.assistant_history_pinned, { exact: true })).toBeVisible()
    await capture(page, 'sidebar-history')
    await page.getByRole('button', { name: en.assistant_search_conversations }).click()
    await search.fill('December')
    await expect(page.getByRole('button', { name: 'Channel review', exact: true })).toBeHidden()
    await expect(
        page.getByRole('button', { name: 'December editorial planning', exact: true })
    ).toBeVisible()
    await search.clear()

    async function mention() {
        const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
        await draft.click()
        await draft.fill('@December')
        const combo = page.getByRole('combobox', { name: en.assistant_placeholder })
        const list = page.getByRole('listbox', { name: en.assistant_references })
        await expect(list.getByRole('option').first()).toBeVisible()
        await capture(page, 'mention-list')
        await combo.press('ArrowDown')
        await combo.press('Enter')
        const chip = draft.locator('[data-assistant-mention-chip="true"]')
        await expect(chip).toHaveCount(1)
        await expect(chip).toContainText('December field notes and community events')
        // Remove the trailing space, then first Backspace selects the chip and second deletes it.
        await draft.press('Backspace')
        await draft.press('Backspace')
        await expect(chip).toHaveAttribute('data-selected', 'true')
        await draft.press('Backspace')
        await expect(chip).toHaveCount(0)
        // Undo restores the deleted mention chip as one atomic step.
        await draft.press('ControlOrMeta+z')
        await expect(chip).toHaveCount(1)
        // Arrow keys step across the chip as a single unit.
        await draft.press('ArrowLeft')
        await draft.press('ArrowLeft')
        await draft.press('X')
        await expect(draft).toContainText('XDecember field notes and community events')
        await draft.fill('@December')
        await combo.press('Escape')
        await expect(list).toBeHidden()
        await draft.fill('')
    }
    await mention()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: en.nav_show_menu }).click()
    await capture(page, 'sidebar-history')
    // The drawer holds one list at a time, and the switch changes it in place.
    const drawer = page.locator('[data-slot="sidebar"][data-mobile="true"]')
    const planned = drawer.getByRole('button', { name: 'December editorial planning', exact: true })
    const destination = drawer.locator('[data-sidebar="menu-button"][href$="/channels"]')
    await expect(planned).toBeVisible()
    await expect(destination).toBeHidden()
    await drawer.getByRole('button', { name: en.release_studio, exact: true }).click()
    await expect(destination).toBeVisible()
    await expect(planned).toBeHidden()
    await capture(page, 'sidebar-destinations')
    await drawer.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await expect(destination).toBeHidden()
    await planned.click()
    await picker.click()
    await capture(page, 'model-picker')
    // A quick Escape can land before the open menu takes focus: a choice in it comes first.
    await page.getByRole('option', { name: /quick/ }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('option', { name: /editorial/ })).toBeHidden()
    await mention()

    expect(
        (
            await page.request.put(
                `/api/settings/assistant/connections/${encodeURIComponent(connectionId)}`,
                {
                    data: {
                        provider: 'openai-compatible',
                        label: 'Test server',
                        baseUrl: 'http://127.0.0.1:1/v1',
                        enabled: true,
                        models: models.slice(0, 1),
                        contextWindow: null,
                    },
                }
            )
        ).ok()
    ).toBe(true)
    await page.reload()
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await expect(page.getByText(/quick is no longer available\./)).toBeVisible()
    await page.getByRole('button', { name: 'Continue with editorial' }).click()
    await expect(picker).toContainText('editorial')
    await page.getByRole('button', { name: en.nav_show_menu }).click()
    await actions('Channel review').click()
    await page.getByRole('menuitem', { name: en.common_delete }).click()
    const dialog = page.locator(modalLocator).filter({ hasText: en.assistant_delete_conversation })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: en.common_delete }).click()
    await expect(actions('Channel review')).toBeHidden()

    await page.goto('/dashboard/settings/assistant?projectId=none')
    const assistantSection = page.locator('section[aria-labelledby="assistant-settings-title"]')
    await expect(
        assistantSection.getByRole('button', { name: en.common_save, exact: true })
    ).toHaveCount(0)
    await assistantSection.getByRole('button', { name: en.common_edit, exact: true }).click()
    const editDialog = page.locator(modalLocator)
    await expect(editDialog).toBeVisible()
    const modelSection = editDialog.getByRole('group', { name: en.assistant_enabled_models })
    await expect(modelSection.getByLabel(en.assistant_settings_model, { exact: true })).toHaveValue(
        'editorial'
    )
    await modelSection.getByRole('button', { name: en.assistant_add_model }).click()
    await modelSection.getByLabel(en.assistant_settings_model, { exact: true }).last().fill('quick')
    await modelSection.getByRole('textbox', { name: en.assistant_model_note }).last().fill('Fast')
    await expect(
        editDialog.getByRole('button', { name: en.assistant_settings_test, exact: true })
    ).toBeVisible()
    await editDialog.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(editDialog).toBeHidden()
    await expect
        .poll(async () => (await (await page.request.get(settingsPath)).json()).models)
        .toEqual(models)
})

test('configures two provider connections, switches models and reasoning across reload, and confirms removing one in use', async ({
    page,
}) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page, null)
    restoreSettings = () => resetAssistantSettings(page)

    await page.goto('/dashboard/settings/assistant?projectId=none')
    const section = page.locator('section[aria-labelledby="assistant-settings-title"]')

    // Add first connection: Local Ollama (OpenAI-compatible)
    await section.getByRole('button', { name: en.assistant_connection_add, exact: true }).click()
    let dialog = page.locator(modalLocator)
    await expect(dialog).toBeVisible()
    await dialog.getByLabel(en.assistant_connection_label, { exact: true }).fill('Local Ollama')
    await dialog
        .getByLabel(en.assistant_settings_base_url, { exact: true })
        .fill('http://127.0.0.1:1/v1')
    await dialog.getByLabel(en.assistant_settings_model, { exact: true }).fill('qwen3:8b')
    await dialog.getByLabel(en.assistant_model_note, { exact: true }).fill('Local fast')
    await dialog.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(dialog).toBeHidden()

    // Add second connection: OpenAI (with reasoning-capable model gpt-5.4 and non-reasoning gpt-4.1)
    await section.getByRole('button', { name: en.assistant_connection_add, exact: true }).click()
    dialog = page.locator(modalLocator)
    await expect(dialog).toBeVisible()
    await dialog.getByRole('combobox', { name: en.assistant_settings_provider }).click()
    await page.getByRole('option', { name: 'OpenAI', exact: true }).click()
    await dialog.getByLabel(en.assistant_connection_label, { exact: true }).fill('Team OpenAI')
    await dialog
        .getByLabel(en.assistant_settings_api_key, { exact: true })
        .fill('sk-mock-openai-key')
    await dialog.getByLabel(en.assistant_settings_model, { exact: true }).fill('gpt-5.4')
    await dialog.getByLabel(en.assistant_model_note, { exact: true }).fill('Deep reasoning')
    await dialog.getByRole('button', { name: en.assistant_add_model, exact: true }).click()
    await dialog.getByLabel(en.assistant_settings_model, { exact: true }).last().fill('gpt-4.1')
    await dialog.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(dialog).toBeHidden()

    await expect(section.getByText('Local Ollama', { exact: true })).toBeVisible()
    await expect(section.getByText('Team OpenAI', { exact: true })).toBeVisible()

    await section.getByRole('switch', { name: en.assistant_settings_enabled, exact: true }).click()

    // Save enabling the assistant via the shared unsaved changes bar.
    const saveBar = page.locator('[data-unsaved-changes-bar]')
    await expect(saveBar).toHaveCount(1)
    await saveBar.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(section.getByRole('status')).toHaveText(en.assistant_settings_saved_on)
    await expect(saveBar).toHaveCount(0)

    // Capture settings page with two connections (desktop + phone, light + dark, en + fr).
    if (screenshots) {
        await capture(page, 'multi-provider-settings-en')
        await page.setViewportSize({ width: 390, height: 844 })
        await capture(page, 'multi-provider-settings-en')
        await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'fr'))
        await page.reload()
        await expect(page.getByText(fr.assistant_connections_title, { exact: true })).toBeVisible()
        await capture(page, 'multi-provider-settings-fr')
        await page.setViewportSize({ width: 1440, height: 900 })
        await capture(page, 'multi-provider-settings-fr')
        await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
        await page.reload()
        await expect(page.getByText(en.assistant_connections_title, { exact: true })).toBeVisible()
    }

    // Open Assistant mode and verify multi-provider picker, search, keyboard nav and reasoning level.
    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()

    const picker = page.getByRole('button', { name: new RegExp(en.assistant_pick_model) })
    await expect(picker).toContainText('qwen3:8b')
    await picker.click()

    const searchInput = page.getByRole('combobox', { name: en.assistant_search_models })
    await expect(searchInput).toBeFocused()
    await expect(page.getByRole('tab', { name: /Local Ollama/ })).toBeVisible()
    await expect(page.getByRole('tab', { name: /Team OpenAI/ })).toBeVisible()

    // Filter by provider rail to Team OpenAI and pick gpt-5.4 using keyboard navigation.
    await page.getByRole('tab', { name: /Team OpenAI/ }).click()
    await expect(page.getByRole('option', { name: /gpt-5\.4/i })).toBeVisible()
    await expect(page.getByRole('option', { name: /qwen3:8b/ })).toBeHidden()
    await searchInput.fill('gpt-5.4')
    await searchInput.press('Enter')
    await expect(picker).toContainText(/gpt-5\.4/i)

    // The picker stays open: the reasoning of the model is chosen right after it.
    const reasoning = page.getByRole('combobox', { name: en.assistant_reasoning_level })
    await reasoning.click()
    await page.getByRole('option', { name: en.assistant_reasoning_high, exact: true }).click()
    await expect(reasoning).toContainText(en.assistant_reasoning_high)
    await expect(picker).toContainText(en.assistant_reasoning_high)

    if (screenshots) {
        await capture(page, 'multi-provider-picker-en')
        await page.keyboard.press('Escape')
        await page.setViewportSize({ width: 390, height: 844 })
        await picker.click()
        await expect(
            page.getByRole('combobox', { name: en.assistant_reasoning_level })
        ).toBeVisible()
        await capture(page, 'multi-provider-picker-en')
        await page.keyboard.press('Escape')
        await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'fr'))
        await page.reload()
        await page.getByRole('button', { name: fr.assistant_title, exact: true }).click()
        const frPicker = page.getByRole('button', { name: new RegExp(fr.assistant_pick_model) })
        await frPicker.click()
        await expect(
            page.getByRole('combobox', { name: fr.assistant_reasoning_level })
        ).toBeVisible()
        await capture(page, 'multi-provider-picker-fr')
        await page.keyboard.press('Escape')
        await page.setViewportSize({ width: 1440, height: 900 })
        await frPicker.click()
        await expect(
            page.getByRole('combobox', { name: fr.assistant_reasoning_level })
        ).toBeVisible()
        await capture(page, 'multi-provider-picker-fr')
        await page.keyboard.press('Escape')
        await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
        await page.reload()
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    } else {
        await page.keyboard.press('Escape')
    }

    // Choice persists across full reload.
    await page.reload()
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await expect(picker).toContainText(/gpt-5\.4/i)
    await expect(picker).toContainText(en.assistant_reasoning_high)

    // Switch back to Local Ollama's qwen3:8b in a second conversation, then back to first.
    await page
        .getByRole('button', { name: en.assistant_new_conversation, exact: true })
        .first()
        .click()
    await expect(picker).toContainText('qwen3:8b')

    // Go back to Assistant settings and remove Team OpenAI while a conversation uses it.
    await page.goto('/dashboard/settings/assistant?projectId=none')
    const settingsSection = page.locator('section[aria-labelledby="assistant-settings-title"]')
    await expect(settingsSection.getByText('Team OpenAI', { exact: true })).toBeVisible()
    const removeButtons = settingsSection.getByRole('button', {
        name: en.assistant_connection_remove,
        exact: true,
    })
    await removeButtons.last().click()
    const confirmDialog = page.locator(modalLocator)
    await expect(confirmDialog).toBeVisible()
    await expect(confirmDialog).toContainText(/1 conversation/)
    await confirmDialog
        .getByRole('button', { name: en.assistant_connection_remove, exact: true })
        .click()
    await expect(confirmDialog).toBeHidden()
    await expect(settingsSection.getByText('Team OpenAI', { exact: true })).toBeHidden()

    // Return to the conversation that used gpt-5.4 and verify it reports unavailability and lets user pick another.
    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await page
        .getByRole('button', { name: en.assistant_untitled_conversation, exact: true })
        .last()
        .click()
    await expect(page.getByText(/gpt-5\.4 is no longer available\./)).toBeVisible()
    await page.getByRole('button', { name: 'Continue with qwen3:8b' }).click()
    await expect(picker).toContainText('qwen3:8b')
})

test('keeps both modes, edits the live split page and collapses to the keyboard-accessible launcher', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page)
    const assistant = page.getByRole('button', { name: en.assistant_title, exact: true })
    const studio = page.getByRole('button', { name: en.release_studio, exact: true })
    const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
    const openBeside = page.getByRole('button', { name: en.assistant_open_beside, exact: true })
    const column = page.locator('[data-dashboard-scroll]')
    // C3: the Overview calendar fills the window, so the page overflows only where the
    // six-week floor keeps the grid taller than the viewport. Take the Studio scroll position
    // on such a window, far enough from its maximum that a summary strip re-rendering above the
    // calendar cannot clamp the restored position, then go back to the audited size.
    await page.setViewportSize({ width: 1440, height: 600 })
    await page.evaluate(() => window.scrollTo(0, 100))
    const studioScroll = await page.evaluate(() => window.scrollY)
    expect(studioScroll).toBeGreaterThan(0)
    await assistant.click()
    await expect(column).toBeHidden()
    const projectAvatar = page.locator('[data-dashboard-header] [data-resource-kind="project"]')
    await expect(projectAvatar).toBeVisible()
    // GH #146: a channel without a platform or image shows a neutral mark, never initials.
    expect(await column.locator('[data-channel-fallback="neutral"]').count()).toBeGreaterThan(0)
    // The answer's first paragraph; sent messages render their own paragraphs too.
    const answerParagraphs = page
        .getByRole('log')
        .locator(':not([data-assistant-user-message]) > p')
    await expect(answerParagraphs.first()).toContainText('You can change this in Project settings.')
    await expect(
        page.getByRole('log').locator('p').getByRole('button', { name: en.assistant_open_beside })
    ).toHaveCount(0)
    await expect(
        page
            .getByRole('log')
            .locator('[data-assistant-actions]')
            .getByRole('button', { name: en.assistant_open_beside, exact: true })
    ).toBeVisible()
    await capture(page, 'assistant')
    await draft.fill('Could we move the newsletter to Friday?')
    await draft.press('Shift+Enter')
    await draft.press('A')
    await expect(draft.locator('p')).toHaveText(['Could we move the newsletter to Friday?', 'A'])
    await studio.click()
    await expect(page).toHaveURL(`${base}/overview`)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(studioScroll)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(draft).toBeHidden()
    const launcher = page.getByRole('button', { name: /Open the assistant.*Approvals waiting: 1/ })
    await capture(page, 'studio-launcher')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await launcher.focus()
    await launcher.press('Enter')
    await expect(launcher).toBeHidden()
    await expect(
        page.getByRole('status').filter({ hasText: 'Approvals waiting: 1' })
    ).toBeAttached()
    await capture(page, 'docked')
    await expect(draft.locator('p')).toHaveText(['Could we move the newsletter to Friday?', 'A'])
    await page.getByRole('button', { name: en.assistant_collapse, exact: true }).click()
    await expect(launcher).toBeFocused()
    await launcher.press('Enter')
    await assistant.click()
    await studio.click()
    await expect(studio).toBeFocused()
    await page.getByRole('button', { name: en.assistant_collapse, exact: true }).click()
    await assistant.click()
    await openBeside.click()
    await expect(page).toHaveURL(`${base}/settings`)
    await expect(
        page.getByRole('heading', { name: en.project_timezone_title, exact: true })
    ).toBeVisible()
    const separator = page.getByRole('separator', { name: en.assistant_resize_page })
    const initial = Number(await separator.getAttribute('aria-valuenow'))
    await separator.focus()
    await separator.press('ArrowLeft')
    await expect(separator).toHaveAttribute('aria-valuenow', String(initial + 24))
    await separator.press('Home')
    await expect(separator).toHaveAttribute(
        'aria-valuenow',
        (await separator.getAttribute('aria-valuemin'))!
    )
    await separator.press('End')
    await expect(separator).toHaveAttribute(
        'aria-valuenow',
        (await separator.getAttribute('aria-valuemax'))!
    )
    await separator.press('Home')
    for (let index = 0; index < 11; index++) await separator.press('ArrowLeft')
    await capture(page, 'split')
    await page.getByRole('combobox', { name: en.project_timezone_label, exact: true }).click()
    await page
        .getByRole('combobox', { name: en.project_timezone_search, exact: true })
        .fill('Europe/Paris')
    await page.getByRole('option', { name: 'Europe/Paris', exact: true }).click()
    const bar = page.locator('[data-unsaved-changes-bar]')
    await expect(bar).toBeVisible()
    await page.getByRole('button', { name: en.assistant_swap_sides, exact: true }).click()
    await bar.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(page.locator('[data-slot="toast"]')).toContainText(en.project_timezone_saved)
    await studio.click()
    await expect(page).toHaveURL(`${base}/overview`)
    await assistant.click()
    await expect(page).toHaveURL(`${base}/settings`)
    await expect(draft.locator('p')).toHaveText(['Could we move the newsletter to Friday?', 'A'])
    await page.getByRole('button', { name: en.assistant_close_page, exact: true }).click()
    await expect(separator).toBeHidden()
    await expect(page).toHaveURL(`${base}/overview`)
})

test('leaves the last buttons of a new post clear of the launcher', async ({ page }) => {
    const base = await prepare(page)
    const launcher = page.locator('[data-assistant-launcher]')
    const more = page.getByRole('button', { name: en.composer_more_actions_label, exact: true })
    for (const width of [1440, 1024, 820]) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto(`${base}/publications/new`)
        await expect(launcher).toBeVisible()
        await expect(more).toBeVisible()
        const [button, floating] = [await more.boundingBox(), await launcher.boundingBox()]
        expect(button!.x + button!.width).toBeLessThanOrEqual(floating!.x)
    }
})

test('gives Studio bottom actions priority over the launcher and keeps toasts above it', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page)
    const launcher = page.locator('[data-assistant-launcher]')
    await page.goto(`${base}/settings`)
    await expect(launcher).toBeVisible()
    await launcher.click()
    await page.getByRole('combobox', { name: en.project_timezone_label, exact: true }).click()
    await page
        .getByRole('combobox', { name: en.project_timezone_search, exact: true })
        .fill('Europe/Paris')
    await page.getByRole('option', { name: 'Europe/Paris', exact: true }).click()
    const bar = page.locator('[data-unsaved-changes-visible]')
    await expect(bar).toBeVisible()
    await page.getByRole('button', { name: en.assistant_collapse, exact: true }).click()
    await expect(launcher).toBeHidden()
    const column = page.locator('[data-dashboard-scroll]')
    await expect(column).toBeFocused()

    await bar.getByRole('button', { name: en.common_save, exact: true }).click()
    const toast = page.locator('[data-slot="toast"]')
    await expect(toast).toContainText(en.project_timezone_saved)
    await expect(launcher).toBeVisible()
    await page.keyboard.press('F6')
    await toast.getByRole('button', { name: 'Dismiss message', exact: true }).click()
    await expect(toast).toHaveCount(0)

    await page.goto(`${base}/queue`)
    await expect(launcher).toBeVisible()
    // UX-774: a row's checkbox starts a selection; Select all lives in the selection bar.
    await page
        .locator('[data-publication-selection-card]')
        .first()
        .getByRole('checkbox')
        .press('Space')
    await expect(page.locator('[data-queue-selection-bar]')).toBeVisible()
    await expect(launcher).toBeHidden()

    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    await page.goto(`${base}/calendar?date=${tomorrow.toISOString().slice(0, 10)}`)
    await expect(launcher).toBeVisible()
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.locator('[data-calendar-view] [data-channel-marks]').first().click()
    await expect(page.locator('[data-calendar-selection-bar]')).toBeVisible()
    await expect(launcher).toBeHidden()

    await page.goto(`${base}/media`)
    await expect(launcher).toBeVisible()
    await page.locator('input[type=file]:not([data-design-file])').setInputFiles(mediaFile)
    await page.getByRole('checkbox', { name: `Select ${mediaFile.name}`, exact: true }).check()
    await expect(page.locator('[data-media-selection-bar]')).toBeVisible()
    await expect(launcher).toBeHidden()
})

// The queue renders its rows before the async motion features arrive, then
// remounts them once when the features land (no exit machinery before that,
// #569). A keyboard user who is already tabbing through the rows must keep
// focus across that remount: hold the features chunk, focus a row's
// checkbox, then let the chunk land and press Space from the keyboard.
test('keeps queue checkbox focus when the motion features land after navigation', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page)
    let releaseFeatures!: () => void
    const gate = new Promise<void>(resolve => {
        releaseFeatures = resolve
    })
    let heldFeaturesChunks = 0
    await page.route(
        url => /\/features(?:-[^/]+\.js|\.ts)$/.test(url.pathname),
        async route => {
            heldFeaturesChunks++
            await gate
            await route.continue()
        }
    )
    await page.goto(`${base}/queue`)
    const checkbox = page.locator('[data-publication-selection-card]').first().getByRole('checkbox')
    await expect(checkbox).toBeVisible()
    await checkbox.focus()
    await expect(checkbox).toBeFocused()
    expect(heldFeaturesChunks).toBeGreaterThan(0)
    // The remount replaces the focused node; wait for that replacement, then
    // focus must be back on the new checkbox for the keyboard to work.
    await checkbox.evaluate(element => {
        ;(window as unknown as { __focusedQueueNode?: unknown }).__focusedQueueNode = element
    })
    releaseFeatures()
    await expect
        .poll(
            () =>
                page.evaluate(
                    () =>
                        (window as unknown as { __focusedQueueNode?: HTMLElement })
                            .__focusedQueueNode?.isConnected ?? null
                ),
            { timeout: 10_000 }
        )
        .toBe(false)
    await expect(checkbox).toBeFocused()
    await page.keyboard.press('Space')
    await expect(page.locator('[data-queue-selection-bar]')).toBeVisible()
})

test('opens the page on a phone and returns to the conversation with its draft', async ({
    page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const base = await prepare(page)
    const mode = page.getByRole('button', { name: en.assistant_title, exact: true })
    await expect(mode).toBeVisible()
    await expect(page.getByRole('button', { name: /^Open the assistant/ })).toHaveCount(0)
    await capture(page, 'studio-mode-switch')
    await mode.click()
    const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
    await draft.fill('A follow-up')
    await expect(mode).toHaveAccessibleDescription('Approvals waiting: 1')
    await expect(mode.getByText('1', { exact: true })).toBeVisible()
    await capture(page, 'assistant')
    await page.getByRole('button', { name: en.assistant_open_page, exact: true }).click()
    await expect(page).toHaveURL(`${base}/settings`)
    await expect(
        page.getByRole('heading', { name: en.project_timezone_title, exact: true })
    ).toBeVisible()
    await expect(page.getByRole('separator', { name: en.assistant_resize_page })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Open the assistant/ })).toHaveCount(0)
    await capture(page, 'studio-page')
    await page.getByRole('button', { name: en.assistant_back_to_conversation, exact: true }).click()
    await expect(draft).toHaveText('A follow-up')
    const studio = page.getByRole('button', { name: en.release_studio, exact: true })
    await studio.focus()
    await studio.press('Enter')
    await expect(page.getByRole('button', { name: /^Open the assistant/ })).toHaveCount(0)
    await expect(studio).toBeFocused()
})

for (const width of [390]) {
    test(`renders rich blocks and opens the matching Studio pages at ${width}px`, async ({
        page,
    }) => {
        test.setTimeout(90_000)
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
        const base = await prepare(page, true, true)
        const assistant = page.getByRole('button', { name: en.assistant_title, exact: true })
        await assistant.click()
        const preview = page.locator('[data-assistant-block="post-preview"]')
        const list = page.locator('[data-assistant-block="publication-list"]')
        const calendar = page.locator('[data-assistant-block="calendar-extract"]')
        const chart = page.locator('[data-assistant-block="performance-chart"]')
        const choices = page.getByRole('group', { name: 'Which channel should we use?' })
        await expect(preview).toContainText('A look at the month ahead.')
        await expect(list.getByRole('link')).toHaveCount(1)
        await expect(list).toContainText('Community newsletter')
        await expect(calendar.getByRole('button', { name: /December field notes/ })).toBeVisible()
        await expect(chart.getByRole('img')).toHaveAccessibleDescription(/16.*26/)
        await expect(choices.getByRole('button')).toHaveCount(2)
        const approval = page.getByRole('region', { name: en.assistant_approval_title })
        await expect(approval).toContainText('Field Notes Editorial')
        await expect(approval).toContainText('December field notes and community events')
        await expect(approval).toContainText('Community newsletter')
        await expect(approval).toContainText('Daily.dev personal')
        await expect(approval).toContainText('Editorial updates')
        const allTargets = approval.getByText(
            renderCatalogMessage(en.assistant_approval_all, 'en', { count: 4 })
        )
        await expect(allTargets).toBeVisible()
        await expect(approval.getByText('Field reports')).toBeHidden()
        await allTargets.click()
        await expect(approval.getByText('Field reports')).toBeVisible()
        await allTargets.click()
        await expect(approval).toContainText(/New time: /)
        // A viewer outside the project zone sees it named; a UTC viewer does not.
        const viewerTimeZone = await page.evaluate(
            () => Intl.DateTimeFormat().resolvedOptions().timeZone
        )
        if (viewerTimeZone !== 'UTC') await expect(approval).toContainText(', UTC time')
        await expect(approval.getByRole('button', { name: en.assistant_approve })).toBeEnabled()
        const externalLink = page.getByRole('link', {
            name: /Read the newsletter.*news\.example\.test/,
        })
        await expect(externalLink).toHaveAttribute('target', '_blank')
        await expect(externalLink).toHaveAttribute('rel', 'noopener noreferrer')
        await expect(page.getByText('Unsafe', { exact: true })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Unsafe' })).toHaveCount(0)

        const open = width === 390 ? en.assistant_open_page : en.assistant_open_beside
        const close = width === 390 ? en.assistant_back_to_conversation : en.assistant_close_page
        for (const [block, label, path] of [
            [preview, open, /\/posts\/[^?]+\?publicationId=/],
            [
                list,
                en.assistant_show_all_queue,
                /\/queue\?view=channels&filter=scheduled&channelId=/,
            ],
            [calendar, open, /\/calendar\?date=.*&view=week&states=scheduled/],
            [
                chart,
                open,
                /\/performance\?publicationId=.*&provider=bluesky&metric=likeCount&from=.*&to=/,
            ],
        ] as const) {
            await block.getByRole('button', { name: label, exact: true }).click()
            await expect(page).toHaveURL(path)
            expect(new URL(page.url()).pathname.startsWith(base)).toBe(true)
            if (block === chart) {
                await expect(
                    page.locator('[data-engagement-history] [data-history-point]')
                ).toHaveCount(2)
            }
            await page.getByRole('button', { name: close, exact: true }).click()
        }
        const option = choices.getByRole('button', { name: 'Editorial updates' })
        await option.focus()
        await option.press('Enter')
        await expect(option).toHaveAttribute('aria-pressed', 'true')
        await expect(option).toBeDisabled()
        await page.reload()
        if (!(await choices.isVisible())) await assistant.click()
        await expect(option).toHaveAttribute('aria-pressed', 'true')
        await expect(option).toBeDisabled()
        await expect(
            page
                .getByRole('region', { name: en.assistant_approval_title })
                .getByRole('button', { name: open, exact: true })
        ).toBeVisible()
        await page.route('**/api/projects/*/publications/*/editor', route =>
            route.fulfill({
                status: 404,
                json: { error: { code: 'not_found', message: 'Not found' } },
            })
        )
        await page.reload()
        if (!(await choices.isVisible())) await assistant.click()
        await expect(preview).toHaveText(en.assistant_display_unavailable)
    })
}

async function uploadImage(page: Page, projectId: string, filename: string) {
    const bytes = await readFile(
        new URL('../apps/web/src/assets/sample-social-portrait.jpg', import.meta.url)
    )
    const response = await page.request.post(`/api/projects/${projectId}/media/uploads`, {
        data: {
            originalFilename: filename,
            contentType: 'image/jpeg',
            expectedSize: bytes.length,
            defaultAccessibilityText: 'The venue before the doors open',
        },
    })
    expect(response.status()).toBe(201)
    const { upload } = await response.json()
    expect(
        (
            await page.request.put(`/api/projects/${projectId}/media/uploads/${upload.intentId}`, {
                data: bytes,
            })
        ).status()
    ).toBe(200)
    const finalized = await page.request.post(
        `/api/projects/${projectId}/media/uploads/${upload.intentId}/finalize`
    )
    expect(finalized.status()).toBe(200)
    return (await finalized.json()).media.asset.id as string
}

/** A transcription model on the loopback interface that answers like OpenAI's endpoint. */
async function fakeTranscriptionServer() {
    const received: { path: string; type: string; bytes: number }[] = []
    let fail = false
    const server = createServer((request, response) => {
        let bytes = 0
        request.on('data', (chunk: Buffer) => (bytes += chunk.length))
        request.on('end', () => {
            received.push({
                path: request.url ?? '',
                type: request.headers['content-type'] ?? '',
                bytes,
            })
            response.setHeader('content-type', 'application/json')
            if (fail) {
                response.statusCode = 500
                response.end(JSON.stringify({ error: { message: 'Model unavailable' } }))
            } else response.end(JSON.stringify({ text: 'Move the newsletter to Friday.' }))
        })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    return {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        received,
        failNext(value: boolean) {
            fail = value
        },
        close: () => new Promise<void>(resolve => server.close(() => resolve())),
    }
}

/** Replaces the microphone: a recorder that returns a short WebM blob when stopped. */
async function fakeMicrophone(page: Page) {
    await page.addInitScript(() => {
        class FakeRecorder extends EventTarget {
            state: 'inactive' | 'recording' = 'inactive'
            readonly mimeType = 'audio/webm'
            static isTypeSupported(type: string) {
                return type.startsWith('audio/webm')
            }
            start() {
                this.state = 'recording'
            }
            stop() {
                this.state = 'inactive'
                const data = new Blob([new Uint8Array(4096)], { type: 'audio/webm' })
                this.dispatchEvent(Object.assign(new Event('dataavailable'), { data }))
                this.dispatchEvent(new Event('stop'))
            }
        }
        Object.defineProperty(window, 'MediaRecorder', { value: FakeRecorder })
        Object.defineProperty(navigator, 'mediaDevices', {
            value: { getUserMedia: async () => new MediaStream() },
        })
    })
}

for (const width of [1440, 390]) {
    test(`attaches library media and dictates into the composer at ${width}px`, async ({
        page,
    }) => {
        test.setTimeout(90_000)
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
        await fakeMicrophone(page)
        const base = await prepare(page, null)
        const projectId = base.split('/').at(-1)!
        const assetId = await uploadImage(page, projectId, 'venue-doors.jpg')
        const secondAssetId = await uploadImage(page, projectId, 'stage-lights.jpg')
        const transcriber = await fakeTranscriptionServer()
        const dictationPath = '/api/settings/assistant/transcription'
        const dictation = {
            enabled: true,
            provider: 'openai-compatible',
            baseUrl: transcriber.url,
            model: 'fake-whisper',
            maxSeconds: 30,
        }
        await configureAssistantConnection(page, {
            baseUrl: 'http://127.0.0.1:1/v1',
            models: [{ id: 'editorial' }],
        })
        restoreSettings = async () => {
            await page.request.put(dictationPath, { data: { ...dictation, enabled: false } })
            await resetAssistantSettings(page)
            await transcriber.close()
        }
        await page.goto(`${base}/overview`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
        await expect(draft).toBeVisible()
        const dictate = page.getByRole('button', { name: en.assistant_dictate, exact: true })
        // Dictation button is always visible; clicking before setup opens the setup dialog.
        await expect(dictate).toBeVisible()
        await dictate.click()
        const setupDialog = page.getByRole('dialog', { name: en.assistant_dictation_setup_title })
        await expect(setupDialog).toBeVisible()
        await expect(
            setupDialog.getByRole('link', { name: en.assistant_open_settings })
        ).toBeVisible()
        expect(
            (await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations
        ).toEqual([])
        await setupDialog
            .getByLabel(en.assistant_settings_base_url, { exact: true })
            .fill(transcriber.url)
        await setupDialog
            .getByLabel(en.assistant_settings_model, { exact: true })
            .fill('fake-whisper')
        await setupDialog
            .getByLabel(en.transcription_settings_max_seconds, { exact: true })
            .fill('30')
        await setupDialog
            .getByRole('button', { name: en.assistant_dictation_setup_save, exact: true })
            .click()
        await expect(setupDialog).toBeHidden()

        // Interleave text, first inline image, middle text, second inline image, and mention chip.
        await draft.click()
        await draft.pressSequentially('Compare ')
        await page.getByRole('button', { name: en.assistant_attach, exact: true }).click()
        await page.getByRole('menuitem', { name: en.assistant_attach_library, exact: true }).click()
        const library = page.getByRole('dialog', { name: en.media_title })
        await library
            .getByRole('button', {
                name: renderCatalogMessage(en.media_bulk_select_asset, 'en', {
                    filename: 'venue-doors.jpg',
                }),
            })
            .click()
        await library.getByRole('button', { name: en.common_done, exact: true }).click()
        await expect(library).toBeHidden()
        const mediaChips = draft.locator('[data-assistant-media-chip="true"]')
        await expect(mediaChips).toHaveCount(1)
        await expect(mediaChips.first()).toContainText('venue-doors.jpg')
        await expect(mediaChips.first().locator('img')).toBeVisible()

        await draft.pressSequentially('with ')
        await page.getByRole('button', { name: en.assistant_attach, exact: true }).click()
        await page.getByRole('menuitem', { name: en.assistant_attach_library, exact: true }).click()
        await library
            .getByRole('button', {
                name: renderCatalogMessage(en.media_bulk_select_asset, 'en', {
                    filename: 'stage-lights.jpg',
                }),
            })
            .click()
        await library.getByRole('button', { name: en.common_done, exact: true }).click()
        await expect(library).toBeHidden()
        await expect(mediaChips).toHaveCount(2)
        await expect(mediaChips.nth(1)).toContainText('stage-lights.jpg')

        await capture(page, 'composer-attachments', page.locator('[data-assistant-composer]'))
        expect(
            (await new AxeBuilder({ page }).include('[data-assistant-composer]').analyze())
                .violations
        ).toEqual([])

        await dictate.focus()
        await dictate.press('Enter')
        const stop = page.getByRole('button', { name: en.assistant_dictation_stop, exact: true })
        await expect(stop).toBeFocused()
        await expect(
            page.getByRole('status', { name: en.assistant_dictation_recording, exact: true })
        ).toBeVisible()
        await capture(page, 'composer-recording', page.locator('[data-assistant-composer]'))
        expect(
            (await new AxeBuilder({ page }).include('[data-assistant-composer]').analyze())
                .violations
        ).toEqual([])
        await stop.press('Enter')
        await expect(draft).toContainText('Move the newsletter to Friday.')
        expect(transcriber.received).toHaveLength(1)
        expect(transcriber.received[0]).toMatchObject({ path: '/v1/audio/transcriptions' })
        expect(transcriber.received[0]!.type).toContain('multipart/form-data')

        // A failed model and a cancelled recording leave the draft as it was.
        transcriber.failNext(true)
        await dictate.click()
        await stop.click()
        await expect(page.getByRole('alert')).toHaveText(en.assistant_dictation_failed)
        transcriber.failNext(false)
        await dictate.click()
        await page.getByRole('button', { name: en.common_cancel, exact: true }).click()
        await expect(dictate).toBeVisible()
        expect(transcriber.received).toHaveLength(2)
        await expect(mediaChips).toHaveCount(2)

        let sent: { text: string } | undefined
        await page.route('**/api/assistant/messages?*', async route => {
            sent = route.request().postDataJSON()
            await route.fulfill({ json: { submissionId: '1' } })
        })
        await page.getByRole('button', { name: en.assistant_send, exact: true }).click()
        await expect(mediaChips).toHaveCount(0)
        await expect(draft).toHaveText('')
        expect(sent?.text).toBe(
            `Compare @[venue-doors.jpg](media:${projectId}:${assetId}) with @[stage-lights.jpg](media:${projectId}:${secondAssetId}) Move the newsletter to Friday.`
        )

        if (width === 1440) {
            await page.goto('/dashboard/settings/assistant?projectId=none')
            const section = page.locator('section[aria-labelledby="transcription-settings-title"]')
            await expect(
                section.getByRole('textbox', { name: en.assistant_settings_model, exact: true })
            ).toHaveValue('fake-whisper')
            await expect(
                section.getByRole('button', { name: en.common_save, exact: true })
            ).toHaveCount(0)
            await expect(
                section
                    .locator('[data-settings-card="true"]')
                    .getByRole('button', { name: en.assistant_settings_test, exact: true })
            ).toBeVisible()
            await section.locator('[data-slot="disclosure-trigger"]').click()
            await expect(section).toContainText(en.transcription_settings_privacy)
            const maxSecondsInput = section.getByLabel(en.transcription_settings_max_seconds, {
                exact: true,
            })
            await maxSecondsInput.fill('45')
            const actions = page.locator('[data-unsaved-changes-bar]')
            await expect(actions).toHaveCount(1)
            const refreshed = page.waitForResponse(async response => {
                if (!response.url().endsWith('/api/assistant') || !response.ok()) return false
                // A superseded status fetch may have headers but no readable body.
                const status = await response.json().catch(() => undefined)
                return status?.transcription?.maxSeconds === 45
            })
            await Promise.all([
                refreshed,
                actions.getByRole('button', { name: en.common_save, exact: true }).click(),
            ])
            await expect(section.getByRole('status')).toHaveText(en.transcription_settings_saved_on)
            await expect(actions).toHaveCount(0)
            await expect
                .poll(async () => (await (await page.request.get(dictationPath)).json()).maxSeconds)
                .toBe(45)
            await section.evaluate(element => {
                element.scrollIntoView({ block: 'start' })
                window.scrollBy(0, -96)
            })
            await capture(page, 'dictation-settings', section)
        }
    })
}

test('renders mention and inline image chips in history, supports pasted images, and explains dictation to members', async ({
    page,
    browser,
}) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page, null)
    const projectId = base.split('/').at(-1)!
    const firstAssetId = await uploadImage(page, projectId, 'first-frame.jpg')
    const secondAssetId = await uploadImage(page, projectId, 'second-frame.jpg')
    await configureAssistantConnection(page, {
        baseUrl: 'http://127.0.0.1:1/v1',
        models: [{ id: 'editorial' }],
    })

    // Demote this user to member to verify non-admin dictation setup permissions too.
    const access = await (await page.request.get('/api/access')).json()
    const administrator = await browser.newContext()
    const adminPage = await administrator.newPage()
    restoreSettings = async () => {
        try {
            await resetAssistantSettings(adminPage)
        } finally {
            await administrator.close()
        }
    }
    await authenticateAsAdmin(adminPage)
    const demote = await adminPage.request.patch(
        `/api/access/members/${access.membership.userId}`,
        { data: { role: 'member' } }
    )
    expect(demote.ok()).toBe(true)

    // Mock stream replay with interleaved mention + two inline images in a user message.
    const historyMessage =
        `Review @[December field notes and community events](post:${projectId}:post-1) with ` +
        `@[first-frame.jpg](media:${projectId}:${firstAssetId}) before ` +
        `@[second-frame.jpg](media:${projectId}:${secondAssetId}).`
    await page.route('**/api/assistant/conversations', route =>
        route.fulfill({
            json: {
                conversations: [
                    {
                        id: 'rich-history',
                        title: 'Rich history',
                        model: 'editorial',
                        pinned: 0,
                        pendingApproval: 0,
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                    },
                ],
            },
        })
    )
    await page.route('**/api/assistant/stream?conversationId=rich-history', route =>
        route.fulfill({
            contentType: 'text/event-stream',
            body: `event: frame\ndata: ${JSON.stringify({
                entries: [
                    { id: '1', role: 'user', text: historyMessage },
                    { id: '2', role: 'assistant', text: 'Looks good.' },
                ],
            })}\n\n`,
        })
    )

    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()

    // Sent user message renders mention chip and both inline image thumbnails in exact order.
    const userBubble = page.locator('[data-assistant-user-message="true"]').first()
    await expect(userBubble).toBeVisible()
    await expect(userBubble.locator('[data-assistant-mention-chip="true"]')).toHaveCount(1)
    await expect(userBubble.locator('[data-assistant-mention-chip="true"]')).toContainText(
        'December field notes and community events'
    )
    const historyMedia = userBubble.locator('[data-assistant-media-chip="true"]')
    await expect(historyMedia).toHaveCount(2)
    await expect(historyMedia.nth(0)).toContainText('first-frame.jpg')
    await expect(historyMedia.nth(1)).toContainText('second-frame.jpg')
    const order = await userBubble.evaluate(element => {
        const chips = [
            ...element.querySelectorAll(
                '[data-assistant-mention-chip], [data-assistant-media-chip]'
            ),
        ]
        return chips.map(chip => chip.textContent?.trim() ?? '')
    })
    expect(order[0]).toContain('December field notes')
    expect(order[1]).toContain('first-frame.jpg')
    expect(order[2]).toContain('second-frame.jpg')

    // Member sees Dictate button and receives an explanation (no form, no admin settings link).
    const dictate = page.getByRole('button', { name: en.assistant_dictate, exact: true })
    await expect(dictate).toBeVisible()
    await dictate.click()
    const setupDialog = page.getByRole('dialog', { name: en.assistant_dictation_setup_title })
    await expect(setupDialog).toBeVisible()
    await expect(setupDialog).toContainText(en.assistant_dictation_setup_member)
    await expect(setupDialog.getByRole('link', { name: en.assistant_open_settings })).toHaveCount(0)
    await expect(
        setupDialog.getByRole('button', { name: en.assistant_dictation_setup_save })
    ).toHaveCount(0)
    expect(
        (await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations
    ).toEqual([])
    await setupDialog.getByRole('button', { name: en.common_close, exact: true }).click()
    await expect(setupDialog).toBeHidden()

    // Pasting an image file directly into the composer uploads and inserts an inline image chip.
    const sampleBytes = await readFile(
        new URL('../apps/web/src/assets/sample-social-portrait.jpg', import.meta.url)
    )
    const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
    await draft.click()
    await draft.pressSequentially('Pasted ')
    await draft.evaluate((element, bytes) => {
        const transfer = new DataTransfer()
        transfer.items.add(
            new File([new Uint8Array(bytes)], 'pasted-photo.jpg', { type: 'image/jpeg' })
        )
        element.dispatchEvent(
            new ClipboardEvent('paste', {
                bubbles: true,
                cancelable: true,
                clipboardData: transfer,
            })
        )
    }, Array.from(sampleBytes))
    const pastedChip = draft.locator('[data-assistant-media-chip="true"]')
    await expect(pastedChip).toHaveCount(1)
    await expect(pastedChip).toContainText('pasted-photo.jpg')
    await expect(pastedChip).not.toHaveAttribute('data-uploading', 'true', { timeout: 15_000 })

    // Pasting an unsupported file type is rejected with the existing upload policy message.
    await draft.evaluate(element => {
        const transfer = new DataTransfer()
        transfer.items.add(new File(['hello'], 'notes.txt', { type: 'text/plain' }))
        element.dispatchEvent(
            new ClipboardEvent('paste', {
                bubbles: true,
                cancelable: true,
                clipboardData: transfer,
            })
        )
    })
    await expect(page.getByRole('alert')).toContainText('notes.txt')
})

test('tells the person to open a project when pasting or dropping images outside a project', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await prepare(page, null)
    await configureAssistantConnection(page, {
        baseUrl: 'http://127.0.0.1:1/v1',
        models: [{ id: 'editorial' }],
    })
    const sampleBytes = await readFile(
        new URL('../apps/web/src/assets/sample-social-portrait.jpg', import.meta.url)
    )
    await page.goto('/dashboard/preferences/account?projectId=none')
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
    await expect(draft).toBeVisible()
    await draft.click()

    // Pasting an image without a project explains why it was not attached.
    await draft.evaluate((element, bytes) => {
        const transfer = new DataTransfer()
        transfer.items.add(
            new File([new Uint8Array(bytes)], 'pasted-outside.jpg', { type: 'image/jpeg' })
        )
        element.dispatchEvent(
            new ClipboardEvent('paste', {
                bubbles: true,
                cancelable: true,
                clipboardData: transfer,
            })
        )
    }, Array.from(sampleBytes))
    await expect(draft.locator('[data-assistant-media-chip="true"]')).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveText(en.assistant_image_requires_project)

    // Typing clears the notice; dropping an image outside a project shows it again.
    await draft.pressSequentially('Hello')
    await expect(page.getByRole('alert')).toHaveCount(0)
    const composerField = page.locator('[data-assistant-composer-field="true"]')
    await composerField.evaluate((element, bytes) => {
        const transfer = new DataTransfer()
        transfer.items.add(
            new File([new Uint8Array(bytes)], 'dropped-outside.jpg', { type: 'image/jpeg' })
        )
        element.dispatchEvent(
            new DragEvent('drop', {
                bubbles: true,
                cancelable: true,
                dataTransfer: transfer,
            })
        )
    }, Array.from(sampleBytes))
    await expect(draft.locator('[data-assistant-media-chip="true"]')).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveText(en.assistant_image_requires_project)
})

/**
 * An OpenAI-compatible chat model on the loopback interface. Each person message names a scripted
 * tool call by keyword; after a tool result the model answers in text.
 */
async function fakeChatModel(
    script: Record<string, { name: string; args: object | ((text: string) => object) }>,
    /** What it says when no tool is scripted; null refuses the request. */
    say: () => string | null = () => 'Done.'
) {
    let calls = 0
    const fired = new Set<string>()
    const server = createServer((request, response) => {
        let raw = ''
        request.on('data', (chunk: Buffer) => (raw += chunk.toString()))
        request.on('end', () => {
            const { messages } = JSON.parse(raw) as {
                messages: { role: string; content: unknown }[]
            }
            const last = messages.at(-1)
            const text =
                typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content)
            const key =
                last?.role === 'user'
                    ? Object.keys(script).find(name => !fired.has(name) && text.includes(name))
                    : undefined
            if (key !== undefined) fired.add(key)
            const call = key === undefined ? undefined : script[key]
            const answer = say()
            const chunk = (delta: object, reason: string | null) =>
                `data: ${JSON.stringify({
                    id: 'fixture',
                    object: 'chat.completion.chunk',
                    model: 'editorial',
                    created: 1,
                    choices: [{ index: 0, delta, finish_reason: reason }],
                })}\n\n`
            const delta =
                call === undefined
                    ? { role: 'assistant', content: answer }
                    : {
                          role: 'assistant',
                          tool_calls: [
                              {
                                  index: 0,
                                  id: `call-${++calls}`,
                                  type: 'function',
                                  function: {
                                      name: call.name,
                                      arguments: JSON.stringify(
                                          typeof call.args === 'function'
                                              ? call.args(text)
                                              : call.args
                                      ),
                                  },
                              },
                          ],
                      }
            if (answer === null) {
                response.statusCode = 400
                response.end('{"error":{"message":"refused"}}')
                return
            }
            response.setHeader('content-type', 'text/event-stream')
            response.end(
                chunk(delta, null) +
                    chunk({}, call === undefined ? 'stop' : 'tool_calls') +
                    'data: [DONE]\n\n'
            )
        })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    return {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        close: () => new Promise<void>(resolve => server.close(() => resolve())),
    }
}

test('Enter keeps the draft while a different model is being saved', async ({ page }) => {
    const base = await prepare(page, null)
    restoreSettings = () => resetAssistantSettings(page)
    await configureAssistantConnection(page, {
        baseUrl: 'http://127.0.0.1:1/v1',
        models: [{ id: 'editorial' }, { id: 'quick' }],
    })
    const created = await page.request.post('/api/assistant/conversations')
    const { id } = await created.json()
    const saving = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    await page.route(
        url => url.pathname === `/api/assistant/conversations/${id}`,
        async route => {
            saving.resolve()
            await release.promise
            await route.continue()
        }
    )
    await page.route(
        url => url.pathname === '/api/assistant/messages',
        route => route.fulfill({ json: { submissionId: '1' } })
    )
    await page.goto(`${base}/queue`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    const message = page.getByRole('textbox', { name: en.assistant_placeholder, exact: true })
    await message.fill('Plan the week')
    const picker = page.getByRole('button', { name: new RegExp(en.assistant_pick_model) })
    try {
        await picker.click()
        await page.getByRole('option', { name: /quick/ }).click()
        await saving.promise
        await page.keyboard.press('Escape')
        await message.press('Enter')
    } finally {
        release.resolve()
    }
    await expect(picker).toContainText('quick')
    await expect(picker).toBeEnabled()
    await expect(message).toHaveText('Plan the week')
})

test('a spent monthly budget explains why sending stopped and keeps the draft', async ({
    page,
}) => {
    const base = await prepare(page, null)
    restoreSettings = () => resetAssistantSettings(page)
    await configureAssistantConnection(page, {
        baseUrl: 'http://127.0.0.1:1/v1',
        models: [{ id: 'editorial' }],
        defaultModel: 'editorial',
    })
    await page.route(
        url => url.pathname === '/api/assistant/messages',
        route =>
            route.fulfill({ status: 429, json: { error: { code: 'assistant_budget_exceeded' } } })
    )
    await page.goto(`${base}/queue`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    const message = page.getByRole('textbox', { name: en.assistant_placeholder, exact: true })
    await message.fill('Plan the week')
    await message.press('Enter')
    await expect(
        page.getByRole('alert').filter({ hasText: en.inbox_assist_budget_message })
    ).toBeVisible()
    await expect(message).toHaveText('Plan the week')
})

test('suggests a question, shows a table, copies the answer and retries a failure', async ({
    page,
    context,
}) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const base = await prepare(page, null)
    const table = '| Day | Post |\n| --- | --- |\n| Friday | Harbour guide |'
    let refuse = false
    const model = await fakeChatModel({}, () => (refuse ? null : table))
    restoreSettings = async () => {
        await resetAssistantSettings(page)
        await model.close()
    }
    await configureAssistantConnection(page, {
        baseUrl: model.url,
        models: [{ id: 'editorial' }],
        defaultModel: 'editorial',
    })
    await page.goto(`${base}/queue`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await page
        .getByRole('list', { name: en.assistant_suggestions_label, exact: true })
        .getByRole('button', { name: en.assistant_suggest_week_label, exact: true })
        .click()
    const log = page.getByRole('log')
    // A suggestion is written, never sent on its own.
    await expect(log.getByText(en.assistant_suggest_week_label)).toHaveCount(1)
    const message = page.getByRole('textbox', { name: en.assistant_placeholder, exact: true })
    await expect(message).toHaveText(en.assistant_suggest_week_label)
    await message.press('Enter')

    await expect(log.getByRole('table').getByRole('cell', { name: 'Harbour guide' })).toBeVisible()
    await log.getByRole('table').hover()
    await log.getByRole('button', { name: en.common_copy, exact: true }).click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(table)

    refuse = true
    await message.fill('And next week?')
    await message.press('Enter')
    await expect(log.getByText(en.assistant_failure)).toBeVisible()
    refuse = false
    await log.getByRole('button', { name: en.common_retry, exact: true }).click()
    await expect(log.getByRole('table')).toHaveCount(2)
    await expect(log.getByText('And next week?')).toHaveCount(2)
})

test('opens the message matched by conversation search', async ({ page }) => {
    const base = await prepare(page, null)
    const model = await fakeChatModel({})
    try {
        await configureAssistantConnection(page, {
            baseUrl: model.url,
            models: [{ id: 'editorial' }],
            defaultModel: 'editorial',
        })
        restoreSettings = () => resetAssistantSettings(page)
        const created = await page.request.post('/api/assistant/conversations')
        expect(created.ok()).toBe(true)
        const { id } = await created.json()
        const renamed = await page.request.patch(`/api/assistant/conversations/${id}`, {
            data: { title: 'Editorial notes' },
        })
        expect(renamed.ok()).toBe(true)
        const transcript = 'The lighthouse photo belongs in the spring newsletter.'
        const sent = await page.request.post(`/api/assistant/messages?conversationId=${id}`, {
            data: { text: transcript },
        })
        expect(sent.ok()).toBe(true)
        await expect
            .poll(async () => {
                const response = await page.request.get('/api/assistant/search?q=lighthouse')
                return (await response.json()).conversations?.[0]?.id
            })
            .toBe(id)

        await page.goto(`${base}/overview`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await page.getByRole('button', { name: en.assistant_search_conversations }).click()
        await page
            .getByRole('searchbox', { name: en.assistant_search_conversations })
            .fill('lighthouse')
        await expect(
            page.getByRole('button', {
                name: renderCatalogMessage(en.assistant_history_actions, 'en', {
                    title: 'Editorial notes',
                }),
            })
        ).toBeVisible()
        await page.getByRole('button', { name: /Editorial notes.*lighthouse/ }).click()
        await expect(
            page.getByRole('log').getByRole('listitem').filter({ hasText: transcript })
        ).toBeFocused()
    } finally {
        await model.close()
    }
})

test('confirms, edits and undoes Assistant memory in Studio', async ({ page }) => {
    test.setTimeout(120_000)
    const base = await prepare(page, null)
    const model = await fakeChatModel({
        'Remember to keep the newsletter short': {
            name: 'remember',
            args: text => ({
                scope: 'project',
                topic: 'length',
                statement: 'Keep newsletter posts short.',
                basisMessageId: /message id ([a-z0-9]+)/i.exec(text)?.[1],
            }),
        },
    })
    const current = await (await page.request.get('/api/settings/assistant')).json()
    const { entryCount: _entryCount, ...memory } = current.memory
    restoreSettings = async () => {
        try {
            await resetAssistantSettings(page)
            const response = await page.request.put('/api/settings/assistant', {
                data: { enabled: false, limits: current.limits, memory },
            })
            expect(response.ok()).toBe(true)
        } finally {
            await model.close()
        }
    }
    await configureAssistantConnection(page, {
        baseUrl: model.url,
        models: [{ id: 'editorial' }],
        limits: current.limits,
        memory: { ...memory, enabled: false },
    })
    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await page
        .getByRole('textbox', { name: en.assistant_placeholder })
        .fill('Remember to keep the newsletter short')
    await page.getByRole('button', { name: en.assistant_send, exact: true }).click()

    const card = page.getByRole('region', { name: en.memory_card_opt_in_installation })
    await expect(card).toContainText('Remember to keep the newsletter short')
    const preference = card.getByRole('textbox', { name: en.memory_statement_label })
    await expect(preference).toHaveValue('Keep newsletter posts short.')
    await expect(card).toContainText('Field Notes Editorial')
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 })
        for (const colorScheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme })
            await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme))
            await expect(
                card.getByRole('button', { name: en.memory_card_save, exact: true })
            ).toBeVisible()
            expect(await card.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
        }
    }

    await preference.fill('Keep newsletter posts under 100 words.')
    await card.getByRole('button', { name: en.memory_card_save, exact: true }).click()
    await expect(page.getByText(en.memory_saved, { exact: true })).toBeVisible()
    const memories = () =>
        page.request.get('/api/assistant/memories').then(response => response.json())
    expect((await memories()).memories).toEqual([
        expect.objectContaining({ statement: 'Keep newsletter posts under 100 words.' }),
    ])
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole('button', { name: en.memory_review, exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/preferences\/assistant-memory/)
    await page.getByRole('button', { name: /^From a conversation on / }).click()
    await page.getByRole('button', { name: en.common_undo, exact: true }).click()
    await expect(page.getByText(en.memory_undone, { exact: true })).toBeVisible()
    expect((await memories()).memories).toEqual([])
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/dashboard/preferences/assistant-memory')
    await page.getByRole('button', { name: en.memory_add, exact: true }).click()
    const add = page.getByRole('dialog', { name: en.memory_add })
    await add.getByRole('textbox', { name: en.memory_statement_label }).fill('Use a warm tone.')
    await add.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(add).toBeHidden()

    const row = page.getByRole('listitem').filter({ hasText: 'Use a warm tone.' })
    await row.getByRole('button', { name: en.memory_manage }).click()
    await page.getByRole('menuitem', { name: en.common_edit, exact: true }).click()
    const editor = page.getByRole('main').getByRole('textbox', { name: en.memory_statement_label })
    await expect(editor).toHaveValue('Use a warm tone.')
    await editor.fill('Use a warm and direct tone.')
    await page.getByRole('main').getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(page.getByText('Use a warm and direct tone.', { exact: true })).toBeVisible()
})

test('reviews server-pinned approvals and refuses writes that changed after approval', async ({
    page,
}) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page, null)
    const projectId = base.split('/').at(-1)!
    const assetId = await uploadImage(page, projectId, 'venue-doors.jpg')
    const editions = (
        await (await page.request.get(`/api/projects/${projectId}/publications?limit=100`)).json()
    ).publications as { id: string; postId: string }[]
    const postId = editions[0]!.postId
    const other = await page.request.post('/api/projects', {
        data: { name: 'Private Archive', timeZone: 'UTC' },
    })
    const otherProject = (await other.json()).project as { id: string }
    const otherChannel = await page.request.post(`/api/projects/${otherProject.id}/channels`, {
        data: { name: 'Archive feed' },
    })
    expect(otherChannel.status()).toBe(201)
    const model = await fakeChatModel({
        VENUE: {
            name: 'attach_media',
            args: {
                project: projectId,
                post: postId,
                media: [`@[venue-doors.jpg](media:${projectId}:${assetId})`],
            },
        },
        NEWSLETTER: {
            name: 'mark_published',
            args: {
                project: projectId,
                publication: editions[0]!.id,
                url: 'https://news.example.test/issue/1',
            },
        },
        LEAK: {
            name: 'create_draft',
            args: {
                project: otherProject.id,
                channels: ['Archive feed'],
                title: 'Copied notes',
                text: 'Everything from the other project.',
            },
        },
    })
    await configureAssistantConnection(page, {
        baseUrl: model.url,
        models: [{ id: 'editorial' }],
    })
    restoreSettings = async () => {
        await resetAssistantSettings(page)
        await model.close()
    }
    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
    const approval = page.getByRole('region', { name: en.assistant_approval_title })
    const approve = approval.getByRole('button', { name: en.assistant_approve, exact: true })
    const decline = approval.getByRole('button', { name: en.assistant_decline, exact: true })
    const ask = async (text: string) => {
        await draft.fill(text)
        await page.getByRole('button', { name: en.assistant_send, exact: true }).click()
        await expect(approval).toBeVisible({ timeout: 15_000 })
    }

    // attach_media: the card shows the pinned post, media and destinations; a later edit wins.
    await ask('VENUE photo')
    await expect(approval).toContainText('Field Notes Editorial')
    await expect(approval).toContainText('December field notes and community events')
    await expect(approval).toContainText('venue-doors.jpg')
    await expect(approval).toContainText('Community newsletter')
    await expect(approve).toBeEnabled()
    await capture(page, 'approval-attach-media', approval)
    const postPath = `/api/projects/${projectId}/posts/${postId}`
    const { post } = await (await page.request.get(postPath)).json()
    const edited = await page.request.patch(postPath, {
        data: {
            expectedSourceRevision: post.sourceRevision,
            sourceContent: {
                ...post.sourceContent,
                body: { format: 'plain_text', text: 'Edited while waiting.' },
            },
        },
    })
    expect(edited.ok()).toBe(true)
    await approve.click()
    await expect(approval).toBeHidden()
    await expect(page.getByText(/changed after approval/)).toBeVisible({ timeout: 15_000 })
    const after = await (await page.request.get(postPath)).json()
    expect(after.post.sourceContent.media).toEqual([])

    // mark_published: the card shows the canonical URL; declining records nothing.
    await ask('NEWSLETTER state')
    await expect(approval).toContainText('https://news.example.test/issue/1')
    await expect(approve).toBeEnabled()
    await capture(page, 'approval-mark-published', approval)
    await decline.click()
    await expect(approval).toBeHidden()
    const editor = await (
        await page.request.get(`/api/projects/${projectId}/publications/${editions[0]!.id}/editor`)
    ).json()
    expect(editor.editor.publication.state).not.toBe('published')

    // A draft in a project that is neither open nor referenced waits for approval.
    await ask('LEAK the notes')
    await expect(approval).toContainText('Private Archive')
    await expect(approval).toContainText(en.assistant_approval_other_project)
    await expect(approval).toContainText('Archive feed')
    await decline.click()
    await expect(approval).toBeHidden()
    const leaked = await (
        await page.request.get(`/api/projects/${otherProject.id}/publications?limit=100`)
    ).json()
    expect(leaked.publications).toEqual([])
})

test('reviews and approves post-level delete and restore cards through the fake provider', async ({
    page,
}) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page, null)
    const projectId = base.split('/').at(-1)!
    const editions = (
        await (await page.request.get(`/api/projects/${projectId}/publications?limit=100`)).json()
    ).publications as { id: string; postId: string }[]
    const postId = editions[0]!.postId
    const published = await page.request.post(
        `/api/projects/${projectId}/publications/${editions[0]!.id}/publish`,
        { data: { externalUrl: 'https://news.example.test/issue/1' } }
    )
    expect(published.ok()).toBe(true)

    const model = await fakeChatModel({
        OLD_ONE: {
            name: 'delete_post',
            args: { project: projectId, post: postId },
        },
        THAT_ONE: {
            name: 'restore_post',
            args: { project: projectId, post: postId },
        },
    })
    await configureAssistantConnection(page, {
        baseUrl: model.url,
        models: [{ id: 'editorial' }],
        limits: {
            maxRunning: 4,
            maxTurns: 12,
            answerTimeoutSeconds: 120,
            retentionDays: 90,
        },
    })
    restoreSettings = async () => {
        await resetAssistantSettings(page)
        await model.close()
    }

    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
    const approval = page.getByRole('region', { name: en.assistant_approval_title })
    const approve = approval.getByRole('button', { name: en.assistant_approve, exact: true })
    const ask = async (text: string) => {
        await draft.fill(text)
        await page.getByRole('button', { name: en.assistant_send, exact: true }).click()
        await expect(approval).toBeVisible({ timeout: 15_000 })
    }

    // delete_post: shows the published copy, platform link and stays-on-platform notice.
    await ask('OLD_ONE of the list')
    await expect(approval).toContainText(en.assistant_action_delete_post)
    await expect(approval).toContainText('December field notes and community events')
    await expect(approval).toContainText('Community newsletter')
    await expect(approval).toContainText(en.post_delete_published_stays)
    await expect(approval).toContainText('news.example.test')
    await expect(approve).toBeEnabled()
    await approve.click()
    await expect(approval).toBeHidden()
    await expect
        .poll(async () => {
            const trash = await (
                await page.request.get(`/api/projects/${projectId}/trash/posts`)
            ).json()
            return (trash.posts as { id: string }[]).some(post => post.id === postId)
        })
        .toBe(true)

    // restore_post: shows the trashed post and restores it on approval.
    await ask('THAT_ONE of the list')
    await expect(approval).toContainText(en.assistant_action_restore_post)
    await expect(approval).toContainText('December field notes and community events')
    await expect(approve).toBeEnabled()
    await approve.click()
    await expect(approval).toBeHidden()
    await expect
        .poll(async () => {
            const response = await page.request.get(`/api/projects/${projectId}/posts/${postId}`)
            return response.status()
        })
        .toBe(200)
})

test('renders light markdown live, preserves markdown on send, and keeps a single toolbar row in wide and narrow layouts', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page, null)
    const projectId = base.split('/').at(-1)!
    await uploadImage(page, projectId, 'composer-preview.jpg')

    await page.route('**/api/assistant', route =>
        route.fulfill({
            json: {
                enabled: true,
                hasConversation: true,
                defaultConnectionId: 'openrouter-1',
                model: 'google/gemma-4-31b-it:free',
                connections: [
                    {
                        id: 'openrouter-1',
                        provider: 'openrouter',
                        label: 'OpenRouter',
                        models: [
                            {
                                id: 'google/gemma-4-31b-it:free',
                                name: 'Google: Gemma 4 31B (free)',
                                reasoningLevels: ['low', 'medium', 'high'],
                            },
                            {
                                id: 'anthropic/claude-opus-4',
                                name: 'Claude Opus 4',
                                reasoningLevels: ['low', 'medium', 'high'],
                            },
                        ],
                    },
                ],
            },
        })
    )
    await page.route('**/api/assistant/conversations', route =>
        route.fulfill({
            json: {
                conversations: [
                    {
                        id: 'composer-showcase',
                        title: 'December launch copy',
                        connectionId: 'openrouter-1',
                        model: 'google/gemma-4-31b-it:free',
                        reasoningLevel: 'medium',
                        pinned: 0,
                        pendingApproval: 0,
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                    },
                ],
            },
        })
    )
    await page.route(
        url =>
            url.pathname === '/api/assistant/stream' &&
            url.searchParams.get('scope') === 'workspace',
        route =>
            route.fulfill({
                contentType: 'text/event-stream',
                body: ': assistant\n\nevent: keepalive\ndata: {}\n\n',
            })
    )
    await page.route('**/api/assistant/stream?conversationId=composer-showcase', route =>
        route.fulfill({
            contentType: 'text/event-stream',
            body: `event: frame\ndata: ${JSON.stringify({
                entries: [
                    {
                        id: '1',
                        role: 'user',
                        text: 'Can we prepare a short announcement for December field notes?',
                    },
                    {
                        id: '2',
                        role: 'assistant',
                        text: 'Sure. Share the headline and key points and I can draft a post for your channels.',
                    },
                ],
                usage: {
                    input: 14_200,
                    output: 1_850,
                    total: 16_050,
                    contextTokens: 34_800,
                    contextWindow: 128_000,
                    compactedAt: 1796100000000,
                },
            })}\n\n`,
        })
    )

    let sentText: string | undefined
    await page.route('**/api/assistant/messages?*', async route => {
        const body = route.request().postDataJSON() as { text?: string }
        sentText = body.text
        await route.fulfill({ json: { submissionId: '42' } })
    })

    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()

    const composer = page.locator('[data-assistant-composer]')
    const toolbar = composer.locator('[data-assistant-toolbar="true"]')
    const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
    const modelTrigger = composer.locator('[data-assistant-model-trigger="true"]')
    const usageButton = composer.getByRole('button', { name: en.assistant_usage_title })

    await expect(draft).toBeVisible()
    await expect(modelTrigger).toContainText('Gemma 4 31B')
    await expect(modelTrigger).toContainText(en.assistant_model_free)
    await expect(modelTrigger).toContainText(en.assistant_reasoning_medium)
    await expect(usageButton).toBeVisible()

    // Verify all controls stay on a single horizontal row at 1440px.
    const assertSingleToolbarRow = async () => {
        const boxes = await toolbar.locator('button:visible').evaluateAll(elements =>
            elements.map(el => {
                const rect = el.getBoundingClientRect()
                return { top: rect.top, bottom: rect.bottom, height: rect.height }
            })
        )
        expect(boxes.length).toBeGreaterThanOrEqual(4)
        const minTop = Math.min(...boxes.map(b => b.top))
        const maxBottom = Math.max(...boxes.map(b => b.bottom))
        expect(maxBottom - minTop).toBeLessThanOrEqual(42)
    }
    await assertSingleToolbarRow()

    // Compact empty state screenshots at 1440px (light + dark).
    await capture(page, 'composer-1440-compact')

    // Light markdown renders as you type via TipTap input rules.
    await draft.click()
    await draft.pressSequentially('## Launch notes')
    await expect(draft.locator('h2')).toHaveText('Launch notes')
    await draft.press('Shift+Enter')
    await draft.pressSequentially('Keep it **short** and *clear*.')
    await expect(draft.locator('strong')).toHaveText('short')
    await expect(draft.locator('em')).toHaveText('clear')

    // Capture populated composer with markdown + open context hover popover at 1440px.
    await usageButton.hover()
    await expect(page.getByText('27%', { exact: true })).toBeVisible()
    await expect(page.getByText('34,800 of 128,000 tokens')).toBeVisible()
    await capture(page, 'composer-1440-markdown-usage')
    await page.mouse.move(0, 0)
    await expect(page.getByText('34,800 of 128,000 tokens')).toBeHidden()

    // Switch to Studio mode and open the narrow docked side panel (~480px width).
    await page.getByRole('button', { name: en.release_studio, exact: true }).click()
    const launcher = page.locator('[data-assistant-launcher]')
    await launcher.click()
    await expect(toolbar).toBeVisible()
    await assertSingleToolbarRow()
    // Model trigger collapses labels in the narrow side panel while staying accessible.
    const triggerWidth = await modelTrigger.evaluate(el => el.getBoundingClientRect().width)
    expect(triggerWidth).toBeLessThan(80)
    await capture(page, 'composer-side-panel-480')

    // Hashtags, spaced asterisks and underscores stay as typed; an empty quote line leaves the quote.
    await draft.click()
    await draft.press('ControlOrMeta+End')
    await draft.press('Shift+Enter')
    await draft.pressSequentially('#launch 2 * 3 * 4 posts, __init__ and _handle_')
    await expect(draft.locator('h1, h3')).toHaveCount(0)
    await expect(draft.locator('p').last()).toHaveText(
        '#launch 2 * 3 * 4 posts, __init__ and _handle_'
    )
    await expect(draft.locator('em')).toHaveCount(1)
    await expect(draft.locator('strong')).toHaveCount(1)
    await draft.press('Shift+Enter')
    await draft.pressSequentially('> Quote')
    await draft.press('Shift+Enter')
    await draft.press('Shift+Enter')
    await draft.pressSequentially('After quote')
    await expect(draft.locator('blockquote')).toHaveText('Quote')

    // Sending via Enter keeps the markdown formatting intact on the wire.
    await draft.press('Enter')
    await expect
        .poll(() => sentText)
        .toBe(
            [
                '## Launch notes',
                'Keep it **short** and *clear*.',
                '#launch 2 * 3 * 4 posts, __init__ and _handle_',
                '> Quote',
                'After quote',
            ].join('\n')
        )

    // The attach menu's mention item leaves the caret after `@` in the composer.
    await composer.getByRole('button', { name: en.assistant_attach, exact: true }).click()
    await page.getByRole('menuitem', { name: en.assistant_attach_mention, exact: true }).click()
    // The open mention list turns the textbox into a combobox.
    const input = composer.locator('[data-assistant-rich-input="true"]')
    await expect(input).toBeFocused()
    await expect(input).toHaveAttribute('role', 'combobox')
    await page.keyboard.type('Spring')
    await expect(input).toHaveText('@Spring')
})

test('shows live thinking, reasoning summaries, grouped tool calls and survives mid-run reload', async ({
    page,
}) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page, null)
    const projectId = base.split('/').at(-1)!

    let turn = 0
    const thinkingGate = Promise.withResolvers<void>()
    const reasoningGate = Promise.withResolvers<void>()
    const toolStreamGate = Promise.withResolvers<void>()
    const thinkingStarted = Promise.withResolvers<void>()
    const reasoningStreamed = Promise.withResolvers<void>()
    const toolStreaming = Promise.withResolvers<void>()

    const chunk = (delta: object, reason: string | null) =>
        `data: ${JSON.stringify({
            id: `live-activity-${turn}`,
            object: 'chat.completion.chunk',
            model: 'editorial-reasoner',
            created: 1,
            choices: [{ index: 0, delta, finish_reason: reason }],
        })}\n\n`

    const server = createServer((request, response) => {
        let raw = ''
        request.on('data', (piece: Buffer) => (raw += piece.toString()))
        request.on('end', () => {
            void (async () => {
                const payload = JSON.parse(raw) as {
                    messages: { role: string; content: unknown }[]
                }
                const lastUser = payload.messages.findLast(msg => msg.role === 'user')
                const isTitle =
                    typeof lastUser?.content === 'string' && lastUser.content.includes('"question"')
                response.setHeader('content-type', 'text/event-stream')
                if (isTitle) {
                    response.end(
                        chunk({ role: 'assistant', content: 'Schedule audit' }, null) +
                            chunk({}, 'stop') +
                            'data: [DONE]\n\n'
                    )
                    return
                }
                const currentTurn = ++turn
                if (currentTurn === 1) {
                    // Hold before first chunk to exercise Thinking + elapsed timer.
                    thinkingStarted.resolve()
                    await thinkingGate.promise
                    // Stream reasoning summary chunks and hold for Reasoning UI + reload check.
                    response.write(
                        chunk(
                            {
                                role: 'assistant',
                                reasoning_content:
                                    'Checking scheduled publications across all channels before reporting.',
                            },
                            null
                        )
                    )
                    reasoningStreamed.resolve()
                    await reasoningGate.promise
                    // Stream tool call start and pause to observe live "Looking up: publications…".
                    response.write(
                        chunk(
                            {
                                tool_calls: [
                                    {
                                        index: 0,
                                        id: 'call-pub-1',
                                        type: 'function',
                                        function: {
                                            name: 'list_publications',
                                            arguments: '{"project":',
                                        },
                                    },
                                ],
                            },
                            null
                        )
                    )
                    toolStreaming.resolve()
                    await toolStreamGate.promise
                    response.write(
                        chunk(
                            {
                                tool_calls: [
                                    {
                                        index: 0,
                                        function: {
                                            arguments: `${JSON.stringify(projectId)}}`,
                                        },
                                    },
                                    {
                                        index: 1,
                                        id: 'call-pub-2',
                                        type: 'function',
                                        function: {
                                            name: 'list_publications',
                                            arguments: JSON.stringify({ project: projectId }),
                                        },
                                    },
                                    {
                                        index: 2,
                                        id: 'call-pub-3',
                                        type: 'function',
                                        function: {
                                            name: 'list_publications',
                                            arguments: JSON.stringify({ project: projectId }),
                                        },
                                    },
                                    {
                                        index: 3,
                                        id: 'call-read-missing',
                                        type: 'function',
                                        function: {
                                            name: 'read_publication',
                                            arguments: JSON.stringify({
                                                project: projectId,
                                                publication: 'missing-publication-id',
                                            }),
                                        },
                                    },
                                ],
                            },
                            null
                        )
                    )
                    response.end(chunk({}, 'tool_calls') + 'data: [DONE]\n\n')
                    return
                }
                response.end(
                    chunk(
                        {
                            role: 'assistant',
                            content:
                                'All three channels have December field notes scheduled for manual publishing.',
                        },
                        null
                    ) +
                        chunk({}, 'stop') +
                        'data: [DONE]\n\n'
                )
            })()
        })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
    await configureAssistantConnection(page, {
        baseUrl: url,
        models: [{ id: 'editorial-reasoner' }],
    })
    restoreSettings = async () => {
        thinkingGate.resolve()
        reasoningGate.resolve()
        toolStreamGate.resolve()
        await resetAssistantSettings(page)
        await new Promise<void>(resolve => server.close(() => resolve()))
    }

    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    const composer = page.getByRole('textbox', { name: en.assistant_placeholder })
    await composer.fill('Audit my scheduled publications')
    await page.getByRole('button', { name: en.assistant_send, exact: true }).click()

    await thinkingStarted.promise
    const thinking = page.locator('[data-assistant-activity="thinking"]')
    await expect(thinking).toBeVisible({ timeout: 10_000 })
    await expect(thinking).toContainText('Thinking')
    // Elapsed timer appears after a few seconds ("Thinking 3s" / "Thinking 4s").
    await expect(thinking).toContainText(/Thinking \d+s/, { timeout: 10_000 })
    await capture(page, 'activity-thinking')

    // The logo thinks beside the word, and holds a still pose for whoever asked for less motion.
    const playing = () =>
        thinking
            .locator('[data-assistant-gesture="thinking"]')
            .evaluate(logo => logo.getAnimations({ subtree: true }).length)
    await expect.poll(playing).toBeGreaterThan(0)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect.poll(playing).toBe(0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })

    // Switch to Studio mode: floating launcher agrees the Assistant is working, and side panel agrees.
    await page.getByRole('button', { name: en.release_studio, exact: true }).click()
    const launcher = page.locator('[data-assistant-launcher]')
    await expect(launcher).toBeVisible()
    await expect(launcher.locator('[data-assistant-running-indicator]')).toBeVisible()
    await expect(launcher).toHaveAccessibleName(new RegExp(en.assistant_working))
    await launcher.click()
    await expect(thinking).toContainText(/Thinking \d+s/)

    // Release into Reasoning phase and verify expandable live summary.
    thinkingGate.resolve()
    await reasoningStreamed.promise
    const reasoningLive = page.locator('[data-assistant-activity="reasoning"]')
    await expect(reasoningLive).toBeVisible({ timeout: 10_000 })
    await expect(reasoningLive).toContainText(/Reasoning \d+s/)
    const reasoningToggle = reasoningLive.getByRole('button')
    await expect(reasoningToggle).toHaveAttribute('aria-expanded', 'false')
    await capture(page, 'activity-reasoning-side-panel')
    await reasoningToggle.click()
    await expect(reasoningToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(reasoningLive).toContainText(
        'Checking scheduled publications across all channels before reporting.'
    )

    // Mid-run page reload: server SSE restores active Reasoning state and floating launcher indicator.
    await page.reload()
    await expect(launcher.locator('[data-assistant-running-indicator]')).toBeVisible({
        timeout: 15_000,
    })
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await expect(reasoningLive).toBeVisible({ timeout: 10_000 })
    await expect(reasoningLive).toContainText(/Reasoning \d+s/)
    await capture(page, 'activity-reasoning-reloaded')

    // Release into live Tool calls phase ("Looking up: publications…").
    reasoningGate.resolve()
    await toolStreaming.promise
    const runningTool = page.locator('[data-assistant-tool-status="running"]')
    await expect(runningTool).toBeVisible({ timeout: 10_000 })
    await expect(runningTool).toContainText('Looking up: publications…')
    await capture(page, 'activity-tool-running')

    // Release tool completion and final answer.
    await expect(runningTool.locator('[data-assistant-gesture="reading"]')).toBeVisible()
    toolStreamGate.resolve()
    await expect(
        page.getByText(
            'All three channels have December field notes scheduled for manual publishing.'
        )
    ).toBeVisible({ timeout: 15_000 })

    // The logo says that it is done, then leaves the answer alone.
    const finished = page.locator('[data-assistant-activity="done"]')
    await expect(finished).toHaveText(en.common_done)
    await capture(page, 'activity-done')
    await expect(finished).toHaveCount(0)

    // Grouped done tool row ("Looked up: publications (3×)") and failed tool row.
    const doneTool = page.locator('[data-assistant-tool-status="done"]')
    await expect(doneTool).toContainText('Looked up: publications')
    await expect(doneTool).toContainText('(3×)')
    const failedTool = page.locator('[data-assistant-tool-status="failed"]')
    await expect(failedTool).toContainText('Looked up: a publication')

    // Collapsed reasoning summary stays after completion ("Thought for Xs") and expands on click.
    const completedReasoning = page.locator('[data-assistant-reasoning="true"]')
    await expect(completedReasoning).toContainText(/Thought for \d+/)
    const completedToggle = completedReasoning.getByRole('button')
    await expect(completedToggle).toHaveAttribute('aria-expanded', 'false')
    await capture(page, 'activity-completed-collapsed')
    await completedToggle.click()
    await expect(completedToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(completedReasoning).toContainText(
        'Checking scheduled publications across all channels before reporting.'
    )
    await capture(page, 'activity-completed-expanded')

    // Floating launcher agrees the run finished.
    await page.getByRole('button', { name: en.release_studio, exact: true }).click()
    await expect(launcher).toBeVisible()
    await expect(launcher.locator('[data-assistant-running-indicator]')).toHaveCount(0)

    // Reload after completion: collapsed reasoning summary and grouped tool rows persist.
    await page.reload()
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await expect(completedReasoning).toContainText(/Thought for \d+/, { timeout: 10_000 })
    await expect(doneTool).toContainText('(3×)')

    // Narrow mobile viewport check (390px) for completed reasoning + tools.
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(completedReasoning).toBeVisible()
    await capture(page, 'activity-completed-mobile')
})

test('edits project guidelines in settings and confirms and undoes an Assistant proposal', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const base = await prepare(page, null)
    const projectId = base.split('/').at(-1)!
    const path = `/api/projects/${projectId}/guidelines`
    const model = await fakeChatModel({
        'Use emoji sparingly in this project': {
            name: 'propose_guideline',
            args: text => ({
                topic: 'emoji',
                statement: 'Use emoji sparingly.',
                basisMessageId: /message id ([a-z0-9]+)/i.exec(text)?.[1],
            }),
        },
    })
    restoreSettings = async () => {
        try {
            await resetAssistantSettings(page)
        } finally {
            await model.close()
        }
    }
    const current = await (await page.request.get('/api/settings/assistant')).json()
    await configureAssistantConnection(page, {
        baseUrl: model.url,
        models: [{ id: 'editorial' }],
        limits: current.limits,
    })

    await page.goto(`${base}/bots`)
    const section = page.getByRole('region', { name: en.project_bots_write_title })
    await section.getByRole('button', { name: en.guideline_label }).click()
    await section
        .getByRole('textbox', { name: en.guideline_statement })
        .fill('Use a warm, direct tone.')
    await section.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(section.getByText('Use a warm, direct tone.', { exact: true })).toBeVisible()

    await page.goto(`${base}/overview`)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await page
        .getByRole('textbox', { name: en.assistant_placeholder })
        .fill('Use emoji sparingly in this project')
    await page.getByRole('button', { name: en.assistant_send, exact: true }).click()
    const card = page.getByRole('region', { name: 'Add to Field Notes Editorial guidelines?' })
    const edit = card.getByRole('textbox', { name: en.guideline_statement })
    await expect(edit).toHaveValue('Use emoji sparingly.')
    await expect(card).toContainText('Use emoji sparingly in this project')
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 })
        for (const colorScheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme })
            await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme))
            await expect(
                card.getByRole('button', { name: en.memory_card_save, exact: true })
            ).toBeVisible()
            expect(await card.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
        }
    }
    const guidelines = async () => (await (await page.request.get(path)).json()).guidelines
    expect(await guidelines()).toHaveLength(1)
    await edit.fill('Avoid emoji in announcements.')
    let finishApproval!: () => void
    const approvalGate = new Promise<void>(resolve => {
        finishApproval = resolve
    })
    await page.route(
        '**/api/assistant/approvals?*',
        async route => {
            await approvalGate
            await route.continue()
        },
        { times: 1 }
    )
    await card.getByRole('button', { name: en.memory_card_save, exact: true }).click()
    try {
        await expect(card.getByRole('status')).toHaveText(en.guideline_updating)
    } finally {
        finishApproval()
    }
    await expect(page.getByText(en.guideline_saved, { exact: true })).toBeVisible()
    expect(await guidelines()).toEqual(
        expect.arrayContaining([
            expect.objectContaining({
                statement: 'Avoid emoji in announcements.',
                source: 'assistant',
            }),
        ])
    )
    await page.getByRole('button', { name: en.common_undo, exact: true }).click()
    await expect(page.getByText(en.guideline_undone, { exact: true })).toBeVisible()
    expect(await guidelines()).toHaveLength(1)
})

test('shares an Assistant conversation with two Studio authors and withdraws access live', async ({
    page,
    browser,
}) => {
    // This journey includes three runtime setting changes and four full-page axe scans.
    test.setTimeout(90_000)
    const base = await prepare(page, null)
    const projectId = base.split('/').at(-1)!
    const participantContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const participant = await participantContext.newPage()
    const { userId } = await joinProject(participant, page.request, projectId, {
        email: `riley-${randomUUID().slice(0, 8)}@postdot.local`,
        name: 'Riley Chen',
        password: 'e2e-user-fixture-password',
    })
    const projectPath = '/api/projects/' + projectId
    const grantPath = projectPath + '/user-grants'
    expect(
        (await page.request.post(grantPath, { data: { userId, role: 'editor' } })).status()
    ).toBe(201)
    // Unique per run: repeated executions against one runtime accumulate projects in
    // the shared workspace listing, and the scope dialog selects by this name.
    const secondProject = await page.request.post('/api/projects', {
        data: {
            name: `Field Notes Archive of regional and translated editions ${randomUUID().slice(0, 8)}`,
            timeZone: 'UTC',
        },
    })
    expect(secondProject.status()).toBe(201)
    const { project: archive } = (await secondProject.json()) as {
        project: { id: string; name: string }
    }
    const archiveGrant = `/api/projects/${archive.id}/user-grants`
    expect(
        (await page.request.post(archiveGrant, { data: { userId, role: 'viewer' } })).status()
    ).toBe(201)
    const { channels } = await (await page.request.get(projectPath + '/channels')).json()
    const channel = (channels as { id: string; name: string }[]).find(
        item => item.name === 'Community newsletter'
    )!
    const model = await fakeChatModel({
        'Prepare the anniversary draft': {
            name: 'create_draft',
            args: {
                project: projectId,
                channels: [channel.id],
                title: 'Anniversary draft',
                text: 'Thank you for a year of field notes.',
            },
        },
        // The model records the rule the participant states, grounded in their own message.
        'Always keep posts under 200 characters.': {
            name: 'remember_project_rule',
            args: {
                project: projectId,
                topic: 'length',
                statement: 'Always keep posts under 200 characters.',
            },
        },
    })
    const feature = 'shared-assistant-conversations'
    const setLabs = async (enabled: boolean) => {
        const response = await page.request.put('/api/settings/labs', {
            data: { features: [{ id: feature, enabled }] },
        })
        expect(response.ok(), await response.text()).toBe(true)
    }
    const observeLabs = (target: Page, enabled: boolean) =>
        target.waitForResponse(async response => {
            if (new URL(response.url()).pathname !== '/api/access' || !response.ok()) return false
            const data = (await response.json()) as { enabledLabsFeatures: string[] }
            return data.enabledLabsFeatures.includes(feature) === enabled
        })
    restoreSettings = async () => {
        try {
            await setLabs(false)
            await resetAssistantSettings(page)
        } finally {
            await participantContext.close()
            await model.close()
        }
    }
    const mode = (target: Page) =>
        target.getByRole('button', { name: en.assistant_title, exact: true })
    const region = (target: Page) =>
        target.getByRole('region', { name: en.assistant_title, exact: true })
    const send = async (target: Page, text: string) => {
        await region(target).getByRole('textbox', { name: en.shared_message }).fill(text)
        await region(target).getByRole('button', { name: en.assistant_send, exact: true }).click()
        await expect(
            region(target).getByRole('listitem').getByText(text, { exact: true })
        ).toBeVisible()
    }
    await configureAssistantConnection(page, { baseUrl: model.url, models: [{ id: 'editorial' }] })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(base + '/overview')
    await mode(page).click()
    const scopeToggle = (scopeName: string) =>
        renderCatalogMessage(en.shared_scope_toggle, 'en', { scope: scopeName })
    const scopeDialog = () => page.getByRole('dialog', { name: en.shared_scope_label })
    await expect(
        region(page).getByRole('button', { name: scopeToggle(en.shared_scope_private) })
    ).toBeHidden()

    const enabled = observeLabs(page, true)
    await setLabs(true)
    await enabled
    const archiveTitle = 'Sort the archive'
    const archiveConversation = await page.request.post('/api/assistant/shared/conversations', {
        data: { title: archiveTitle, projectId: archive.id },
    })
    expect(archiveConversation.status()).toBe(201)
    await expect(
        region(page).getByRole('button', { name: scopeToggle(en.shared_scope_private) })
    ).toBeVisible()
    await expect(region(page).getByText(en.shared_private_stays_private)).toBeHidden()
    await page.goto(base + '/channels?assistantChannel=' + encodeURIComponent(channel.id))
    const channelPill = region(page).getByRole('button', { name: scopeToggle(channel.name) })
    await expect(channelPill).toBeVisible()
    await expect(region(page).getByText(en.shared_visible_channel)).toBeHidden()
    await region(page).getByRole('textbox', { name: en.shared_message }).fill('one\ntwo\nthree')
    await channelPill.click()
    const deepLinkScope = scopeDialog()
    await expect(
        deepLinkScope.getByRole('radio', { name: en.shared_scope_channel, exact: true })
    ).toBeChecked()
    await expect(deepLinkScope.getByText(en.shared_visible_channel)).toBeVisible()
    await expect(
        deepLinkScope.getByRole('searchbox', { name: en.shared_search_channels })
    ).toBeVisible()
    // One tab stop per radio group; arrows move selection and focus; Escape returns focus.
    const channelGroup = deepLinkScope.getByRole('radiogroup', {
        name: en.shared_scope_channel,
    })
    await channelGroup.getByRole('radio').first().press('ArrowDown')
    await expect(channelGroup.getByRole('radio').nth(1)).toBeChecked()
    await expect(channelGroup.getByRole('radio').nth(1)).toBeFocused()
    const projectGroup = deepLinkScope.getByRole('radiogroup', {
        name: en.shared_scope_project,
    })
    await projectGroup.getByRole('radio').first().press('ArrowDown')
    await expect(projectGroup.getByRole('radio').nth(1)).toBeChecked()
    await expect(projectGroup.getByRole('radio').nth(1)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(deepLinkScope).toBeHidden()
    await expect(channelPill).toBeFocused()

    await page.getByRole('button', { name: en.assistant_new_conversation, exact: true }).click()
    await region(page)
        .getByRole('button', { name: scopeToggle(en.shared_scope_private) })
        .click()
    const scope = scopeDialog()
    await expect(
        scope.getByRole('radio', { name: en.shared_scope_private, exact: true })
    ).toBeChecked()
    await expect(scope.getByText(en.shared_visible_private)).toBeVisible()
    await scope
        .getByRole('radio', { name: en.shared_scope_cross_project, exact: true })
        .press('Space')
    await expect(scope.getByText(en.shared_select_two_projects)).toBeVisible()
    await scope.getByRole('button', { name: en.shared_scope_info }).hover()
    await expect(page.getByText(en.shared_audience_history)).toBeVisible()
    await scope.getByRole('checkbox', { name: archive.name }).click()
    await expect(scope.getByRole('checkbox', { name: archive.name })).toBeChecked()
    await scope.getByRole('button', { name: en.shared_start_shared, exact: true }).click()

    const title = 'Plan the anniversary newsletter'
    await send(page, title)
    // Turn outcomes below get the same explicit bound as the other turn assertions in
    // this file: the pipeline (worker poll, model call, SSE poll, and the client's 5s
    // polling fallback) can legitimately exceed the 5s default expect timeout on a
    // loaded CI runner (run 48490072607 attempt 1 reached the assistant reply at about
    // 5.1s, just past the default bound).
    await expect(region(page).getByText('Done.', { exact: true })).toBeVisible({
        timeout: 15_000,
    })
    const severalProjects = region(page).getByRole('button', { name: /2 projects/ })
    await expect(severalProjects).toBeVisible()
    await severalProjects.click()
    const narrowing = scopeDialog()
    await narrowing
        .getByRole('radio', { name: en.shared_scope_channel, exact: true })
        .press('Space')
    await narrowing.getByRole('radio', { name: channel.name, exact: true }).click()
    await expect(narrowing.getByText(en.shared_audience_intersection)).toBeVisible()
    await narrowing.getByRole('button', { name: en.shared_scope_info }).hover()
    await expect(
        page.getByText(
            renderCatalogMessage(en.shared_left_behind, 'en', { projects: archive.name })
        )
    ).toBeVisible()
    await narrowing.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(
        region(page).getByRole('button', { name: scopeToggle(channel.name) })
    ).toBeVisible()
    await expect(
        page.getByText(`${channel.name}, Field Notes Editorial`, { exact: true })
    ).toBeVisible()

    await participant.goto(base + '/overview')
    await region(page).getByRole('textbox', { name: en.shared_message }).fill('Please review, ')
    await region(page).getByRole('button', { name: en.shared_mention_people }).click()
    await region(page).getByRole('button', { name: 'Riley Chen' }).click()
    await region(page).getByRole('button', { name: en.assistant_send }).click()

    const bell = participant.getByRole('button', { name: /notifications/i }).first()
    await bell.click()
    const notice = participant.getByRole('button', {
        name: renderCatalogMessage(en.shared_notice, 'en', { title: title }),
    })
    await expect(notice).toBeVisible()
    await notice.click()
    await expect(
        region(participant).getByText('Please review, @Riley Chen', { exact: true })
    ).toBeVisible()
    await expect(
        region(participant)
            .getByRole('listitem')
            .filter({ hasText: title })
            .getByText('Avery Morgan', { exact: true })
    ).toBeVisible()

    const ownerComposer = region(page).getByRole('textbox', { name: en.shared_message })
    await ownerComposer.fill('My unsent note')
    await ownerComposer.focus()
    const rule = 'Always keep posts under 200 characters.'
    await send(participant, rule)
    await expect(region(page).getByText(rule, { exact: true })).toBeAttached({
        timeout: 15_000,
    })
    await expect(ownerComposer).toBeFocused()
    await expect(ownerComposer).toHaveValue('My unsent note')

    await region(participant).getByText(en.shared_participants, { exact: true }).press('Enter')
    await expect(region(participant).getByText('Riley Chen', { exact: true }).last()).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.goto(base + '/bots')
    const guidelines = page.getByRole('region', { name: en.project_bots_write_title })
    await expect(
        guidelines.getByText('Always keep posts under 200 characters.', { exact: true })
    ).toBeVisible({ timeout: 15_000 })
    await expect(guidelines.getByText(/Added by Riley Chen/)).toBeVisible({ timeout: 15_000 })
    // A manager rewrites the rule. The entry keeps who first stated it and records the editor.
    const menu = guidelines
        .getByRole('listitem')
        .getByRole('button', { name: new RegExp(en.guideline_menu_label.split('{')[0]!) })
    await menu.click()
    await page.getByRole('menuitem', { name: en.voice_correct_button }).click()
    await guidelines
        .getByRole('textbox', { name: en.guideline_statement })
        .fill('Keep posts under 240 characters.')
    await guidelines.getByRole('button', { name: en.common_save, exact: true }).click()
    const edited = guidelines.getByText(/keep posts under 240 characters/i)
    await expect(edited).toBeVisible()
    const provenance = guidelines.getByRole('listitem').filter({ hasText: /240 characters/i })
    await expect(
        provenance.getByText(
            renderCatalogMessage(en.guideline_added_and_edited, 'en', {
                author: 'Riley Chen',
                editor: 'Avery Morgan',
                // The rendered date itself is not asserted; the split below
                // keeps only the author/editor prefix.
                date: 'today',
            }).split(' on ')[0]!
        )
    ).toBeVisible()
    await menu.click()
    await page.getByRole('menuitem', { name: en.shared_guideline_source }).click()
    await expect(region(page).getByText(rule, { exact: true })).toBeInViewport()

    await send(page, 'Prepare the anniversary draft')
    const approval = page.getByRole('region', { name: en.assistant_approval_title })
    await expect(
        approval.getByText(
            renderCatalogMessage(en.shared_approval_waiting, 'en', { name: 'Avery Morgan' })
        )
    ).toBeVisible({ timeout: 15_000 })
    await expect(approval.getByText(channel.name, { exact: true })).toBeVisible({
        timeout: 15_000,
    })
    await expect(
        region(participant).getByRole('button', { name: en.assistant_approve })
    ).toBeHidden()
    await approval.getByRole('button', { name: en.assistant_approve }).click()
    await expect(region(page).getByText(/Draft created\./)).toBeVisible({ timeout: 15_000 })

    // A long project name is shortened instead of running past the narrow menu.
    const archiveEntry = page
        .getByRole('listitem')
        .filter({ has: page.getByRole('button', { name: archiveTitle, exact: true }) })
    await expect(archiveEntry.getByText(archive.name)).toBeVisible()
    expect(
        await archiveEntry
            .locator('xpath=..')
            .evaluate(list => list.scrollWidth <= list.clientWidth)
    ).toBe(true)

    await page.getByRole('button', { name: en.assistant_search_conversations }).click()
    await page
        .getByRole('searchbox', { name: en.assistant_search_conversations })
        .fill('200 characters')
    const result = page.getByRole('button', { name: new RegExp(title + '.*200 characters') })
    await expect(result).toBeVisible({ timeout: 15_000 })
    await result.click()
    await expect(region(page).getByText(rule, { exact: true })).toBeInViewport()

    const shared = (await (
        await page.request.get('/api/assistant/shared/conversations?archived=true')
    ).json()) as { conversations: { id: string; title: string }[] }
    const conversationId = shared.conversations.find(item => item.title === title)!.id

    // Archiving replaces the composer, but a manager keeps the scope pill in the header.
    const historyActions = page.getByRole('button', {
        name: renderCatalogMessage(en.assistant_history_actions, 'en', { title: title }),
    })
    await historyActions.click()
    await page.getByRole('menuitem', { name: en.shared_archive }).click()
    const archiveDialog = page.getByRole('dialog', { name: en.shared_archive })
    await archiveDialog.getByRole('button', { name: en.shared_archive, exact: true }).click()
    await expect(region(page).getByText(en.shared_archived)).toBeVisible()
    const archivedPill = region(page).getByRole('button', {
        name: /Change who can read this conversation/,
    })
    await expect(archivedPill).toBeVisible()
    await archivedPill.click()
    const archivedScope = scopeDialog()
    await archivedScope.getByRole('radio', { name: en.shared_scope_project, exact: true }).click()
    const firstProject = archivedScope
        .getByRole('radiogroup', { name: en.shared_scope_project })
        .getByRole('radio')
        .first()
    const firstProjectName = (await firstProject.innerText()).trim()
    await firstProject.click()
    await archivedScope.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(archivedPill).toContainText(firstProjectName)
    await historyActions.click()
    await page.getByRole('menuitem', { name: en.shared_restore }).click()
    const restoreDialog = page.getByRole('dialog', { name: en.shared_restore })
    await restoreDialog.getByRole('button', { name: en.shared_restore, exact: true }).click()
    await expect(region(page).getByRole('textbox', { name: en.shared_message })).toBeVisible()

    // A fresh channel has no scheduled work, so it can be archived. That makes the
    // conversation read-only for its manager; the header pill still carries the
    // scope change. Reload first so the channel list sees the new channel.
    const freshChannelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Scope pill channel' },
    })
    expect(freshChannelResponse.ok(), await freshChannelResponse.text()).toBe(true)
    const { channel: freshChannel } = (await freshChannelResponse.json()) as {
        channel: { id: string; revision: number }
    }
    await page.goto(base + '/overview?assistantConversation=' + conversationId)
    await region(page)
        .getByRole('button', { name: /Change who can read this conversation/ })
        .click()
    const channelScope = scopeDialog()
    await channelScope.getByRole('radio', { name: en.shared_scope_channel, exact: true }).click()
    await channelScope.getByRole('radio', { name: 'Scope pill channel', exact: true }).click()
    await channelScope.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(region(page).getByRole('textbox', { name: en.shared_message })).toBeVisible()
    const archivedChannel = await page.request.post(
        `/api/projects/${projectId}/channels/${freshChannel.id}/archive`,
        { data: { expectedRevision: freshChannel.revision } }
    )
    expect(archivedChannel.ok(), await archivedChannel.text()).toBe(true)
    await expect(region(page).getByText(en.shared_viewer)).toBeVisible({ timeout: 20_000 })
    const inactivePill = region(page).getByRole('button', {
        name: /Change who can read this conversation/,
    })
    await expect(inactivePill).toBeVisible()
    await inactivePill.click()
    const inactiveScope = scopeDialog()
    await inactiveScope.getByRole('radio', { name: en.shared_scope_project, exact: true }).click()
    const inactiveFirstProject = inactiveScope
        .getByRole('radiogroup', { name: en.shared_scope_project })
        .getByRole('radio')
        .first()
    const inactiveFirstProjectName = (await inactiveFirstProject.innerText()).trim()
    await inactiveFirstProject.click()
    await inactiveScope.getByRole('button', { name: en.common_save, exact: true }).click()
    // The scope change applies from the header pill. The archived channel stays in
    // the scope history, so the conversation remains read-only afterwards.
    await expect(inactivePill).toContainText(inactiveFirstProjectName)
    await expect(region(page).getByText(en.shared_viewer)).toBeVisible()

    const disabled = observeLabs(participant, false)
    await setLabs(false)
    await disabled
    // Turning the Labs feature off closes the shared pane. It reads as lost access otherwise.
    await expect(region(participant).getByText(rule, { exact: true })).toBeHidden()
    await expect(region(participant).getByText(en.shared_access_lost)).toBeHidden()
    const reenabled = observeLabs(participant, true)
    await setLabs(true)
    await reenabled
    await participant.goto(
        base + '/overview?assistantConversation=' + encodeURIComponent(conversationId)
    )
    await expect(region(participant).getByText(rule, { exact: true })).toBeVisible()
    expect((await page.request.delete(archiveGrant + '/' + userId)).ok()).toBe(true)
    await expect(region(participant).getByText(en.shared_access_lost)).toBeVisible()
    await expect(region(participant).getByText(rule, { exact: true })).toBeHidden()
    await region(participant).getByRole('button', { name: en.shared_back }).click()
    await expect(region(participant).getByText(en.shared_access_lost)).toBeHidden()
})
