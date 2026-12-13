import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu } from './locale'
import { fulfillEditedJson } from './support/route'

const destinations = [
    ['general', 'release_title', ['version']],
    ['security', 'security_policy_title', ['2FA', 'SSO']],
    ['email', 'smtp_title', ['SMTP']],
    ['assistant', 'assistant_settings_title', ['AI', 'dictation']],
] as const

async function signUp(page: Page) {
    const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Settings administrator',
            email: `settings-${randomUUID()}@postdot.local`,
            password: 'installation-settings-password',
        },
    })
    expect(response.status()).toBe(200)
}

test('opens each installation settings page from search and preserves older links', async ({
    page,
}) => {
    await signUp(page)
    const response = await page.request.post('/api/projects', {
        data: { name: 'Installation settings context' },
    })
    expect(response.status()).toBe(201)
    const { project } = await response.json()
    const context = new URLSearchParams({ projectId: project.id, workspaceId: project.workspaceId })
    await page.goto(`/dashboard/settings?${context}`)
    await expect(page).toHaveURL(/\/settings\/general\?/)

    for (const [fragment, route] of [
        ['assistant-settings-title', 'assistant'],
        ['transcription-settings-title', 'assistant'],
        ['smtp-title', 'email'],
        ['instance-security', 'security'],
        ['sso-title', 'security'],
        ['release-title', 'general'],
    ]) {
        await page.goto(`/dashboard/settings?${context}#${fragment}`)
        await expect(page).toHaveURL(
            url =>
                url.pathname === `/dashboard/settings/${route}` &&
                url.hash === `#${fragment}` &&
                url.searchParams.get('projectId') === project.id &&
                url.searchParams.get('workspaceId') === project.workspaceId
        )
    }
    await page.goto('/dashboard/settings#assistant-settings-title')
    await expect(page).toHaveURL(
        url =>
            url.pathname === '/dashboard/settings/assistant' &&
            url.hash === '#assistant-settings-title'
    )

    const search = page.getByRole('button', { name: en.search_open, exact: true })
    const dialog = page.getByRole('dialog', { name: en.search_open, exact: true })
    for (const [route, section, keywords] of destinations) {
        const title = en[`installation_${route}_title`]
        for (const query of [title, ...keywords]) {
            await search.click()
            await dialog.getByRole('combobox').fill(query)
            await dialog
                .getByRole('option', { name: `${title} ${en.nav_installation}`, exact: true })
                .click()
            await expect(page).toHaveURL(url => url.pathname === `/dashboard/settings/${route}`)
            await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
            await expect(page.getByRole('heading', { name: en[section], level: 2 })).toBeVisible()
        }
        if (route === 'security') {
            await expect(page.getByRole('heading', { name: en.sso_title, level: 2 })).toBeVisible()
        }
        if (route === 'assistant') {
            await expect(
                page.getByRole('heading', { name: en.transcription_settings_title, level: 2 })
            ).toBeVisible()
        }
    }
})

test('updates the settings title and form when changing language in place', async ({ page }) => {
    await signUp(page)
    await page.goto('/dashboard/settings/security')
    await expect(
        page.getByRole('switch', { name: en.security_policy_require_two_factor })
    ).toBeVisible()
    const url = page.url()
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(
        page.getByRole('heading', { name: fr.installation_security_title, level: 1 })
    ).toBeVisible()
    await expect(
        page.getByRole('switch', { name: fr.security_policy_require_two_factor })
    ).toBeVisible()
    await expect(page).toHaveURL(url)
})

test('keeps the installation navigation usable on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signUp(page)
    await page.goto('/dashboard/settings/general')
    const navigation = page.getByRole('navigation', { name: en.nav_instance_navigation })
    for (const [route] of destinations) {
        await page.getByRole('button', { name: en.nav_show_menu }).click()
        await expect(navigation.getByRole('link')).toHaveText([
            en.installation_general_title,
            en.installation_security_title,
            en.installation_email_title,
            en.installation_assistant_title,
            en.nav_instance_access,
            en.nav_instance_provider_apps,
            en.nav_instance_diagnostics,
        ])
        const title = en[`installation_${route}_title`]
        await navigation.getByRole('link', { name: title, exact: true }).click()
        await expect(navigation.getByRole('link', { name: title, exact: true })).toHaveAttribute(
            'aria-current',
            'page'
        )
        await page.keyboard.press('Escape')
        await expect(navigation).toBeHidden()
        await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    }
})

test('captures the installation settings and adjacent layout in both themes', async ({
    page,
}, info) => {
    const directory = process.env.POSTDOT_INSTALLATION_SCREENSHOTS
    test.skip(
        directory === undefined || info.repeatEachIndex > 0,
        'Run when collecting visual evidence'
    )
    test.setTimeout(120_000)
    await signUp(page)
    await page.goto('/dashboard/settings/general')

    for (const [locale, messages] of [
        ['en', en],
        ['fr', fr],
    ] as const) {
        for (const theme of ['light', 'dark']) {
            await page.evaluate(
                ({ locale, theme }) => {
                    localStorage.setItem('PARAGLIDE_LOCALE', locale)
                    localStorage.setItem('postdot-theme', theme)
                },
                { locale, theme }
            )
            for (const [width, height] of [
                [1440, 900],
                [390, 844],
            ] as const) {
                await page.setViewportSize({ width, height })
                const prefix = `${directory}/${locale}-${theme}-${width}`
                for (const [route, section] of destinations) {
                    await page.goto(`/dashboard/settings/${route}`)
                    await expect(
                        page.getByRole('heading', {
                            name: messages[`installation_${route}_title`],
                            level: 1,
                        })
                    ).toBeVisible()
                    await expect(
                        page.getByRole('heading', { name: messages[section], level: 2 })
                    ).toBeVisible()
                    await page.screenshot({ path: `${prefix}-${route}.png`, fullPage: true })
                }
                if (width === 390) {
                    await page.getByRole('button', { name: messages.nav_show_menu }).click()
                }
                await expect(
                    page.getByRole('navigation', { name: messages.nav_instance_navigation })
                ).toBeVisible()
                await page.screenshot({ path: `${prefix}-navigation.png`, animations: 'disabled' })
                await page.goto('/dashboard/preferences')
                await expect(
                    page.getByRole('heading', { name: messages.nav_preferences_general, level: 1 })
                ).toBeVisible()
                await page.screenshot({ path: `${prefix}-personal-general.png`, fullPage: true })
            }
        }
    }
})

async function signUpWithProject(page: Page, name: string) {
    await page.goto('/')
    const signup = await page.request.post('/api/auth/sign-up/email', {
        headers: { origin: new URL(page.url()).origin },
        data: {
            name,
            email: `settings-search-${randomUUID()}@postdot.local`,
            password: 'settings-search-password',
        },
    })
    expect(signup.ok()).toBe(true)
    const created = await page.request.post('/api/projects', {
        data: { name: `${name} project` },
    })
    expect(created.status()).toBe(201)
    return (await created.json()).project as { id: string; workspaceId: string }
}

function palette(page: Page) {
    const dialog = page.getByRole('dialog', { name: en.search_open, exact: true })
    return { dialog, input: dialog.getByRole('combobox', { name: en.search_open, exact: true }) }
}

test('opens the settings section a synonym names, focused and in view', async ({ page }) => {
    const project = await signUpWithProject(page, 'Settings search owner')
    await page.goto(`/dashboard/projects/${project.id}/overview`)
    const { dialog, input } = palette(page)

    await page.getByRole('button', { name: en.search_open, exact: true }).click()
    await input.fill('zapier')
    await expect(dialog.getByRole('option').first()).toHaveAccessibleName(
        new RegExp(`^${en.webhooks_title}`)
    )
    await input.press('Enter')
    await expect(page).toHaveURL(
        url =>
            url.pathname === `/dashboard/projects/${project.id}/settings` &&
            url.hash === '#project-webhooks'
    )
    const webhooks = page.getByRole('heading', { name: en.webhooks_title, level: 2 })
    await expect(webhooks).toBeFocused()
    await expect(webhooks).toBeInViewport()

    // The Settings scope leaves content out and reaches the far end of a long page.
    await page.keyboard.press('Control+k')
    await dialog.getByRole('radio', { name: en.search_scope_settings, exact: true }).click()
    await expect(dialog.getByRole('option', { name: new RegExp(`^${en.nav_queue}`) })).toHaveCount(
        0
    )
    await input.fill('dictation')
    await dialog
        .getByRole('option', { name: new RegExp(`^${en.transcription_settings_title}`) })
        .click()
    await expect(page).toHaveURL(
        url =>
            url.pathname === '/dashboard/settings/assistant' &&
            url.hash === '#transcription-settings-title'
    )
    const dictation = page.getByRole('heading', {
        name: en.transcription_settings_title,
        level: 2,
    })
    await expect(dictation).toBeFocused()
    await expect(dictation).toBeInViewport()
})

test('lists only the settings the viewer can open', async ({ page, browser }) => {
    await signUpWithProject(page, 'Settings search member')
    const access = await (await page.request.get('/api/access')).json()
    const administrator = await browser.newContext()
    try {
        const adminPage = await administrator.newPage()
        await signUpWithProject(adminPage, 'Settings search administrator')
        const demoted = await adminPage.request.patch(
            `/api/access/members/${access.membership.userId}`,
            { data: { role: 'member' } }
        )
        expect(demoted.ok()).toBe(true)
    } finally {
        await administrator.close()
    }

    await page.goto('/dashboard/preferences')
    const { dialog, input } = palette(page)
    await page.getByRole('button', { name: en.search_open, exact: true }).click()
    await dialog.getByRole('radio', { name: en.search_scope_settings, exact: true }).click()
    await expect(
        dialog.getByRole('option', { name: new RegExp(`^${en.nav_preferences_account}`) })
    ).toBeVisible()
    await expect(
        dialog.getByRole('option', { name: new RegExp(`^${en.installation_email_title}`) })
    ).toHaveCount(0)
    await input.fill('smtp')
    await expect(dialog.getByText(en.search_empty, { exact: true })).toBeVisible()
    await expect(dialog.getByRole('option')).toHaveCount(0)
})

// GH #196: a memory switch blocked by the installation leads an administrator straight to the
// installation switch, and never offers that way to someone who cannot change it.
test('leads only an administrator from personal memory to the installation switch', async ({
    page,
}) => {
    test.setTimeout(60_000)
    const signUp = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Memory administrator',
            email: `memory-admin-${randomUUID()}@example.test`,
            password: 'memory-administrator-password',
        },
    })
    expect(signUp.status()).toBe(200)
    const current = await (await page.request.get('/api/settings/assistant')).json()
    const { entryCount: _entryCount, ...memory } = current.memory
    const save = (enabled: boolean) =>
        page.request.put('/api/settings/assistant', {
            data: {
                enabled: current.enabled,
                limits: current.limits,
                memory: { ...memory, enabled },
            },
        })
    expect((await save(false)).ok()).toBe(true)
    try {
        await page.goto('/dashboard/preferences/assistant-memory')
        const personal = page.getByRole('switch', { name: en.memory_switch_title })
        await expect(personal).toBeDisabled()

        await page.getByRole('link', { name: en.memory_installation_off_admin_link }).click()
        // The link carries the person's context in the query and points at the installation
        // switch itself, so the settings page opens on the control the sentence names.
        await expect(page).toHaveURL(
            url =>
                url.pathname === '/dashboard/settings/assistant' &&
                url.hash === '#assistant-memory-settings-title'
        )
        const installation = page.getByRole('switch', { name: en.memory_settings_switch })
        await expect(installation).toBeVisible()
        await expect(installation).toBeInViewport()

        // Every account of the E2E server is an administrator, so the role is the input here.
        await page.route(
            url => url.pathname === '/api/access',
            route => fulfillEditedJson(route, body => ({ ...(body as object), isAdmin: false }))
        )
        await page.goto('/dashboard/preferences/assistant-memory')
        await expect(personal).toBeDisabled()
        await expect(
            page.getByRole('link', { name: en.memory_installation_off_admin_link })
        ).toHaveCount(0)
    } finally {
        expect((await save(current.memory.enabled === true)).ok()).toBe(true)
    }
})
