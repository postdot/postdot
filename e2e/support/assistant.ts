import { expect, type Page } from '@playwright/test'

/** The settings are those of the whole installation: other tests expect them untouched. */
export async function resetAssistantSettings(page: Page) {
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
