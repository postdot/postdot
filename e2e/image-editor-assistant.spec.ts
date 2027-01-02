import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { resetAssistantSettings } from './support/assistant'
import { createAuthenticatedProject } from './support/session'

/** A model that changes the design it is told is open, once `answer` lets it. */
async function designer() {
    let answer = () => {}
    const allowed = new Promise<void>(resolve => {
        answer = resolve
    })
    const server = createServer((request, response) => {
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer) => chunks.push(chunk))
        request.on('end', async () => {
            const raw = Buffer.concat(chunks).toString()
            const design = /design id ([\w-]+) open/u.exec(raw)?.[1]
            const project = /\(id ([\w-]+)\), time zone/u.exec(raw)?.[1]
            const calls = design !== undefined && !raw.includes('"role":"tool"')
            if (calls) await allowed
            const delta = calls
                ? {
                      tool_calls: [
                          {
                              index: 0,
                              id: 'call_1',
                              type: 'function',
                              function: {
                                  name: 'edit_design',
                                  arguments: JSON.stringify({
                                      project,
                                      design,
                                      changes: [
                                          { do: 'page', color: '#1d4d36' },
                                          {
                                              do: 'add',
                                              layer: { kind: 'text', text: 'Low tide' },
                                              place: { x: 'center', y: 'top' },
                                          },
                                      ],
                                  }),
                              },
                          },
                      ],
                  }
                : { content: 'Done.' }
            const chunk = (choice: object) =>
                `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'x', choices: [{ index: 0, ...choice }] })}\n\n`
            response.writeHead(200, { 'content-type': 'text/event-stream' })
            response.end(
                chunk({ delta: { role: 'assistant', ...delta } }) +
                    chunk({ delta: {}, finish_reason: calls ? 'tool_calls' : 'stop' }) +
                    'data: [DONE]\n\n'
            )
        })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    return {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        answer: () => answer(),
        close: () => {
            server.closeAllConnections()
            server.close()
        },
    }
}

test('the assistant works on the open page beside what the person does meanwhile', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const { projectId } = await createAuthenticatedProject(page)
    const model = await designer()
    const headers = { origin: new URL(page.url()).origin }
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
    try {
        const saved = await page.request.put('/api/settings/assistant', {
            headers,
            data: {
                enabled: true,
                defaultConnectionId: connection.id,
                defaultModel: 'stand-in',
                limits: { maxRunning: 2, maxTurns: 4, answerTimeoutSeconds: 30, retentionDays: 30 },
            },
        })
        expect(saved.ok()).toBe(true)

        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(`/dashboard/projects/${projectId}/media`)
        await page.getByRole('button', { name: 'Create image', exact: true }).first().click()
        const editor = page.locator('[data-image-editor="true"]')
        const canvas = editor.locator('[data-image-canvas="true"]')
        const rows = editor.locator('[data-layer-row]')
        const draw = async (tool: string, dx: number) => {
            const box = (await canvas.boundingBox())!
            const [x, y] = [box.x + box.width / 2 + dx, box.y + box.height / 2]
            await canvas.focus()
            await page.keyboard.press(tool)
            await page.mouse.move(x - 40, y - 40)
            await page.mouse.down()
            await page.mouse.move(x + 40, y + 40, { steps: 4 })
            await page.mouse.up()
        }
        await expect(canvas).toBeVisible()
        await draw('r', -100)
        await expect(rows).toHaveCount(1)

        await editor.getByRole('button', { name: en.assistant_open }).click()
        const conversation = editor.locator('[data-editor-assistant]')
        const composer = conversation.locator('[contenteditable="true"]')
        // Letters typed there are no tools of the editor.
        await composer.fill('Make the page green and write Low tide on it')
        await page.keyboard.press('Enter')
        await expect(conversation.getByRole('log').getByText('Make the page green')).toBeVisible()

        // Meanwhile the person goes on, without saving.
        await draw('o', 100)
        await expect(rows).toHaveCount(2)
        model.answer()
        await expect(conversation.getByRole('log').getByText('Done.')).toBeVisible({
            timeout: 20_000,
        })
        await expect(rows).toHaveCount(3)
        await expect(rows.filter({ hasText: 'Low tide' })).toBeVisible()

        // The circle is not saved yet, and saving meets no conflict.
        const save = editor.getByRole('button', { name: en.common_save, exact: true })
        await expect(save).toBeEnabled()
        await save.click()
        await expect(save).toBeDisabled()
        await expect(editor.getByText(en.image_design_changed_error)).toHaveCount(0)

        // What the assistant did is one step to undo.
        await canvas.focus()
        await page.keyboard.press('Control+z')
        await expect(rows).toHaveCount(2)
        await expect(rows.filter({ hasText: 'Low tide' })).toHaveCount(0)
        await page.keyboard.press('Control+Shift+z')
        await expect(rows).toHaveCount(3)

        // Narrower, the page keeps its room and the conversation stays.
        for (const width of [1440, 1024, 390]) {
            await page.setViewportSize({ width, height: 844 })
            await expect(composer).toBeVisible()
            expect((await canvas.boundingBox())!.width).toBeGreaterThan(300)
            // Nothing pushes the header out of the window.
            await expect
                .poll(() =>
                    editor.evaluate(node => [node.scrollTop, node.scrollHeight - node.clientHeight])
                )
                .toEqual([0, 0])
            await page.screenshot({ path: test.info().outputPath(`${width}.png`) })
        }
    } finally {
        model.close()
        await resetAssistantSettings(page)
    }
})
