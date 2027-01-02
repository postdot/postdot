import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import de from '../apps/web/messages/de.json' with { type: 'json' }
import en from '../apps/web/messages/en.json' with { type: 'json' }
import es from '../apps/web/messages/es.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu } from './locale'

const nextYear = new Date().getUTCFullYear() + 1
const nextYearDecember = Date.UTC(nextYear, 11, 15, 14, 30)

const englishSentinelLabels = [
    en.overview_title,
    en.planning_title,
    en.release_title,
    en.recovery_title,
    en.access_instance_title,
    en.media_upload,
    en.publication_state_queued,
] as const

async function installEnglishFlashObserver(page: Page) {
    await page.addInitScript(labels => {
        const seen: string[] = []
        ;(window as unknown as { __seenEnglish: string[] }).__seenEnglish = seen
        const check = () => {
            const main = document.querySelector('main')
            const text = main?.innerText ?? document.body?.innerText ?? ''
            for (const label of labels) {
                if (text.includes(label) && !seen.includes(label)) {
                    seen.push(label)
                }
            }
        }
        const observer = new MutationObserver(check)
        window.addEventListener('DOMContentLoaded', () => {
            if (document.body) {
                observer.observe(document.body, {
                    childList: true,
                    subtree: true,
                    characterData: true,
                })
                check()
            }
        })
    }, englishSentinelLabels)
}

async function seedScheduledPost(page: Page, label: string) {
    const suffix = randomUUID().slice(0, 7)
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: `Locale ${label} ${suffix}`,
            email: `locale-${label}-${suffix}@example.test`,
            password: 'single-language-password-123',
        },
    })
    expect(signup.status()).toBe(200)

    const workspaceResponse = await page.request.post('/api/workspaces', {
        data: { name: `Workspace ${suffix}` },
    })
    expect(workspaceResponse.status()).toBe(201)
    const { workspace } = (await workspaceResponse.json()) as { workspace: { id: string } }

    const projectResponse = await page.request.post('/api/projects', {
        data: { name: `Newsroom ${suffix}`, workspaceId: workspace.id },
    })
    expect(projectResponse.status()).toBe(201)
    const { project } = (await projectResponse.json()) as { project: { id: string } }

    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Bulletin', profile: 'manual-message' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }

    const postResponse = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title: 'Year-end note',
            sourceContent: {
                body: { format: 'plain_text', text: 'Scheduled announcement.' },
                media: [],
            },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    scheduledAt: nextYearDecember,
                },
            ],
        },
    })
    expect(postResponse.status()).toBe(201)
    const { post } = (await postResponse.json()) as { post: { id: string } }

    return { projectId: project.id, postId: post.id }
}

for (const scenario of [
    {
        code: 'fr',
        browserLocale: 'fr-FR',
        messages: fr,
        expectedDateToken: `15 déc. ${nextYear}`,
        testAccountSwitch: true,
    },
    {
        code: 'de',
        browserLocale: 'de-DE',
        messages: de,
        expectedDateToken: `15. Dez. ${nextYear}`,
        testAccountSwitch: false,
    },
] as const) {
    test(`fresh ${scenario.code} session renders all pages in one language with localized dates`, async ({
        browser,
        baseURL,
    }) => {
        test.setTimeout(90_000)
        const context = await browser.newContext({
            baseURL,
            locale: scenario.browserLocale,
        })
        const page = await context.newPage()
        try {
            const { projectId, postId } = await seedScheduledPost(page, scenario.code)
            await installEnglishFlashObserver(page)

            // 1. Overview
            await page.goto(`/dashboard/projects/${projectId}/overview`)
            await expect(
                page.getByRole('heading', { name: scenario.messages.overview_title, exact: true })
            ).toBeVisible()
            await expect(page.getByRole('main')).toContainText(scenario.expectedDateToken)

            // 2. Queue
            await page.goto(`/dashboard/projects/${projectId}/queue`)
            await expect(
                page.getByRole('heading', { name: scenario.messages.planning_title, exact: true })
            ).toBeVisible()
            await expect(page.getByRole('main')).toContainText(scenario.expectedDateToken)

            // 3. Post page
            await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
            await expect(
                page.getByRole('button', { name: scenario.messages.media_upload, exact: true })
            ).toBeVisible()
            await expect(page.getByRole('main')).toContainText(scenario.expectedDateToken)

            // 4. Settings › General
            await page.goto('/dashboard/settings/general')
            await expect(
                page.getByRole('heading', { name: scenario.messages.release_title, exact: true })
            ).toBeVisible()

            // 5. People
            await page.goto('/dashboard/settings/access')
            await expect(
                page.getByRole('heading', {
                    name: scenario.messages.access_instance_title,
                    exact: true,
                })
            ).toBeVisible()

            // No English sentinel label should have flashed during any load.
            const seenEnglish = await page.evaluate(
                () => (window as unknown as { __seenEnglish: string[] }).__seenEnglish
            )
            expect(seenEnglish).toEqual([])

            if (scenario.testAccountSwitch) {
                // Switch language from the account menu without reload and verify persistence.
                await openLanguageMenu(page)
                await page.getByRole('menuitem', { name: 'English', exact: true }).click()
                await expect(
                    page.getByRole('heading', { name: en.access_instance_title, exact: true })
                ).toBeVisible()
                await page.reload()
                await expect(
                    page.getByRole('heading', { name: en.access_instance_title, exact: true })
                ).toBeVisible()

                // Interface locale (en) must govern dates even in a French browser.
                await page.goto(`/dashboard/projects/${projectId}/queue`)
                await expect(
                    page.getByRole('heading', { name: en.planning_title, exact: true })
                ).toBeVisible()
                await expect(page.getByRole('main')).toContainText('Dec')
                await expect(page.getByRole('main')).not.toContainText('déc.')
            }
        } finally {
            await context.close()
        }
    })
}

test('fresh es session renders Settings › General without English flash', async ({
    browser,
    baseURL,
}) => {
    test.setTimeout(60_000)
    const context = await browser.newContext({
        baseURL,
        locale: 'es-ES',
    })
    const page = await context.newPage()
    try {
        const suffix = randomUUID().slice(0, 7)
        const signup = await page.request.post('/api/auth/sign-up/email', {
            data: {
                name: `Locale es ${suffix}`,
                email: `locale-es-${suffix}@example.test`,
                password: 'single-language-password-123',
            },
        })
        expect(signup.status()).toBe(200)
        await installEnglishFlashObserver(page)

        await page.goto('/dashboard/settings/general')
        await expect(
            page.getByRole('heading', { name: es.release_title, exact: true })
        ).toBeVisible()

        const seenEnglish = await page.evaluate(
            () => (window as unknown as { __seenEnglish: string[] }).__seenEnglish
        )
        expect(seenEnglish).toEqual([])
    } finally {
        await context.close()
    }
})
