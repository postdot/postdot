import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }

const screenshots = process.env.POSTDOT_ASSISTANT_SCREENSHOTS

async function prepare(page: Page, enabled = true) {
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Avery Morgan',
            email: `assistant-${randomUUID()}@postdot.local`,
            password: 'assistant-workspace-password',
        },
    })
    expect(signup.ok()).toBe(true)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Field Notes Editorial', timeZone: 'UTC' },
    })
    expect(created.status()).toBe(201)
    const { project } = await created.json()
    const channelIds: string[] = []
    for (const name of ['Community newsletter', 'Product announcements', 'Editorial updates']) {
        const channel = await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name },
        })
        expect(channel.status()).toBe(201)
        channelIds.push((await channel.json()).channel.id)
    }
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
                text: `The project currently uses **UTC** for all scheduled posts. You can change this in [Project settings](${base}/settings).\n\n- Choose the time zone your editorial team uses.\n- Save the change before scheduling the next post.\n\n<script>document.body.remove()</script>`,
            },
        ],
        approvals: [
            {
                callId: 'pending-schedule',
                name: 'schedule_publications',
                arguments: {
                    publications: ['newsletter', 'announcement', 'editorial'],
                    time: '2026-12-02 10:00',
                },
            },
        ],
    }
    await page.route('**/api/assistant', route =>
        route.fulfill({ json: { enabled, hasConversation: enabled } })
    )
    await page.route('**/api/assistant/stream', route =>
        route.fulfill({
            contentType: 'text/event-stream',
            body: `event: frame\ndata: ${JSON.stringify(frame)}\n\n`,
        })
    )
    await page.goto(`${base}/overview`)
    await expect(page.getByRole('heading', { name: en.nav_overview, exact: true })).toBeVisible()
    return base
}

async function capture(page: Page, surface: string) {
    if (!screenshots) return
    for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme })
        await expect(page.locator('html')).toHaveClass(new RegExp(theme))
        await page.evaluate(async () => document.fonts.ready.then(() => undefined))
        await page.screenshot({
            path: join(screenshots, `${page.viewportSize()!.width}-${theme}-${surface}.png`),
        })
    }
    await page.emulateMedia({ colorScheme: 'light' })
}

test('keeps both modes, edits the live split page and collapses to the keyboard-accessible rail', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const base = await prepare(page)
    const assistant = page.getByRole('button', { name: en.assistant_title, exact: true })
    const studio = page.getByRole('button', { name: en.release_studio, exact: true })
    const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
    const openBeside = page.getByRole('button', { name: en.assistant_open_beside, exact: true })
    const column = page.locator('[data-dashboard-scroll]')
    await page.evaluate(() => window.scrollTo(0, 180))
    const studioScroll = await page.evaluate(() => window.scrollY)
    expect(studioScroll).toBeGreaterThan(0)
    await assistant.click()
    await expect(page.getByRole('log').locator('strong')).toHaveText('UTC')
    await expect(page.getByRole('log').locator('script')).toHaveCount(0)
    await capture(page, 'assistant')
    await draft.fill('Could we move the newsletter to Friday?')
    await draft.press('Shift+Enter')
    await draft.press('A')
    await expect(draft).toHaveValue('Could we move the newsletter to Friday?\nA')
    await studio.click()
    await expect(page).toHaveURL(`${base}/overview`)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(studioScroll)
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(draft).toBeHidden()
    const rail = page.getByRole('button', { name: /Open the assistant.*Approvals waiting: 1/ })
    await capture(page, 'studio-rail')
    await rail.focus()
    await rail.press('Enter')
    await expect(draft).toHaveValue('Could we move the newsletter to Friday?\nA')
    await page.getByRole('button', { name: en.assistant_collapse, exact: true }).click()
    await expect(rail).toBeVisible()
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
    await expect
        .poll(async () => {
            const bounds = await bar.boundingBox()
            const paneBounds = await column.boundingBox()
            return (
                bounds &&
                paneBounds &&
                Math.abs(bounds.x - paneBounds.x) < 1 &&
                Math.abs(bounds.width - paneBounds.width) < 1
            )
        })
        .toBe(true)
    await bar.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(page.locator('[data-slot="toast"]')).toContainText(en.project_timezone_saved)
    await studio.click()
    await expect(page).toHaveURL(`${base}/overview`)
    await assistant.click()
    await expect(page).toHaveURL(`${base}/settings`)
    await expect(draft).toHaveValue('Could we move the newsletter to Friday?\nA')
    await page.getByRole('button', { name: en.assistant_close_page, exact: true }).click()
    await expect(separator).toBeHidden()
    await expect(page).toHaveURL(`${base}/overview`)
})

test('opens the page on a phone and returns to the conversation with its draft', async ({
    page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const base = await prepare(page)
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    const draft = page.getByRole('textbox', { name: en.assistant_placeholder })
    await draft.fill('A follow-up')
    const mode = page.getByRole('button', { name: en.assistant_title, exact: true })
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
    await expect(draft).toHaveValue('A follow-up')
})

test('hides the assistant when no model is configured', async ({ page }) => {
    await prepare(page, false)
    await expect(page.getByRole('button', { name: en.assistant_title, exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: en.assistant_open, exact: true })).toHaveCount(0)
})
