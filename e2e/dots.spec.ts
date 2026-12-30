import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { AxeBuilder } from './support/accessibility'
import { resetAssistantSettings } from './support/assistant'
import { createAuthenticatedProject } from './support/session'

type Reply = string | { readonly name: string; readonly arguments: object }

/** A model that says hello, keeps what it is told, then brings a finished post. */
async function companion() {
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
                if (text(messages[0]?.content).startsWith('You keep the long-term memory'))
                    return JSON.stringify({
                        changes: [
                            {
                                op: 'add',
                                kind: 'preference',
                                project: null,
                                text: 'No exclamation marks in the posts.',
                                m: 1,
                                quote: 'no exclamation marks',
                            },
                        ],
                    })
                if (turn.includes('They have just created you'))
                    return 'Hello, I am Mo. Who is the bakery for?'
                if (turn.includes('no exclamation marks'))
                    return steps === 0
                        ? { name: 'remember', arguments: { what: 'No exclamation marks' } }
                        : '[seen]'
                if (turn.includes('Bring a post')) {
                    if (steps === 0)
                        return {
                            name: 'create_draft',
                            arguments: {
                                project: /Project ([^\\\n]+)/u.exec(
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
                                project: /"?Project ([^\\\n]+)/u.exec(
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

async function audit(page: Page) {
    const { violations } = await new AxeBuilder({ page }).analyze()
    expect(
        violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target).join(' ')}`)
    ).toEqual([])
}

const named = (message: string, name = 'Mo') => message.replace('{name}', name)

test('a dot is created, speaks first, brings a post, remembers, pauses and goes', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const { projectId } = await createAuthenticatedProject(page)
    const headers = { origin: process.env.POSTDOT_E2E_ORIGIN! }
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Bakery blog', profile: 'manual-message' },
    })
    expect(channel.status()).toBe(201)
    const model = await companion()
    try {
        const created = await page.request.post('/api/settings/assistant/connections', {
            headers,
            data: {
                provider: 'openai-compatible',
                label: 'Stand-in',
                baseUrl: model.url,
                enabled: true,
                models: [{ id: 'stand-in' }],
                contextWindow: null,
                defaultModel: 'stand-in',
            },
        })
        const { connection } = (await created.json()) as { connection: { id: string } }
        const saved = await page.request.put('/api/settings/assistant', {
            headers,
            data: {
                enabled: true,
                defaultConnectionId: connection.id,
                defaultModel: 'stand-in',
                limits: { maxRunning: 2, maxTurns: 8, answerTimeoutSeconds: 30, retentionDays: 30 },
            },
        })
        expect(saved.ok()).toBe(true)

        // From the project, with the keyboard alone until the dot has spoken.
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(`/dashboard/projects/${projectId}/overview`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).first().focus()
        await page.keyboard.press('Enter')
        await page.getByRole('link', { name: en.dot_new_label }).focus()
        await page.keyboard.press('Enter')
        await page.getByRole('textbox', { name: en.dot_name_label }).fill('Mo')
        await expect(
            page.getByRole('button', { name: en.permission_level_essential_label })
        ).toHaveAttribute('aria-pressed', 'true')
        await audit(page)
        await page.getByRole('textbox', { name: en.dot_name_label }).press('Enter')
        const log = page.getByRole('log', { name: 'Mo' })
        await expect(log).toContainText('Who is the bakery for?')
        const composer = page.getByRole('textbox', { name: named(en.dot_write_label) })
        const write = async (text: string) => {
            await composer.fill(text)
            await composer.press('Enter')
        }

        // Something to know calls for no message: a sign says that it was read.
        await write('Please, no exclamation marks')
        await expect(page.getByText(en.dot_seen_label, { exact: true })).toBeVisible()
        await expect(log).not.toContainText('[seen]')

        // A finished post waits with its real text, and leaves when the person agrees.
        await write('Bring a post')
        const card = page.locator('[data-dot-card]')
        await expect(card).toContainText('The oven is on')
        await expect(card).toContainText('Bakery blog')
        await expect(log).toContainText('Neighbors ask when the bread is ready.')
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

        await page.getByRole('link', { name: named(en.dot_page_label) }).click()
        await page.getByText(en.dot_settings_label).click()
        await page.getByRole('button', { name: named(en.dot_remove_button) }).click()
        await page
            .getByRole('dialog')
            .getByRole('button', { name: named(en.dot_remove_button) })
            .click()
        await expect(page).toHaveURL(/\/dashboard\/dots\/new$/u)
        const left = await page.request.get('/api/assistant/dots')
        expect(((await left.json()) as { dots: unknown[] }).dots).toEqual([])
    } finally {
        const dots = await page.request.get('/api/assistant/dots')
        if (dots.ok())
            for (const { id } of ((await dots.json()) as { dots: { id: string }[] }).dots)
                await page.request.delete(`/api/assistant/dots/${id}`, { headers })
        await resetAssistantSettings(page)
        model.close()
    }
})
