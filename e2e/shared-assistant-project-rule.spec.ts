import { randomUUID } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { renderCatalogMessage } from './support/catalog'
import { signUpFreshAccount } from './support/session'

const feature = 'shared-assistant-conversations'
const statement = 'Pour ce projet, on vouvoie ; toujours vérifier les faits avant de publier.'
const message =
    'pour ce projet on vouvoie, c’est du travail académique, vérifie toujours les faits avant de publier'

/**
 * A scripted OpenAI-compatible model: when the author states the French project instruction,
 * it answers with one `remember_project_rule` call grounded in that message, then confirms.
 */
async function fakeModel() {
    const stream = (
        response: ServerResponse,
        parts: readonly ({ text: string } | { name: string; args: string })[]
    ) => {
        const base = {
            id: 'chatcmpl-test',
            object: 'chat.completion.chunk',
            created: 0,
            model: 'x',
        }
        const chunk = (delta: Record<string, unknown>) =>
            `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta }] })}\n\n`
        const out = [
            'data: ' +
                JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: 'assistant' } }] }) +
                '\n\n',
        ]
        parts.forEach((part, index) => {
            if ('text' in part) out.push(chunk({ content: part.text }))
            else
                out.push(
                    chunk({
                        tool_calls: [
                            {
                                index,
                                id: 'call_1',
                                type: 'function',
                                function: { name: part.name, arguments: '' },
                            },
                        ],
                    }),
                    chunk({
                        tool_calls: [{ index, function: { arguments: part.args.slice(0, 40) } }],
                    }),
                    chunk({
                        tool_calls: [{ index, function: { arguments: part.args.slice(40) } }],
                    })
                )
        })
        out.push(
            'data: ' +
                JSON.stringify({
                    ...base,
                    choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
                }) +
                '\n\n',
            'data: [DONE]\n\n'
        )
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.end(out.join(''))
    }
    let emitted = false
    const server = createServer((request, response) => {
        if (request.method !== 'POST') {
            response.writeHead(404)
            return response.end()
        }
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer) => chunks.push(chunk))
        request.on('end', () => {
            const payload = JSON.parse(Buffer.concat(chunks).toString()) as {
                messages: { content: unknown }[]
            }
            const raw = JSON.stringify(payload.messages)
            const current = /current_message=\\?"([^"\\]+)\\?"/u.exec(raw)?.[1]
            if (!emitted && raw.includes('vouvoie') && !raw.includes('Saved for this project')) {
                emitted = true
                stream(response, [
                    {
                        name: 'remember_project_rule',
                        args: JSON.stringify({
                            project: 'Projet Alpha',
                            topic: 'tone',
                            statement,
                            basisMessageId: current ?? '',
                        }),
                    },
                ])
            } else stream(response, [{ text: 'C’est noté.' }])
        })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    return {
        url: `http://127.0.0.1:${port}/v1`,
        close: () => new Promise<void>(resolve => server.close(() => resolve())),
    }
}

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
    expect(
        (
            await page.request.put('/api/settings/assistant', {
                data: { enabled: false, limits: current.limits },
            })
        ).ok()
    ).toBe(true)
    for (const connection of current.connections) {
        const deleted = await page.request.delete(
            `/api/settings/assistant/connections/${encodeURIComponent(connection.id)}`
        )
        expect(deleted.ok()).toBe(true)
    }
}

test('saves a French project instruction inline and undoes it', async ({ page }) => {
    test.setTimeout(120_000)
    const model = await fakeModel()
    try {
        await signUpFreshAccount(page, {
            name: 'Avery Morgan',
            email: `shared-rule-${randomUUID()}@postdot.local`,
            password: 'shared-rule-password',
        })
        await resetAssistantSettings(page)
        const created = await page.request.post('/api/settings/assistant/connections', {
            data: {
                provider: 'openai-compatible',
                label: 'Test server',
                baseUrl: model.url,
                enabled: true,
                models: [{ id: 'editorial' }],
                contextWindow: null,
                defaultModel: 'editorial',
            },
        })
        expect(created.ok(), await created.text()).toBe(true)
        const { connection } = (await created.json()) as { connection: { id: string } }
        const saved = await page.request.put('/api/settings/assistant', {
            data: {
                enabled: true,
                defaultConnectionId: connection.id,
                defaultModel: 'editorial',
                limits: {
                    maxRunning: 4,
                    maxTurns: 12,
                    answerTimeoutSeconds: 120,
                    retentionDays: 90,
                },
            },
        })
        expect(saved.ok(), await saved.text()).toBe(true)

        const projectCreated = await page.request.post('/api/projects', {
            data: { name: 'Projet Alpha', timeZone: 'UTC' },
        })
        expect(projectCreated.status()).toBe(201)
        const { project } = (await projectCreated.json()) as { project: { id: string } }

        const labs = await page.request.put('/api/settings/labs', {
            data: { features: [{ id: feature, enabled: true }] },
        })
        expect(labs.ok(), await labs.text()).toBe(true)

        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(`/dashboard/projects/${project.id}/overview`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        const region = page.getByRole('region', { name: en.assistant_title, exact: true })
        const toggle = renderCatalogMessage(en.shared_scope_toggle, 'en', {
            scope: en.shared_scope_private,
        })
        await expect(region.getByRole('button', { name: toggle })).toBeVisible()
        await expect(region.getByText(en.shared_private_stays_private)).toBeHidden()
        await region.getByRole('button', { name: toggle }).click()
        const scope = page.getByRole('dialog', { name: en.shared_scope_label })
        await scope
            .getByRole('radio', { name: en.shared_scope_project, exact: true })
            .press('Space')
        await scope.getByRole('radio', { name: 'Projet Alpha', exact: true }).click()
        await scope.getByRole('button', { name: en.shared_start_shared, exact: true }).click()
        await expect(region.getByRole('textbox', { name: en.shared_message })).toBeVisible()

        await region.getByRole('textbox', { name: en.shared_message }).fill(message)
        await region.getByRole('button', { name: en.assistant_send, exact: true }).click()
        await expect(region.getByRole('listitem').getByText(message, { exact: true })).toBeVisible()

        const note = region.getByText(
            renderCatalogMessage(en.shared_rule_saved, 'en', { statement: statement })
        )
        await expect(note).toBeVisible({ timeout: 30_000 })
        // The author's own words sit beside the model-written statement, so every
        // participant can check one against the other.
        await expect(region.getByText(/From Avery Morgan’s message:/)).toBeVisible({
            timeout: 30_000,
        })
        await expect(region.getByText('C’est noté.', { exact: true })).toBeVisible({
            timeout: 30_000,
        })
        const guidelines = (await (
            await page.request.get(`/api/projects/${project.id}/guidelines`)
        ).json()) as { guidelines: { statement: string }[] }
        expect(guidelines.guidelines.map(entry => entry.statement)).toEqual([statement])

        await region.getByRole('button', { name: en.common_undo, exact: true }).click()
        await expect(note).toBeHidden({ timeout: 30_000 })
        const afterUndo = (await (
            await page.request.get(`/api/projects/${project.id}/guidelines`)
        ).json()) as { guidelines: unknown[] }
        expect(afterUndo.guidelines).toEqual([])

        // Narrowing to private keeps the history. The pill then offers a new shared
        // conversation instead of changing this one, with the explanation only inside
        // the popover and nothing on the page behind it.
        const projectToggle = renderCatalogMessage(en.shared_scope_toggle, 'en', {
            scope: 'Projet Alpha',
        })
        await region.getByRole('button', { name: projectToggle }).click()
        const narrowing = page.getByRole('dialog', { name: en.shared_scope_label })
        await narrowing.getByRole('radio', { name: en.shared_scope_private, exact: true }).click()
        await expect(
            narrowing.getByRole('button', { name: en.common_save, exact: true })
        ).toBeEnabled()
        await narrowing.getByRole('button', { name: en.common_save, exact: true }).click()
        const privateToggle = renderCatalogMessage(en.shared_scope_toggle, 'en', {
            scope: en.shared_scope_private,
        })
        await expect(region.getByRole('button', { name: privateToggle })).toBeVisible()
        await expect(region.getByText(en.shared_private_stays_private)).toBeHidden()
        await region.getByRole('button', { name: privateToggle }).click()
        const sharedOffer = page.getByRole('dialog', { name: en.shared_scope_label })
        await expect(
            sharedOffer.getByRole('radio', { name: en.shared_scope_private, exact: true })
        ).toBeChecked()
        await sharedOffer.getByRole('radio', { name: en.shared_scope_project, exact: true }).click()
        await sharedOffer.getByRole('button', { name: en.shared_scope_info }).hover()
        await expect(page.getByText(en.shared_private_stays_private)).toBeVisible()
        await sharedOffer.getByRole('button', { name: en.shared_start_shared, exact: true }).click()
        await expect(region.getByRole('textbox', { name: en.shared_message })).toBeVisible()
        await expect(region.getByRole('textbox', { name: en.shared_message })).toBeEmpty()
    } finally {
        await page.request
            .put('/api/settings/labs', { data: { features: [{ id: feature, enabled: false }] } })
            .catch(() => undefined)
        await resetAssistantSettings(page).catch(() => undefined)
        await model.close()
    }
})
