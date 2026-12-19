import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

// Composer writing help: the spark stays hidden while the installation answers
// unavailable, and once available a proposal appears as a card and reaches the editor
// only when the person accepts it. The model is fixtures: the status and proposal routes
// are answered in the browser, so no provider key is needed.

test.use({ timezoneId: 'UTC' })

test('a proposal reaches the editor only on accept, and the spark hides when unavailable', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Composer assist ${randomUUID().slice(0, 8)}`,
        freshAccount: true,
        email: `composer-assist-${randomUUID()}@example.test`,
    })

    let available = false
    await page.route('**/api/assistant/composer-assist/status', route =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ available, optedOut: false, usage: {} }),
        })
    )
    await page.route('**/api/assistant/composer-assist', route => {
        if (route.request().method() !== 'POST') return route.fallback()
        return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                kind: 'single',
                action: 'improve',
                scope: { kind: 'shared' },
                field: 'body',
                originalText: 'Draft text',
                proposedText: 'Improved draft text',
                warnings: [],
            }),
        })
    })

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)

    // Unavailable: no spark anywhere in the composer.
    await expect(page.getByTestId('composer-assist-body')).toHaveCount(0)
    await expect(page.getByTestId('composer-assist-title')).toHaveCount(0)

    // Available: the spark appears, the menu proposes, and nothing changes until accept.
    available = true
    await page.reload()
    const editor = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    await editor.click()
    await editor.pressSequentially('Draft text')

    const spark = page
        .getByTestId('composer-assist-body')
        .getByRole('button', { name: en.composer_assist_spark })
    await expect(spark).toBeVisible()
    await spark.click()
    await page.getByRole('menuitem', { name: en.composer_assist_improve }).click()

    const card = page.getByTestId('composer-assist-proposal')
    await expect(card).toBeVisible()
    await expect(card).toContainText('Improved draft text')
    // The editor still holds the person's own text while the card is open.
    await expect(editor).toHaveText('Draft text')

    await card.getByRole('button', { name: en.composer_assist_accept }).click()
    await expect(card).toHaveCount(0)
    await expect(editor).toHaveText('Improved draft text')
})
