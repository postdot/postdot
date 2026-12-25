import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }

// The first run of an installation: the first administrator's access consequences explained in
// each locale, and the bootstrap token that claims the installation in production mode.

for (const [locale, messages] of [
    ['en', en],
    ['fr', fr],
] as const) {
    test(`first-administrator setup explains access consequences in ${locale}`, async ({
        page,
    }) => {
        await page.addInitScript(value => localStorage.setItem('PARAGLIDE_LOCALE', value), locale)
        await page.goto('/setup')
        await expect(page.getByText(messages.auth_setup_administrator_description)).toBeVisible()
        await expect(
            page.getByRole('button', { name: messages.auth_create_account_button })
        ).toBeVisible()
        await page.setViewportSize({ width: 390, height: 844 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
            false
        )
    })
}

// Folded from token-bootstrap-setup.spec.ts.

async function allocateFreePort(): Promise<number> {
    return new Promise((resolvePort, reject) => {
        const server = createServer()
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
            const address = server.address()
            if (address === null || typeof address === 'string') {
                server.close(() => reject(new Error('Failed to allocate isolated API port')))
                return
            }
            server.close(error => (error ? reject(error) : resolvePort(address.port)))
        })
    })
}

async function waitForReady(apiOrigin: string): Promise<void> {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
        try {
            const response = await fetch(`${apiOrigin}/ready`)
            if (response.status === 200) return
        } catch {
            // Keep polling until the isolated server starts listening.
        }
        await sleep(100)
    }
    throw new Error(`Isolated Postdot API did not become ready at ${apiOrigin}`)
}

test('requires the installation bootstrap token on /setup in production mode and claims the installation cleanly', async ({
    page,
    baseURL,
}) => {
    test.setTimeout(60_000)
    const studioOrigin = baseURL ?? `http://127.0.0.1:${process.env.POSTDOT_E2E_WEB_PORT}`
    const dataDirectory = await mkdtemp(join(tmpdir(), 'postdot-e2e-token-bootstrap-'))
    const isolatedPort = await allocateFreePort()
    const isolatedOrigin = `http://127.0.0.1:${isolatedPort}`

    const server = spawn('bun', ['./apps/api/src/index.ts'], {
        cwd: process.cwd(),
        stdio: 'ignore',
        env: {
            ...process.env,
            NODE_ENV: 'production',
            PORT: String(isolatedPort),
            DB_FILE_NAME: join(dataDirectory, 'postdot.sqlite'),
            POSTDOT_MIGRATIONS_DIR: resolve(process.cwd(), 'packages/db/migrations'),
            POSTDOT_MEDIA_STORE: 'local',
            POSTDOT_MEDIA_DIRECTORY: join(dataDirectory, 'media'),
            POSTDOT_MEDIA_STORE_ID: 'e2e-token-local',
            POSTDOT_WEB_ENABLED: 'false',
            POSTDOT_E2E_ALLOW_ADDITIONAL_SIGNUPS: 'false',
            BETTER_AUTH_URL: studioOrigin,
            BETTER_AUTH_SECRET: 'postdot-e2e-production-auth-secret-long-enough',
            POSTDOT_MEDIA_PUBLIC_URL_SECRET: 'postdot-e2e-production-media-secret-long',
            POSTDOT_PUBLISHER_ENCRYPTION_KEY:
                '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
            POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID: 'e2e-v1',
            POSTDOT_WEB_ORIGIN: studioOrigin,
            LOG_LEVEL: 'silent',
            LOG_PRETTY: 'false',
        },
    })
    const exited = new Promise<void>(resolveExit => {
        server.once('exit', () => resolveExit())
    })

    try {
        await waitForReady(isolatedOrigin)

        const tokenFilePath = join(dataDirectory, 'bootstrap-token')
        const tokenStat = await lstat(tokenFilePath)
        expect(tokenStat.isFile()).toBe(true)
        expect(tokenStat.mode & 0o777).toBe(0o600)
        const bootstrapToken = (await readFile(tokenFilePath, 'utf8')).trim()
        expect(bootstrapToken.length).toBeGreaterThanOrEqual(16)

        await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
        await page.route('**/api/**', async route => {
            const url = new URL(route.request().url())
            const targetUrl = `${isolatedOrigin}${url.pathname}${url.search}`
            const response = await route.fetch({ url: targetUrl })
            await route.fulfill({ response })
        })

        await page.setViewportSize({ width: 390, height: 844 })
        // Nobody has an account: opening Studio leads to the first one, not to a sign-in.
        await page.goto('/')
        await expect(page).toHaveURL(/\/setup$/)

        await expect(page.getByText(en.auth_setup_administrator_description)).toBeVisible()
        const tokenInput = page.getByLabel(en.auth_bootstrap_token, { exact: true })
        await expect(tokenInput).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        )

        const email = `token-admin-${randomUUID()}@example.test`
        const password = 'token-bootstrap-admin-password-123'
        await page.getByLabel(en.auth_name, { exact: true }).fill('Bootstrap Admin')
        await page.getByLabel(en.auth_email, { exact: true }).fill(email)
        await page.getByLabel(en.auth_password, { exact: true }).fill(password)

        await tokenInput.fill('wrong-bootstrap-token')
        await page.getByRole('button', { name: en.auth_create_account_button }).click()
        await expect(page.getByRole('alert')).toHaveText(en.auth_setup_invalid_bootstrap_token)

        // The installer prints a link that holds the token: nothing to paste, nothing left in
        // the address. The link of an older start says so, and gives the field back.
        for (const [token, last] of [
            ['of-an-older-start-0000', false],
            [bootstrapToken, true],
        ] as const) {
            await page.goto('/login')
            await page.goto(`/setup#token=${token}`)
            await expect(page).toHaveURL(/\/setup$/)
            await expect(tokenInput).toHaveCount(0)
            await page.getByLabel(en.auth_name, { exact: true }).fill('Bootstrap Admin')
            await page.getByLabel(en.auth_email, { exact: true }).fill(email)
            await page.getByLabel(en.auth_password, { exact: true }).fill(password)
            await page.getByRole('button', { name: en.auth_create_account_button }).click()
            if (last) break
            await expect(page.getByRole('alert')).toHaveText(en.auth_setup_invalid_bootstrap_token)
            await expect(tokenInput).toBeVisible()
        }
        await expect(page).toHaveURL(/\/dashboard/)
        expect(existsSync(tokenFilePath)).toBe(false)

        await page.goto('/setup')
        await expect(page).not.toHaveURL(/\/setup/)
    } finally {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        server.kill('SIGTERM')
        await exited
        await rm(dataDirectory, { recursive: true, force: true })
    }
})
