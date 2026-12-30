import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { resetAssistantSettings } from './support/assistant'
import { createAuthenticatedProject } from './support/session'

/** A model that writes a draft for each request, then plans it for a date far away. */
async function planner() {
    const server = createServer((request, response) => {
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer) => chunks.push(chunk))
        request.on('end', () => {
            const { messages = [] } = JSON.parse(Buffer.concat(chunks).toString()) as {
                messages?: { role: string; content: unknown }[]
            }
            const text = (content: unknown) =>
                typeof content === 'string' ? content : JSON.stringify(content)
            const raw = messages.map(({ content }) => text(content)).join('\n')
            const project = [...raw.matchAll(/\(id ([\w-]+)\), time zone/gu)].at(-1)?.[1]
            const last = messages.at(-1)
            const draft = /Draft created\. Publications:\s*(?:\\n)?- ([\w-]+)/u.exec(
                text(last?.content)
            )?.[1]
            const call =
                last?.role === 'user' && project !== undefined
                    ? {
                          name: 'create_draft',
                          arguments: { project, channels: ['Bakery blog'], text: 'Bread is back' },
                      }
                    : draft === undefined
                      ? undefined
                      : {
                            name: 'schedule_publications',
                            arguments: { project, publications: [draft], time: '2040-01-05 18:00' },
                        }
            const delta =
                call === undefined
                    ? { content: 'Noted.' }
                    : {
                          tool_calls: [
                              {
                                  index: 0,
                                  id: `call_${messages.length}`,
                                  type: 'function',
                                  function: {
                                      name: call.name,
                                      arguments: JSON.stringify(call.arguments),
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
                        finish_reason: call === undefined ? 'stop' : 'tool_calls',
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

test('an answer for good plans the next post alone, until the person takes it back', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const { projectId, projectName } = await createAuthenticatedProject(page)
    const headers = { origin: process.env.POSTDOT_E2E_ORIGIN! }
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Bakery blog', profile: 'manual-message' },
    })
    expect(channel.status()).toBe(201)
    const planned = async () => {
        const response = await page.request.get(`/api/projects/${projectId}/publications`)
        const { publications } = (await response.json()) as { publications: { state: string }[] }
        return publications.filter(({ state }) => state === 'scheduled').length
    }
    const model = await planner()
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

        // The account is shared: a conversation left by another test would open first.
        const history = await page.request.get('/api/assistant/conversations')
        const { conversations } = (await history.json()) as { conversations: { id: string }[] }
        for (const { id } of conversations)
            await page.request.delete(`/api/assistant/conversations/${id}`, { headers })

        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(`/dashboard/projects/${projectId}/overview`)
        await page.getByRole('button', { name: en.assistant_open }).first().click()
        const ask = async (text: string) => {
            const composer = page.locator('[data-assistant-composer] [contenteditable="true"]')
            await composer.fill(text)
            await page.keyboard.press('Enter')
        }
        const card = page.locator('[data-assistant-approval]')
        const forGood = card.locator('[data-approve-always]')

        // The draft needed no card; planning it does, and says what an answer for good allows.
        await ask('Take care of the bread')
        await expect(forGood).toContainText(
            en.permission_plan_scope.replace('{project}', projectName)
        )
        expect(await planned()).toBe(0)
        await forGood.click()
        await expect(card).toHaveCount(0)
        await expect(page.locator('[data-permission-line="allowed"]')).toBeVisible()
        await expect.poll(planned).toBe(1)

        await ask('And once more')
        const alone = page.locator('[data-permission-line="used"]')
        await expect(alone).toContainText(en.permission_plan_used)
        await expect.poll(planned).toBe(2)
        await expect(card).toHaveCount(0)

        // Taken back on the page, beside the same open conversation.
        await alone.getByRole('button', { name: en.permission_manage_button }).click()
        const line = page.getByRole('combobox', { name: en.permission_plan_label })
        await expect(line).toContainText(en.permission_alone_label)
        await line.click()
        await page.getByRole('option', { name: en.permission_asks_label }).click()
        await expect(line).toContainText(en.permission_asks_label)

        await page.goBack()
        await ask('One last time')
        await expect(forGood).toBeVisible()
        expect(await planned()).toBe(2)
        await card.getByRole('button', { name: en.assistant_decline, exact: true }).click()
        await expect(card).toHaveCount(0)
        expect(await planned()).toBe(2)
    } finally {
        await resetAssistantSettings(page)
        model.close()
    }
})
