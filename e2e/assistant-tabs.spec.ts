import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

/** A tab behind another one: Playwright shows them all. */
const hide = (page: Page) =>
    page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
        document.dispatchEvent(new Event('visibilitychange'))
    })

// A browser holds six connections to a site over plain HTTP, which is how many people reach
// their own server. The assistant used to take two for each tab, and the second tab never loaded.
test('the assistant opens in one tab after the other', async ({ page, context }) => {
    const { projectId } = await createAuthenticatedProject(page)
    const origin = new URL(page.url()).origin
    const post = async (method: 'post' | 'put', path: string, data: unknown) => {
        const answer = await page.request[method](path, { data, headers: { origin } })
        expect(answer.ok()).toBe(true)
        return (await answer.json()) as Record<string, unknown>
    }
    const { connection } = (await post('post', '/api/settings/assistant/connections', {
        provider: 'openai-compatible',
        label: 'Stand-in',
        baseUrl: 'http://127.0.0.1:9/v1',
        enabled: true,
        models: [{ id: 'stand-in' }],
        contextWindow: null,
        defaultModel: 'stand-in',
    })) as { connection: { id: string } }
    await post('put', '/api/settings/assistant', {
        enabled: true,
        defaultConnectionId: connection.id,
        defaultModel: 'stand-in',
        limits: { maxRunning: 2, maxTurns: 4, answerTimeoutSeconds: 30, retentionDays: 30 },
    })
    await post('post', '/api/assistant/conversations', {})

    try {
        for (let tab = 0; tab < 4; tab += 1) {
            const opened = await context.newPage()
            await opened.goto(`/dashboard/projects/${projectId}/overview`)
            await opened
                .getByRole('button', { name: en.assistant_title, exact: true })
                .first()
                .click()
            await expect(opened.getByText(en.assistant_empty)).toBeVisible({ timeout: 10_000 })
            await hide(opened)
            // Longer than a tab out of sight keeps its conversation connected.
            await opened.waitForTimeout(3_300)
        }
    } finally {
        // The settings are those of the whole installation: other tests expect none.
        await page.request.delete(`/api/settings/assistant/connections/${connection.id}`, {
            headers: { origin },
        })
    }
})
