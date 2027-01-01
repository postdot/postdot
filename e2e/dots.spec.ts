import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { AxeBuilder } from './support/accessibility'
import { resetAssistantSettings } from './support/assistant'
import { createAuthenticatedProject } from './support/session'

type Reply = string | { readonly name: string; readonly arguments: object }

const ovenVersions = [
    ['Sober', 'The first batch is ready at seven, every morning.'],
    ['Deadpan', 'We tried sleeping in. The dough did not. Come at seven.'],
    ['Story', 'A neighbor knocked before dawn for a warm loaf, so now the door opens at seven.'],
] as const

/** A model that says hello, keeps what it is told, then brings a finished post. */
async function companion() {
    let shownPost = false
    const server = createServer((request, response) => {
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer) => chunks.push(chunk))
        request.on('end', () => {
            const { messages = [] } = JSON.parse(Buffer.concat(chunks).toString()) as {
                messages?: { role: string; content: unknown }[]
            }
            const text = (content: unknown) =>
                typeof content === 'string' ? content : JSON.stringify(content)
            const last = text(messages.at(-1)?.content)
            const opened = messages.findLastIndex(({ role }) => role === 'user')
            const turn = text(messages[opened]?.content)
            const steps = messages.length - 1 - opened
            const draft = /Publications:\s*(?:\\n)?- ([\w-]+)/u.exec(last)?.[1]
            const reply = ((): Reply => {
                if (text(messages[0]?.content).startsWith('You keep the long-term memory')) {
                    // It cites the message that says it, among those it reads together.
                    const { messages: read } = JSON.parse(
                        /\{[\s\S]*\}/u.exec(
                            typeof messages.at(-1)?.content === 'string'
                                ? last
                                : (messages.at(-1)!.content as { text: string }[])[0]!.text
                        )![0]
                    ) as { messages: { m: number; text: string }[] }
                    return JSON.stringify({
                        changes: [
                            {
                                op: 'add',
                                kind: 'preference',
                                project: null,
                                text: 'No exclamation marks in the posts.',
                                m: read.find(({ text: said }) => said.includes('exclamation'))?.m,
                                quote: 'no exclamation marks',
                            },
                        ],
                    })
                }
                // Both texts of a trial: only the second request knows the method.
                if (text(messages[0]?.content).startsWith('You write one post for'))
                    return text(messages[0]?.content).includes('goes about its posts')
                        ? 'We tried sleeping in. The bread did not.'
                        : 'The bakery now opens at seven.'
                if (turn.includes('They have just created you'))
                    return 'Hello, I am Mo. Who is the bakery for?'
                if (turn.includes('For the neighbors')) return 'They will smell it first.'
                if (turn.includes('Remind me'))
                    return steps === 0
                        ? {
                              name: 'remind',
                              arguments: { what: 'Light the oven', in_minutes: 90 },
                          }
                        : 'In an hour and a half.'
                if (turn.includes('no exclamation marks'))
                    return steps === 0
                        ? { name: 'remember', arguments: { what: 'No exclamation marks' } }
                        : '[seen]'
                const project = /(E2E project \w+)/u.exec(
                    messages.map(({ content }) => text(content)).join('\n')
                )?.[1]
                if (turn.includes('Show me the post')) {
                    if (steps === 0)
                        return { name: 'list_publications', arguments: { project, state: 'draft' } }
                    if (steps === 2) return { name: 'open_tools', arguments: { subject: 'shows' } }
                    if (steps > 2 && !shownPost) {
                        shownPost = true
                        return {
                            name: 'show_post_preview',
                            arguments: {
                                project,
                                publication: /([\w-]{36}) \|/u.exec(
                                    messages.map(({ content }) => text(content)).join('\n')
                                )?.[1],
                            },
                        }
                    }
                    return 'Here it is.'
                }
                if (turn.includes('Make me a bot'))
                    return steps === 0
                        ? {
                              name: 'create_bot',
                              arguments: { name: 'Lou', purpose: 'The comments' },
                          }
                        : 'Lou would read them first.'
                if (turn.includes('private repository'))
                    return steps === 0
                        ? { name: 'open_tools', arguments: { subject: 'sources' } }
                        : steps === 2
                          ? {
                                name: 'ask_connection',
                                arguments: { project, what: 'github', repository: 'bakery/oven' },
                            }
                          : 'The card takes the key.'
                if (turn.includes('is connected')) return 'I can read it now.'
                if (turn.includes('Where does the wind sensor go'))
                    return steps === 0
                        ? { name: 'search_sources', arguments: { query: 'wind sensor' } }
                        : last.includes('marked W')
                          ? 'In the port marked W.'
                          : 'I do not know.'
                if (turn.includes('We open at seven'))
                    return steps === 0
                        ? {
                              name: 'use_method',
                              arguments: {
                                  project,
                                  method: 'neighborhood_shop',
                                  subject: 'The new hours',
                                  facts: ['We open at seven now'],
                              },
                          }
                        : 'You are a shop, so this one may suit you.'
                if (turn.includes('Several ways, no channel'))
                    return steps === 0
                        ? {
                              name: 'propose_versions',
                              arguments: {
                                  project,
                                  subject: 'The first batch',
                                  news: 'The first batch',
                                  versions: ovenVersions.map(([name, words]) => ({
                                      tells: name,
                                      name,
                                      text: words,
                                  })),
                              },
                          }
                        : 'Take one, or tell me what to change.'
                if (turn.includes('Several ways'))
                    return steps === 0
                        ? {
                              name: 'propose_versions',
                              arguments: {
                                  project,
                                  subject: 'The first batch',
                                  channels: ['Bakery blog'],
                                  news: 'The first batch',
                                  versions: ovenVersions.map(([name, words]) => ({
                                      tells: name,
                                      name,
                                      text: words,
                                  })),
                              },
                          }
                        : 'Take one, or tell me what to change.'
                // The second one asks for nothing: only the leave of the bot lets it act.
                if (turn.includes('Bring a post') || turn.includes('What about the oven')) {
                    if (steps === 0)
                        return {
                            name: 'create_draft',
                            arguments: {
                                project: /Project (E2E project \w+)/u.exec(
                                    messages.map(({ content }) => text(content)).join('\n')
                                )?.[1],
                                channels: ['Bakery blog'],
                                text: 'The oven is on',
                            },
                        }
                    if (draft !== undefined)
                        return {
                            name: 'schedule_publications',
                            arguments: {
                                project: /Project (E2E project \w+)/u.exec(
                                    messages.map(({ content }) => text(content)).join('\n')
                                )?.[1],
                                publications: [draft],
                                time: '2040-01-05 18:00',
                            },
                        }
                    return 'Neighbors ask when the bread is ready.'
                }
                return 'I am here.'
            })()
            const delta =
                typeof reply === 'string'
                    ? { content: reply }
                    : {
                          tool_calls: [
                              {
                                  index: 0,
                                  id: `call_${messages.length}`,
                                  type: 'function',
                                  function: {
                                      name: reply.name,
                                      arguments: JSON.stringify(reply.arguments),
                                  },
                              },
                          ],
                      }
            const chunk = (choice: object) =>
                `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'x', choices: [{ index: 0, ...choice }] })}\n\n`
            response.writeHead(200, { 'content-type': 'text/event-stream' })
            response.end(
                chunk({ delta: { role: 'assistant', ...delta } }) +
                    chunk({
                        delta: {},
                        finish_reason: typeof reply === 'string' ? 'stop' : 'tool_calls',
                    }) +
                    'data: [DONE]\n\n'
            )
        })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    return {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        close: () => {
            server.closeAllConnections()
            server.close()
        },
    }
}

async function audit(page: Page, part = 'body') {
    const { violations } = await new AxeBuilder({ page }).include(part).analyze()
    expect(
        violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target).join(' ')}`)
    ).toEqual([])
}

/** The Assistant answering from the stand-in, for whoever is signed in here. */
async function prepareAssistant(page: Page, modelUrl: string) {
    const headers = { origin: process.env.POSTDOT_E2E_ORIGIN! }
    const created = await page.request.post('/api/settings/assistant/connections', {
        headers,
        data: {
            provider: 'openai-compatible',
            label: 'Stand-in',
            baseUrl: modelUrl,
            enabled: true,
            models: [{ id: 'stand-in' }],
            // As the models people use: an unknown one counts as small, and a bot is soon summarized.
            contextWindow: 128_000,
            defaultModel: 'stand-in',
        },
    })
    const { connection } = (await created.json()) as { connection: { id: string } }
    const current = await (await page.request.get('/api/settings/assistant')).json()
    const { entryCount: _entryCount, ...memory } = current.memory
    const saved = await page.request.put('/api/settings/assistant', {
        headers,
        data: {
            enabled: true,
            // Whatever another scenario chose.
            memory: { ...memory, enabled: true },
            defaultConnectionId: connection.id,
            defaultModel: 'stand-in',
            limits: { maxRunning: 2, maxTurns: 8, answerTimeoutSeconds: 30, retentionDays: 30 },
        },
    })
    expect(saved.ok()).toBe(true)
    return headers
}

/** A project with one channel, and the Assistant answering from the stand-in. */
async function prepare(page: Page, modelUrl: string) {
    const { projectId } = await createAuthenticatedProject(page)
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Bakery blog', profile: 'manual-message' },
    })
    expect(channel.status()).toBe(201)
    // How it speaks is known: a post is one draft, and versions come when asked for.
    const tone = await page.request.post(`/api/projects/${projectId}/guidelines`, {
        headers: { origin: process.env.POSTDOT_E2E_ORIGIN! },
        data: { topic: 'tone', statement: 'Plain words.' },
    })
    expect(tone.status()).toBe(201)
    const headers = await prepareAssistant(page, modelUrl)
    return { projectId, headers, channelId: (await channel.json()).channel.id as string }
}

async function removeBots(page: Page, headers: Record<string, string>) {
    const dots = await page.request.get('/api/assistant/dots')
    if (dots.ok())
        for (const { id } of ((await dots.json()) as { dots: { id: string }[] }).dots)
            await page.request.delete(`/api/assistant/dots/${id}`, { headers })
    await resetAssistantSettings(page)
}

const named = (message: string, name = 'Mo') => message.replace('{name}', name)

test('a source is added, read, declared ours, removed and taken back', async ({ page }) => {
    test.setTimeout(90_000)
    const model = await companion()
    const { projectId, headers } = await prepare(page, model.url)
    try {
        await page.goto(`/dashboard/projects/${projectId}/sources`)
        const address = page.getByRole('textbox', { name: en.source_address_label })
        await address.fill('github.com/bakery/oven')
        await expect(
            page.getByText(en.source_repository_label.replace('{service}', 'GitHub'))
        ).toBeVisible()
        await address.fill('')
        await page.getByLabel(en.source_file_label).setInputFiles({
            name: 'manual.md',
            mimeType: 'text/markdown',
            buffer: Buffer.from('# Manual\nThe wind sensor goes in the port marked W.'),
        })
        const row = page.locator('[data-source]').filter({ hasText: 'manual.md' })
        await expect(row).toHaveAttribute('data-state', 'ready')
        await audit(page, 'main')

        // A bot that may act alone reads it, says where the answer comes from, and goes on.
        const made = await page.request.post('/api/assistant/dots', {
            headers,
            data: { name: 'Mo', face: 'moss', projects: [projectId], level: 'alone' },
        })
        const { id } = (await made.json()) as { id: string }
        await page.goto(`/dashboard/bots/${id}`)
        const log = page.getByRole('log', { name: 'Mo' })
        const composer = page.getByRole('textbox', { name: named(en.dot_write_label) })
        const write = async (text: string) => {
            await composer.fill(text)
            await composer.press('Enter')
        }
        await expect(log).toContainText('Who is the bakery for?')
        await write('Where does the wind sensor go?')
        await expect(log).toContainText('In the port marked W.')
        await log.getByRole('button', { name: 'manual.md' }).click()
        await expect(log.locator('q')).toHaveText('The wind sensor goes in the port marked W.')
        await write('What about the oven')
        const states = async () => {
            const listed = await page.request.get(`/api/projects/${projectId}/publications`)
            const { publications } = (await listed.json()) as { publications: { state: string }[] }
            return publications.map(({ state }) => state).toSorted()
        }
        await expect.poll(states, { timeout: 15_000 }).toEqual(['scheduled'])
        await expect(log).toContainText('Neighbors ask when the bread is ready.')
        await audit(page)

        // Theirs, then removed in one gesture, and brought back as it was.
        await page.goto(`/dashboard/projects/${projectId}/sources`)
        await row.getByRole('link').first().click()
        const ours = page.getByRole('switch', { name: en.source_ours_label })
        await ours.click()
        await expect(ours).toBeChecked()
        await page.goto(`/dashboard/projects/${projectId}/sources`)
        await row.getByRole('button').click()
        await page.getByRole('menuitem', { name: en.common_remove }).click()
        await expect(row).toHaveCount(0)
        const listed = async () =>
            (
                (await (await page.request.get(`/api/projects/${projectId}/sources`)).json()) as {
                    sources: { ours: boolean }[]
                }
            ).sources
        expect(await listed()).toEqual([])
        await page.getByRole('button', { name: en.common_undo }).click()
        await expect(row).toHaveAttribute('data-state', 'ready')
        expect(await listed()).toMatchObject([{ ours: true }])
        await page.reload()
        await expect(row).toBeVisible()
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('a dot is created, speaks first, brings a post, remembers, pauses and goes', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const model = await companion()
    const { projectId, headers } = await prepare(page, model.url)
    try {
        // From the project, with the keyboard alone until the dot has spoken.
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(`/dashboard/projects/${projectId}/overview`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).first().focus()
        await page.keyboard.press('Enter')
        await page.getByRole('link', { name: 'New bot' }).focus()
        await page.keyboard.press('Enter')
        await page.getByRole('textbox', { name: en.dot_name_label }).fill('Mo')
        // How far it may go is asked, never chosen for the person.
        await page.getByRole('textbox', { name: en.dot_name_label }).press('Enter')
        await expect(page.getByRole('alert')).toHaveText(en.dot_freedom_missing_label)
        const asksFirst = page.getByRole('button', { name: en.dot_freedom_essential_label })
        await expect(asksFirst).toHaveAttribute('aria-pressed', 'false')
        await asksFirst.focus()
        await page.keyboard.press('Space')
        await expect(asksFirst).toHaveAttribute('aria-pressed', 'true')
        await audit(page)
        await page.getByRole('textbox', { name: en.dot_name_label }).press('Enter')
        const log = page.getByRole('log', { name: 'Mo' })
        await expect(log).toContainText('Who is the bakery for?')
        const composer = page.getByRole('textbox', { name: named(en.dot_write_label) })
        const write = async (text: string) => {
            await composer.fill(text)
            await composer.press('Enter')
        }

        // Something to know calls for no message: what was kept of it says that it was heard.
        await write('For the neighbors')
        await expect(log).toContainText('They will smell it first.')
        await write('Please, no exclamation marks')
        await expect(
            log.getByRole('link', {
                name: en.dot_kept_label.replace('{what}', 'No exclamation marks in the posts.'),
            })
        ).toBeVisible()
        await expect(log).not.toContainText('[seen]')

        // A finished post waits with its real text, and leaves when the person agrees.
        await write('Bring a post')
        const card = page.locator('[data-dot-card]')
        await expect(card).toContainText('The oven is on')
        await expect(card).toContainText('Bakery blog')
        await expect(log).toContainText('Neighbors ask when the bread is ready.')
        await expect(card).toContainText(en.dot_card_unplanned_label)
        await audit(page)
        await card.getByRole('button', { name: en.dot_card_schedule_button }).click()
        await expect(card).toHaveAttribute('data-state', 'done')
        const listed = await page.request.get(`/api/projects/${projectId}/publications`)
        const { publications } = (await listed.json()) as { publications: { state: string }[] }
        expect(publications.map(({ state }) => state)).toEqual(['scheduled'])

        // What it kept leads to the message that says it, and is corrected in place.
        await page.getByRole('link', { name: named(en.dot_page_label) }).click()
        const kept = page.getByRole('listitem').filter({ hasText: 'exclamation' })
        await expect(kept).toContainText('No exclamation marks in the posts.')
        await kept.getByRole('button', { name: en.dot_memory_menu_label }).click()
        await page.getByRole('menuitem', { name: en.dot_memory_correct_button }).click()
        const fact = page.getByRole('textbox', { name: en.dot_memory_fact_label })
        await fact.fill('At most one exclamation mark in a post.')
        await fact.press('Enter')
        await expect(kept).toContainText('At most one exclamation mark in a post.')

        // How much it proposes is chosen here, and is still so after a reload.
        const rarely = page
            .getByRole('group', { name: en.dot_initiative_label })
            .getByRole('button', { name: en.dot_initiative_little_label })
        await rarely.click()
        await expect(page.getByText(en.dot_initiative_little_note)).toBeVisible()
        await page.reload()
        await expect(rarely).toHaveAttribute('aria-pressed', 'true')
        await audit(page)

        await page.getByRole('button', { name: en.dot_pause_button }).click()
        await expect(page.getByRole('button', { name: en.dot_resume_button })).toBeVisible()
        await page.getByRole('link', { name: en.dot_back_label }).click()
        await expect(page.getByText(named(en.dot_paused_message))).toBeVisible()
        // The conversation is whole after a reload, and the dot still answers.
        await page.reload()
        await expect(log).toContainText('Who is the bakery for?')
        await write('Are you there?')
        await expect(log).toContainText('I am here.')

        await page.getByRole('button', { name: named(en.dot_menu_label) }).click()
        await page.getByRole('menuitem', { name: named(en.dot_remove_button) }).click()
        await page
            .getByRole('dialog')
            .getByRole('button', { name: named(en.dot_remove_button) })
            .click()
        await expect(page).toHaveURL(/\/dashboard\/bots\/new$/u)
        const left = await page.request.get('/api/assistant/dots')
        expect(((await left.json()) as { dots: unknown[] }).dots).toEqual([])
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('one version is taken among several, replaced, planned, and still there afterwards', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const model = await companion()
    const { projectId, headers } = await prepare(page, model.url)
    const publications = async () => {
        const listed = await page.request.get(`/api/projects/${projectId}/publications`)
        return ((await listed.json()) as { publications: { state: string }[] }).publications.map(
            ({ state }) => state
        )
    }
    try {
        const made = await page.request.post('/api/assistant/dots', {
            headers,
            data: { name: 'Mo', face: 'moss', projects: [projectId] },
        })
        const { id } = (await made.json()) as { id: string }
        await page.goto(`/dashboard/bots/${id}`)
        await expect(page.getByRole('log', { name: 'Mo' })).toContainText('Who is the bakery for?')
        const composer = page.getByRole('textbox', { name: named(en.dot_write_label) })
        await composer.fill('Several ways to say it?')
        await composer.press('Enter')
        const versions = page.getByRole('region', {
            name: en.versions_list_label.replace('{subject}', 'The first batch'),
        })
        await expect(versions.getByRole('listitem')).toHaveCount(3)
        await audit(page)
        expect(await publications()).toEqual([])

        await versions
            .getByRole('listitem')
            .filter({ hasText: 'We tried sleeping in' })
            .getByRole('button', { name: en.versions_take_button })
            .click()
        await expect(versions).toHaveAttribute('data-post-versions', 'taken')
        expect(await publications()).toEqual(['draft'])

        // Another one takes its place, on a narrow screen too.
        await page.setViewportSize({ width: 390, height: 844 })
        await versions.getByRole('button', { name: /^Deadpan, / }).click()
        await versions.getByRole('button', { name: /Sober/ }).click()
        await versions.getByRole('button', { name: en.versions_take_instead_button }).click()
        await expect(versions.getByRole('button', { name: /^Sober, / })).toBeVisible()
        await audit(page)
        await versions.getByRole('button', { name: en.dot_card_schedule_button }).click()
        await expect(versions).toHaveAttribute('data-post-versions', 'planned')
        expect(await publications()).toEqual(['scheduled'])

        await page.reload()
        await expect(versions).toContainText('The first batch is ready at seven')
        await expect(versions).toHaveAttribute('data-post-versions', 'planned')
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('a version taken without a channel is kept here, leads to the channels, then plans on a press', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const model = await companion()
    const { projectId } = await createAuthenticatedProject(page)
    const headers = await prepareAssistant(page, model.url)
    try {
        const made = await page.request.post('/api/assistant/dots', {
            headers,
            data: { name: 'Mo', face: 'moss', projects: [projectId] },
        })
        const { id } = (await made.json()) as { id: string }
        await page.goto(`/dashboard/bots/${id}`)
        await expect(page.getByRole('log', { name: 'Mo' })).toContainText(
            'Who is the bakery for?',
            {
                timeout: 30_000,
            }
        )
        const composer = page.getByRole('textbox', { name: named(en.dot_write_label) })
        await composer.fill('Several ways, no channel yet')
        await composer.press('Enter')
        const versions = page.getByRole('region', {
            name: en.versions_list_label.replace('{subject}', 'The first batch'),
        })
        await expect(versions.getByRole('listitem')).toHaveCount(3)
        await versions
            .getByRole('listitem')
            .filter({ hasText: 'We tried sleeping in' })
            .getByRole('button', { name: en.versions_take_button })
            .click()
        await expect(versions).toHaveAttribute('data-post-versions', 'taken')
        await expect(versions).toContainText(en.versions_no_channel_label)
        const addChannel = versions.getByRole('link', { name: en.channel_add })
        await expect(addChannel).toBeVisible()
        await addChannel.click()
        await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/channels`, 'u'))
        await page.getByRole('button', { name: en.channel_add, exact: true }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByRole('radio', { name: en.channel_manual_profile, exact: true }).click()
        await dialog.getByLabel(en.channel_name).fill('Bakery blog')
        await dialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
        await expect(dialog).toHaveCount(0)
        // A second channel, archived before the press: it stays out of the placement.
        const old = await page.request.post(`/api/projects/${projectId}/channels`, {
            headers,
            data: { name: 'Old blog', profile: 'manual-message' },
        })
        expect(old.status()).toBe(201)
        const oldChannel = ((await old.json()) as { channel: { id: string; revision: number } })
            .channel
        const archived = await page.request.post(
            `/api/projects/${projectId}/channels/${oldChannel.id}/archive`,
            { headers, data: { expectedRevision: oldChannel.revision } }
        )
        expect(archived.status()).toBe(200)
        await page.goBack()
        // Seen, not yet placed: the schedule press is what places it, on active channels only.
        const schedule = versions.getByRole('button', { name: en.dot_card_schedule_button })
        await expect(schedule).toBeVisible()
        await expect(versions).toContainText(en.dot_card_unplanned_label)
        await expect(versions.getByRole('link', { name: en.channel_add })).toHaveCount(0)
        await expect(versions).not.toContainText('Bakery blog')
        await schedule.click()
        await expect(versions).toContainText('Bakery blog')
        await expect(versions).not.toContainText('Old blog')
        await expect(schedule).toBeVisible()
        await schedule.click()
        await expect(versions).toHaveAttribute('data-post-versions', 'planned')
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('a method is chosen between two posts, corrected on the page, and removed', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const model = await companion()
    const { projectId, headers } = await prepare(page, model.url)
    try {
        const made = await page.request.post('/api/assistant/dots', {
            headers,
            data: { name: 'Mo', face: 'moss', projects: [projectId] },
        })
        const { id } = (await made.json()) as { id: string }
        await page.goto(`/dashboard/bots/${id}`)
        await expect(page.getByRole('log', { name: 'Mo' })).toContainText('Who is the bakery for?')
        const composer = page.getByRole('textbox', { name: named(en.dot_write_label) })
        await composer.fill('We open at seven now. A post?')
        await composer.press('Enter')
        const keep = page.getByRole('button', { name: en.method_keep_button })
        await expect(keep).toBeVisible()
        await expect(
            page.getByRole('region', { name: en.method_without_label, exact: true })
        ).toContainText('opens at seven')
        await audit(page)

        // The post goes on with the text of the method they keep.
        await keep.click()
        const post = page.locator('[data-post-versions="taken"]')
        await expect(post).toContainText('The bread did not')
        await page.getByRole('link', { name: en.common_view, exact: true }).first().click()
        const lines = page.getByRole('region', { name: en.method_lines_title })
        await expect(lines.getByRole('listitem')).toHaveCount(6)

        // An address kept from before leads to the page where both questions are.
        await page.goto(`/dashboard/projects/${projectId}/sources`)
        await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/bots$`, 'u'))
        const writing = page.getByRole('region', { name: en.project_bots_write_title })
        await expect(writing.getByRole('listitem')).toHaveCount(2)
        await audit(page)
        await writing.getByRole('link', { name: 'Neighborhood shop' }).click()
        await page.getByRole('button', { name: en.voice_correct_button }).click()
        await page.getByRole('button', { name: /^Talk as across the counter/u }).click()
        await page
            .getByRole('textbox', { name: en.method_line_label.replace('{number}', '3') })
            .fill('Talk as to a neighbor.')
        await page.getByRole('button', { name: en.common_save, exact: true }).click()
        await expect(lines).toContainText('Talk as to a neighbor.')
        await page.getByRole('button', { name: en.common_remove, exact: true }).click()
        await expect(writing.getByRole('listitem')).toHaveCount(1)
        await page.getByRole('button', { name: en.common_undo, exact: true }).click()
        await expect(writing.getByRole('link', { name: 'Neighborhood shop' })).toBeVisible()
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('a refused draft goes away and can be taken back, and a reminder is on its page', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const model = await companion()
    const { projectId, headers } = await prepare(page, model.url)
    const drafts = async () => {
        const listed = await page.request.get(`/api/projects/${projectId}/publications`)
        const { publications } = (await listed.json()) as { publications: { state: string }[] }
        return publications.map(({ state }) => state)
    }
    try {
        const made = await page.request.post('/api/assistant/dots', {
            headers,
            data: { name: 'Mo', face: 'moss', projects: [projectId] },
        })
        const { id } = (await made.json()) as { id: string }
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto(`/dashboard/bots/${id}`)
        const log = page.getByRole('log', { name: 'Mo' })
        await expect(log).toContainText('Who is the bakery for?')
        const composer = page.getByRole('textbox', { name: named(en.dot_write_label) })
        await composer.fill('Bring a post')
        await composer.press('Enter')
        const card = page.locator('[data-dot-card]')
        await expect(card).toContainText('The oven is on')
        await card.getByRole('button', { name: en.assistant_decline }).click()
        await card.getByRole('button', { name: en.assistant_decline }).click()
        await expect(card).toHaveAttribute('data-state', 'refused')
        expect(await drafts()).toEqual([])
        await audit(page)
        await card.getByRole('button', { name: en.dot_card_back_button }).click()
        await expect(page).toHaveURL(/\/publications\//u)
        expect(await drafts()).toEqual(['draft'])

        await page.goto(`/dashboard/bots/${id}`)
        await composer.fill('Remind me in 90 minutes to light the oven')
        await composer.press('Enter')
        await expect(log).toContainText('In an hour and a half.')
        await page.goto(`/dashboard/bots/${id}/about`)
        await expect(
            page
                .getByRole('region', { name: en.dot_memory_title })
                .getByRole('link', { name: /1 guideline/i })
        ).toBeVisible()
        await expect(page.getByText('Light the oven')).toBeVisible()
        await expect(page.getByText(en.dot_reminder_label)).toBeVisible()
        await audit(page)
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('what a bot shows opens beside the conversation, and on a phone leads back to it', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const model = await companion()
    const { projectId, headers, channelId } = await prepare(page, model.url)
    const post = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'The oven is on' }, media: [] },
            publications: [{ channelId, deliveryMode: 'manual' }],
        },
    })
    expect(post.status()).toBe(201)
    try {
        const made = await page.request.post('/api/assistant/dots', {
            headers,
            data: { name: 'Mo', face: 'moss', projects: [projectId] },
        })
        const { id } = (await made.json()) as { id: string }
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(`/dashboard/bots/${id}`)
        const log = page.getByRole('log', { name: 'Mo' })
        await expect(log).toContainText('Who is the bakery for?')
        const composer = page.getByRole('textbox', { name: named(en.dot_write_label) })
        await composer.fill('Show me the post')
        await composer.press('Enter')

        // Drawn in the conversation, then its page beside it.
        const shown = log.locator('[data-assistant-block="post-preview"]')
        await expect(shown).toContainText('The oven is on')
        await expect(log).toContainText('Here it is.')
        await composer.fill('Not sent yet')
        await shown.getByRole('button', { name: en.assistant_open_beside }).click()
        await expect(page).toHaveURL(/\/posts\//u)
        await expect(page.locator('#assistant-studio-page')).toBeVisible()
        await expect(log).toBeVisible()
        await expect(log).toContainText('Here it is.')
        await expect(composer).toHaveText('Not sent yet')
        await audit(page, '#assistant-conversation-pane')
        await page.getByRole('button', { name: en.assistant_close_page }).click()
        await expect(page).toHaveURL(new RegExp(`/dashboard/bots/${id}$`, 'u'))
        await expect(page.locator('#assistant-studio-page')).toBeHidden()

        // On a narrow screen the page takes the place, with the way back.
        await page.setViewportSize({ width: 390, height: 844 })
        await shown.getByRole('button', { name: en.assistant_open_page }).click()
        await expect(page).toHaveURL(/\/posts\//u)
        await expect(log).toBeHidden()
        await page.getByRole('button', { name: en.assistant_back_to_conversation }).click()
        await expect(shown).toBeInViewport()

        // Leaving is leaving: the project comes back alone.
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.getByRole('button', { name: en.release_studio, exact: true }).first().click()
        await expect(log).toHaveCount(0)
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('a bot proposed in the Assistant is changed on its card, created, and one press away', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const model = await companion()
    const { projectId, headers } = await prepare(page, model.url)
    try {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(`/dashboard/projects/${projectId}/overview`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).first().click()
        const composer = page.locator('[data-assistant-composer]').getByRole('textbox')
        await composer.fill('Make me a bot for the comments')
        await composer.press('Enter')
        const card = page.locator('[data-bot-card]')
        await expect(card).toContainText('The comments')
        await audit(page)
        await card.getByRole('button', { name: en.common_edit }).click()
        await card.getByRole('textbox', { name: en.dot_name_label }).fill('Mina')
        await audit(page)
        await card.getByRole('button', { name: named(en.dot_create_button, 'Mina') }).click()
        // It joins the others at once, on a project page too, and waits there with its first words.
        await expect(
            page.getByRole('link', { name: `Mina ${en.dot_state_unread_label}` })
        ).toBeVisible()
        await page.getByRole('link', { name: named(en.dot_open_button, 'Mina') }).click()
        await expect(page.getByRole('log', { name: 'Mina' })).toContainText('Hello')
        await page.getByRole('link', { name: named(en.dot_page_label, 'Mina') }).click()
        await expect(page.getByText('The comments', { exact: true })).toBeVisible()
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('old words are found in a long conversation, and what is new is marked', async ({ page }) => {
    test.setTimeout(90_000)
    const model = await companion()
    const { projectId, headers } = await prepare(page, model.url)
    try {
        const made = await page.request.post('/api/assistant/dots', {
            headers,
            data: { name: 'Mo', face: 'moss', projects: [projectId] },
        })
        const { id } = (await made.json()) as { id: string }
        const say = async (text: string) => {
            const sent = await page.request.post(`/api/assistant/dots/${id}/messages`, {
                headers,
                data: { text },
            })
            expect(sent.ok()).toBe(true)
            return ((await sent.json()) as { lineId: number }).lineId
        }
        const first = await say('The Café Noir is for Sundays')
        let last = first
        // More than a page of the conversation lies between the two.
        for (let index = 0; index < 60; index++) last = await say(`Tray ${index} is out`)
        await say('No Café Noir today')
        const quiet = async () => {
            const bot = await (await page.request.get(`/api/assistant/dots/${id}`)).json()
            return bot.working === null && bot.seenLineId > last
        }
        await expect.poll(quiet, { timeout: 30_000 }).toBe(true)
        // They read all of it already: the conversation opens at its end.
        await page.request.post(`/api/assistant/dots/${id}/read`, {
            headers,
            data: { lineId: 10_000 },
        })
        await page.goto(`/dashboard/bots/${id}`)
        const log = page.getByRole('log', { name: 'Mo' })
        await expect(log).toContainText('No Café Noir today')
        await expect(log).not.toContainText('for Sundays')

        await page.keyboard.press('Control+f')
        const bar = page.getByRole('search', { name: en.dot_find_label })
        const field = bar.getByRole('textbox')
        await expect(field).toBeFocused()
        await field.fill('cafe noir')
        await expect(bar.getByRole('status')).toHaveText('1 of 2')
        await field.press('Enter')
        await expect(bar.getByRole('status')).toHaveText('2 of 2')
        const found = page.locator(`[data-line="${first}"]`)
        await expect(found).toBeInViewport()
        await expect(field).toBeFocused()
        const painted = () =>
            page.evaluate(() =>
                [...(CSS.highlights.get('postdot-found-here') ?? [])].map(range => range.toString())
            )
        await expect.poll(painted).toEqual(['Café Noir'])
        await audit(page)
        await field.fill('croissant')
        await expect(bar.getByRole('status')).toHaveText(en.search_empty)
        await expect.poll(painted).toEqual([])

        // A day leads to the first thing said on it.
        await bar.getByRole('button', { name: en.calendar_go_to_date }).click()
        const calendar = page.getByRole('dialog', { name: en.calendar_go_to_date })
        await calendar.locator('[data-today="true"] button').click()
        await expect(calendar).toHaveCount(0)
        await expect(log.locator('[data-day]')).toBeInViewport()
        await field.press('Escape')
        await expect(bar).toHaveCount(0)

        // What can be done with a message comes under it, without moving anything.
        await found.hover()
        const erase = found.getByRole('button', { name: en.common_clear })
        await expect(erase.locator('..')).toHaveCSS('opacity', '1')
        await erase.click()
        await page
            .getByRole('dialog', { name: en.dot_erase_title })
            .getByRole('button', { name: en.common_clear })
            .click()
        await expect(found).toHaveCount(0)

        // They come back after the bot wrote: a line says where the new messages start.
        await page.goto('/dashboard')
        await say('For the neighbors')
        await expect
            .poll(async () => {
                const bot = await (await page.request.get(`/api/assistant/dots/${id}`)).json()
                return bot.unread?.text
            })
            .toContain('They will smell it first.')
        await page.goto(`/dashboard/bots/${id}`)
        const mark = log.getByRole('separator')
        await expect(mark).toHaveText(en.dot_unread_label)
        await expect(mark).toBeInViewport()
        await expect(
            mark.locator('xpath=following-sibling::li').filter({ hasText: 'smell it first' })
        ).toBeVisible()
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

// A browser holds six connections to a site over plain HTTP, all its tabs together.
test('a bot opens in many tabs, and a tab seen again has what was said meanwhile', async ({
    page,
    context,
}) => {
    test.setTimeout(60_000)
    const model = await companion()
    const { projectId, headers } = await prepare(page, model.url)
    /** Playwright shows every tab: this one goes behind another, or comes back. */
    const show = (tab: Page, state: 'hidden' | 'visible') =>
        tab.evaluate(value => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value })
            document.dispatchEvent(new Event('visibilitychange'))
        }, state)
    try {
        const made = await page.request.post('/api/assistant/dots', {
            headers,
            data: { name: 'Mo', face: 'moss', projects: [projectId] },
        })
        const { id } = (await made.json()) as { id: string }
        const tabs: Page[] = []
        for (let index = 0; index < 6; index++) {
            const tab = await context.newPage()
            await tab.goto(`/dashboard/bots/${id}`)
            await expect(tab.getByRole('log', { name: 'Mo' })).toBeVisible({ timeout: 10_000 })
            await show(tab, 'hidden')
            // Longer than a tab out of sight keeps its conversation connected.
            await tab.waitForTimeout(3_300)
            tabs.push(tab)
        }
        const sent = await page.request.post(`/api/assistant/dots/${id}/messages`, {
            headers,
            data: { text: 'The oven is warm' },
        })
        expect(sent.ok()).toBe(true)
        await show(tabs[0]!, 'visible')
        await expect(tabs[0]!.getByRole('log', { name: 'Mo' })).toContainText('The oven is warm')
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('a read that never answers says to close tabs when many are open', async ({
    page,
    context,
}) => {
    test.setTimeout(60_000)
    const { projectId } = await createAuthenticatedProject(page)
    const address = `/dashboard/projects/${projectId}/bots`
    for (let index = 0; index < 3; index++) await (await context.newPage()).goto(address)
    await page.route('**/api/settings/google-drive', () => {})
    await page.goto(address)
    await page.getByRole('button', { name: 'Google Drive', exact: true }).click()
    const panel = page.getByRole('region', { name: 'Google Drive', exact: true })
    await expect(panel.getByRole('status')).toHaveText(en.common_loading)
    await expect(panel.getByRole('status')).toContainText('Postdot is open in 4 tabs', {
        timeout: 15_000,
    })
})

test('the selected project settings tab is in view on a narrow screen', async ({ page }) => {
    const { projectId } = await createAuthenticatedProject(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/dashboard/projects/${projectId}/activity`)
    const tabs = page.getByRole('navigation', { name: en.nav_project_configuration })
    await expect(tabs.getByRole('link', { name: en.project_settings_activity_tab })).toBeInViewport(
        { ratio: 1 }
    )
})

test('the empty Assistant offers the first bot on a narrow screen', async ({ page }) => {
    const model = await companion()
    const { projectId, headers } = await prepare(page, model.url)
    try {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto(`/dashboard/projects/${projectId}/overview`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).first().click()
        await page.getByRole('button', { name: en.nav_show_menu, exact: true }).click()
        await page.getByRole('button', { name: en.assistant_new_conversation, exact: true }).click()
        const log = page
            .getByRole('log')
            .filter({ has: page.getByRole('list', { name: en.assistant_suggestions_label }) })
        await expect(log).toBeVisible()
        await log.getByRole('link', { name: /new bot/i }).click()
        await expect(page).toHaveURL(/\/dashboard\/bots\/new$/u)
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('a private repository is connected on a card of the conversation', async ({ page }) => {
    test.setTimeout(60_000)
    const model = await companion()
    const { projectId, headers } = await prepare(page, model.url)
    const key = 'github_pat_typed_on_the_card'
    // GitHub itself is played here: what the page sends, and what it reads back.
    const sent: unknown[] = []
    let connected = false
    let source: Record<string, unknown> | null = null
    const services = `**/api/projects/${projectId}/services`
    await page.route(services, async route => {
        const answer = await route.fetch()
        const body = await answer.json()
        await route.fulfill({
            json: {
                ...body,
                connections: connected
                    ? [
                          {
                              id: 'held',
                              service: 'github',
                              connectedBy: 'me',
                              method: 'token',
                              account: 'bakery',
                              rights: null,
                              state: 'active',
                              expiresAt: null,
                          },
                      ]
                    : [],
            },
        })
    })
    await page.route(`${services}/github/token`, async route => {
        const body = route.request().postDataJSON() as { token: string }
        sent.push(body)
        if (body.token !== key)
            return route.fulfill({
                status: 400,
                json: { error: { code: 'invalid_token', message: 'Refused' } },
            })
        connected = true
        return route.fulfill({ json: { connectionId: 'held' } })
    })
    await page.route(`${services}/github/held/sources`, async route => {
        sent.push(route.request().postDataJSON())
        source = {
            id: 'oven',
            projectId,
            kind: 'repository',
            name: 'bakery/oven',
            autoNamed: false,
            address: 'https://github.com/bakery/oven',
            mediaAssetId: null,
            connectionId: 'held',
            state: 'ready',
            problem: null,
            failureReason: null,
            documentCount: 12,
            ours: false,
            lastReadAt: Date.now(),
            nextRefreshAt: null,
            createdAt: Date.now(),
        }
        await route.fulfill({ json: { sourceId: 'oven' } })
    })
    await page.route(`**/api/projects/${projectId}/sources`, async route => {
        const answer = await route.fetch()
        const body = await answer.json()
        await route.fulfill({ json: { ...body, sources: source === null ? [] : [source] } })
    })
    try {
        const made = await page.request.post('/api/assistant/dots', {
            headers,
            data: { name: 'Mo', face: 'moss', projects: [projectId] },
        })
        const { id } = (await made.json()) as { id: string }
        await page.goto(`/dashboard/bots/${id}`)
        const log = page.getByRole('log', { name: 'Mo' })
        await expect(log).toContainText('Who is the bakery for?')
        const composer = page.getByRole('textbox', { name: named(en.dot_write_label) })
        await composer.fill('Read my private repository')
        await composer.press('Enter')
        const card = log.getByRole('region', { name: 'GitHub, bakery/oven' })
        const field = card.getByLabel(en.service_key_label)
        const connect = card.getByRole('button', { name: 'Connect GitHub' })
        await expect(field).toHaveAttribute('type', 'password')
        await audit(page)

        await field.fill('wrong')
        await connect.click()
        await expect(card.getByRole('alert')).toHaveText(
            en.service_error_key_message.replace('{service}', 'GitHub')
        )
        await field.fill(key)
        await connect.click()
        // The repository that was asked for is added at once.
        await expect(card.getByRole('status')).toHaveText(
            en.connect_done_message.replace('{name}', 'bakery/oven')
        )
        expect(sent.slice(1)).toEqual([
            { shareWithProject: true, token: key },
            { repository: 'bakery/oven' },
        ])
        await expect(field).toHaveCount(0)
        const lines = await page.request.get(`/api/assistant/dots/${id}/lines`)
        expect(await lines.text()).not.toContain(key)
        await page.reload()
        await expect(card.getByRole('status')).toBeVisible()
        await audit(page)

        // In a conversation with the Assistant, the card says it there.
        connected = false
        source = null
        await page.goto(`/dashboard/projects/${projectId}/overview`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        // Another scenario may have left a conversation open.
        await page.getByRole('button', { name: en.assistant_new_conversation, exact: true }).click()
        const ask = page.getByRole('textbox', { name: en.assistant_placeholder })
        await ask.fill('Read my private repository')
        await ask.press('Enter')
        const other = page.getByRole('region', { name: 'GitHub, bakery/oven' })
        await other.getByLabel(en.service_key_label).fill(key)
        await other.getByRole('button', { name: 'Connect GitHub' }).click()
        await expect(page.getByText('I can read it now.')).toBeVisible()
        await expect(page.getByText('GitHub (bakery/oven) is connected.')).toHaveCount(1)
    } finally {
        await removeBots(page, headers)
        model.close()
    }
})

test('files are chosen at Google and added to what a project reads', async ({ page }) => {
    test.setTimeout(60_000)
    const { projectId } = await createAuthenticatedProject(page)
    const headers = { origin: process.env.POSTDOT_E2E_ORIGIN! }
    const settings = '/api/settings/google-drive'
    const panel = page.getByRole('region', { name: 'Google Drive', exact: true })
    const choose = panel.getByRole('button', { name: 'Connect Google Drive' })
    const me = (await (await page.request.get('/api/auth/get-session')).json()) as {
        user: { id: string }
    }
    // Google itself is played here: first it sends the person back with a refusal.
    let refuses = true
    let connected = false
    await page.context().route('https://accounts.google.com/**', async route => {
        const asked = new URL(route.request().url()).searchParams
        if (refuses)
            return route.fulfill({
                status: 302,
                headers: {
                    location: `${asked.get('redirect_uri')}?error=access_denied&state=${asked.get('state')}`,
                },
            })
        connected = true
        await route.fulfill({ contentType: 'text/html', body: '<title>Google</title>' })
    })
    await page.route(`**/api/projects/${projectId}/services`, async route => {
        const answer = await route.fetch()
        const body = await answer.json()
        await route.fulfill({
            json: {
                ...body,
                connections: connected
                    ? [
                          {
                              id: 'held',
                              service: 'google-drive',
                              connectedBy: me.user.id,
                              method: 'oauth',
                              account: 'Google Drive',
                              rights: null,
                              state: 'active',
                              expiresAt: 1,
                          },
                      ]
                    : [],
            },
        })
    })
    await page.route('**/services/google-drive/held/files', route =>
        route.fulfill({
            json: {
                files: ['Opening hours', 'Prices', 'Poster.png'].map(title => ({
                    id: title,
                    title,
                    address: `https://drive.google.com/open?id=${title}`,
                    problem: title === 'Poster.png' ? 'unsupported' : null,
                })),
            },
        })
    )
    const added: unknown[] = []
    await page.route('**/services/google-drive/held/sources', async route => {
        added.push(route.request().postDataJSON())
        await route.fulfill({ json: { sourceId: 'one' } })
    })
    // The server adds the chosen files on the return from Google: the list of
    // sources it answers with already holds Opening hours, with no press here.
    const openingSource = {
        id: 'src-opening',
        kind: 'page',
        name: 'Opening hours',
        address: 'https://drive.google.com/open?id=Opening hours',
        mediaAssetId: null,
        state: 'ready',
        failureReason: null,
        problem: null,
        connectionId: 'held',
        ours: false,
        lastReadAt: 1_800_000_000_000,
        nextRefreshAt: null,
        consecutiveFailures: 0,
        documentCount: 1,
        totalBytes: 120,
        createdAt: 1_800_000_000_000,
        updatedAt: 1_800_000_000_000,
    }
    await page.route(`**/api/projects/${projectId}/sources`, async route => {
        if (route.request().method() !== 'GET') return route.fallback()
        const answer = await route.fetch()
        const body = (await answer.json()) as { sources: unknown[] }
        await route.fulfill({ json: { ...body, sources: [...body.sources, openingSource] } })
    })
    try {
        await page.goto(`/dashboard/projects/${projectId}/bots`)
        await page.getByRole('button', { name: 'Google Drive', exact: true }).click()
        // The application is missing: an administrator makes it there.
        await expect(panel).toContainText('/api/services/google-drive/callback')
        await panel.getByLabel(en.provider_apps_client_id).fill('oven-client')
        const secret = panel.getByLabel(en.provider_apps_client_secret)
        await expect(secret).toHaveAttribute('type', 'password')
        await secret.fill('kept-on-the-server')
        await audit(page, 'main')
        await panel.getByRole('button', { name: en.common_save, exact: true }).click()
        await expect(choose).toBeVisible()
        expect(await (await page.request.get(settings)).text()).not.toContain('kept-on-the-server')

        // Refused at Google, the other tab says so on the page of the project.
        const [refused] = await Promise.all([page.waitForEvent('popup'), choose.click()])
        await expect(
            refused.getByRole('region', { name: 'Google Drive', exact: true }).getByRole('alert')
        ).toHaveText(en.service_refused_message.replace('{service}', 'Google Drive'))
        await refused.close()

        refuses = false
        // A browser that refuses the tab: the page gives the way to Google itself.
        await page.evaluate(() => {
            window.open = () => null
        })
        await panel
            .getByRole('button', {
                name: en.connect_open_again_button.replace('{provider}', 'Google'),
            })
            .click()
        await expect(panel.getByRole('status')).toHaveText(
            en.service_tab_blocked_message.replace('{service}', 'Google')
        )
        const way = panel.getByRole('link', {
            name: en.service_open_keys_button.replace('{service}', 'Google'),
        })
        await Promise.all([page.waitForEvent('popup'), way.click()])
        await expect(panel.getByText('Opening hours')).toBeVisible()
        // Opening hours arrived already added; Prices is the one file a press can still add.
        await expect(panel.getByText(en.service_added_label, { exact: true })).toBeVisible()
        await expect(panel.getByText(en.source_error_unsupported_message)).toBeVisible()
        await expect(
            panel.getByRole('button', { name: en.drive_add_all_button, exact: true })
        ).toHaveCount(0)
        await audit(page, 'main')
        await panel.getByRole('button', { name: `${en.common_add}, Prices` }).click()
        await expect.poll(() => added).toEqual([{ fileId: 'Prices' }])

        // The added file opens its reading copy inside Postdot, with no remote image.
        await page.route(`**/api/projects/${projectId}/sources/src-opening`, route =>
            route.fulfill({
                json: {
                    source: openingSource,
                    text: null,
                    documents: [
                        {
                            id: 'doc-opening',
                            path: 'opening',
                            address: openingSource.address,
                            title: 'Opening hours',
                            charCount: 96,
                            byteSize: 96,
                            updatedAt: 1_800_000_000_000,
                        },
                    ],
                },
            })
        )
        await page.route(
            `**/api/projects/${projectId}/sources/src-opening/documents/doc-opening`,
            route =>
                route.fulfill({
                    json: {
                        document: {
                            id: 'doc-opening',
                            path: 'opening',
                            address: openingSource.address,
                            title: 'Opening hours',
                            body: '# Opening hours\n\n![poster](https://evil.example/poster.png)\n\nUniqueBodyWord about winter hours.',
                            charCount: 96,
                            byteSize: 96,
                            updatedAt: 1_800_000_000_000,
                        },
                    },
                })
        )
        await page.goto(`/dashboard/projects/${projectId}/bots?source=src-opening`)
        await page
            .getByRole('button', {
                name: `${en.source_read_in_postdot_button}, Opening hours, Opening hours`,
            })
            .click()
        await expect(page.getByText('UniqueBodyWord about winter hours.')).toBeVisible()
        await expect(page.locator('img[src*="evil.example"]')).toHaveCount(0)
        await audit(page, 'main')
    } finally {
        await page.request.put(settings, { headers, data: { clientId: null, clientSecret: null } })
    }
})

test('Slack channels are chosen and added to what a project reads', async ({ page }) => {
    test.setTimeout(60_000)
    const { projectId, projectName } = await createAuthenticatedProject(page)
    const panel = page.getByRole('region', { name: 'Slack', exact: true })
    const me = (await (await page.request.get('/api/auth/get-session')).json()) as {
        user: { id: string }
    }
    // Slack itself is played here: the token answer, each page of channels and the
    // addition are invented; nothing leaves for slack.com.
    let connected = false
    let fresh = false
    const asked: string[] = []
    await page.route(`**/api/projects/${projectId}/services`, async route => {
        const answer = await route.fetch()
        const body = (await answer.json()) as { slack: { createUrl: string } }
        await route.fulfill({
            json: {
                ...body,
                slack: {
                    notice: '',
                    createUrl: 'https://api.slack.com/apps/created-for-postdot',
                },
                connections: connected
                    ? [
                          {
                              id: 'held',
                              service: 'slack',
                              connectedBy: me.user.id,
                              method: 'token',
                              account: 'Atelier',
                              rights: null,
                              state: 'active',
                              expiresAt: null,
                          },
                      ]
                    : [],
            },
        })
    })
    const tokens: unknown[] = []
    await page.route('**/services/slack/token', async route => {
        tokens.push(route.request().postDataJSON())
        connected = true
        await route.fulfill({ json: { connectionId: 'held' } })
    })
    await page.route('**/services/slack/held/channels*', async route => {
        const cursor = new URL(route.request().url()).searchParams.get('cursor')
        asked.push(cursor ?? '')
        if (fresh)
            return route.fulfill({
                json: {
                    channels: [{ id: 'C9', name: 'nouveau', private: false }],
                    nextCursor: null,
                },
            })
        if (cursor === null)
            return route.fulfill({
                json: {
                    channels: [
                        { id: 'C1', name: 'general', private: false },
                        { id: 'C2', name: 'atelier', private: true },
                    ],
                    nextCursor: 'page-2',
                },
            })
        return route.fulfill({
            json: {
                channels: [{ id: 'C3', name: 'planning', private: false }],
                nextCursor: null,
            },
        })
    })
    const added: unknown[] = []
    await page.route('**/services/slack/held/sources', async route => {
        added.push(route.request().postDataJSON())
        await route.fulfill({ json: { sourceId: 'one' } })
    })
    await page.goto(`/dashboard/projects/${projectId}/bots`)
    await page.getByRole('button', { name: 'Slack', exact: true }).click()
    // The application is created on Slack, filled in; then the key is pasted here.
    await expect(
        panel.getByRole('link', { name: en.slack_create_button, exact: true })
    ).toHaveAttribute('href', 'https://api.slack.com/apps/created-for-postdot')
    await expect(panel).toContainText(en.slack_create_message)
    const field = panel.getByLabel(en.service_key_label)
    await expect(field).toHaveAttribute('type', 'password')
    await field.fill('xoxb-invented-for-the-test')
    await panel
        .getByRole('button', {
            name: en.provider_connect_title.replace('{provider}', 'Slack'),
            exact: true,
        })
        .click()
    await expect
        .poll(() => tokens)
        .toEqual([{ shareWithProject: true, token: 'xoxb-invented-for-the-test' }])

    // The channels the bot was invited to, page after page.
    await expect(panel.getByText('#general')).toBeVisible()
    await expect(panel.getByText('#atelier')).toBeVisible()
    await expect(panel).toContainText(
        en.slack_channels_description.replace('{project}', projectName)
    )
    await panel.getByRole('button', { name: en.service_more_button, exact: true }).click()
    await expect(panel.getByText('#planning')).toBeVisible()
    await expect.poll(() => asked).toEqual(['', 'page-2'])
    await audit(page, 'main')

    // A channel invited since is found by looking again; its list starts over.
    await expect(panel).toContainText(en.slack_invite_message)
    fresh = true
    await panel.getByRole('button', { name: en.slack_look_again_button, exact: true }).click()
    await expect(panel.getByText('#nouveau')).toBeVisible()
    await expect.poll(() => asked).toEqual(['', 'page-2', ''])

    await panel.getByRole('button', { name: `${en.common_add}, #nouveau` }).click()
    await expect.poll(() => added).toEqual([{ channelId: 'C9' }])
})
