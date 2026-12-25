import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { expectNoAccessibilityViolations } from './support/accessibility'

// A restore stops the server, so this journey has an installation of its own, with a supervisor
// that starts it again as a container does. Nothing is mocked: Studio talks to that server.

const password = 'e2e-backup-admin-password'
const email = 'backup-admin@postdot.local'

async function freePort(): Promise<number> {
    return new Promise((found, reject) => {
        const socket = createServer()
        socket.once('error', reject)
        socket.listen(0, '127.0.0.1', () => {
            const address = socket.address()
            const port = typeof address === 'object' && address !== null ? address.port : 0
            socket.close(() => found(port))
        })
    })
}

async function superviseServer(studioOrigin: string) {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'postdot-e2e-backups-'))
    const port = await freePort()
    const origin = `http://127.0.0.1:${port}`
    let server: ChildProcess
    let ended = false
    let stops = 0
    const start = () => {
        server = spawn('bun', ['./apps/api/src/index.ts'], {
            cwd: process.cwd(),
            stdio: 'ignore',
            env: {
                ...process.env,
                NODE_ENV: 'test',
                PORT: String(port),
                DB_FILE_NAME: join(dataDirectory, 'postdot.sqlite'),
                POSTDOT_MIGRATIONS_DIR: resolve(process.cwd(), 'packages/db/migrations'),
                POSTDOT_MEDIA_STORE: 'local',
                POSTDOT_MEDIA_DIRECTORY: join(dataDirectory, 'media'),
                BETTER_AUTH_URL: studioOrigin,
                BETTER_AUTH_SECRET: 'postdot-e2e-backups-auth-secret-long-enough',
                POSTDOT_MEDIA_PUBLIC_URL_SECRET: 'postdot-e2e-backups-media-secret-long-enough',
                POSTDOT_PUBLISHER_ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
                POSTDOT_WEB_ORIGIN: studioOrigin,
                LOG_LEVEL: 'silent',
                LOG_PRETTY: 'false',
            },
        })
        server.once('exit', () => {
            stops += 1
            if (!ended) start()
        })
    }
    start()
    await expect
        .poll(
            () =>
                fetch(`${origin}/ready`).then(
                    answer => answer.ok,
                    () => false
                ),
            { timeout: 30_000 }
        )
        .toBe(true)
    return {
        origin,
        stops: () => stops,
        async end() {
            ended = true
            const gone = new Promise(done => server.once('exit', done))
            server.kill('SIGTERM')
            await gone
            await rm(dataDirectory, { recursive: true, force: true })
        },
    }
}

async function talkTo(page: Page, origin: string) {
    await page.route(
        url => url.pathname.startsWith('/api/'),
        async route => {
            const { pathname, search } = new URL(route.request().url())
            try {
                await route.fulfill({
                    response: await route.fetch({ url: `${origin}${pathname}${search}` }),
                })
            } catch {
                // Nobody answers while the server is away, and the page has to cope with it.
                await route.abort('connectionrefused').catch(() => {})
            }
        }
    )
}

test('a backup made in Settings brings back what was there, across a restart', async ({
    page,
    baseURL,
}) => {
    test.setTimeout(120_000)
    const studioOrigin = baseURL!
    const server = await superviseServer(studioOrigin)
    const call = (method: string, path: string, data?: object) =>
        page.request.fetch(`${server.origin}${path}`, {
            method,
            headers: { origin: studioOrigin },
            ...(data === undefined ? {} : { data }),
        })
    const projectNames = async () => {
        const { projects } = (await (await call('GET', '/api/projects')).json()) as {
            projects: { id: string; name: string }[]
        }
        return projects.map(project => project.name)
    }
    try {
        await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
        await talkTo(page, server.origin)
        const signedUp = await call('POST', '/api/auth/sign-up/email', {
            email,
            name: 'Backup admin',
            password,
        })
        expect(signedUp.ok()).toBe(true)
        const { workspaces } = (await (await call('GET', '/api/workspaces')).json()) as {
            workspaces: { id: string }[]
        }
        const addProject = async (name: string) => {
            const made = await call('POST', '/api/projects', {
                name,
                workspaceId: workspaces[0]!.id,
            })
            expect(made.ok()).toBe(true)
        }
        await addProject('Before the backup')

        await page.goto('/dashboard/settings/backups')
        await expect(page.getByText(en.backups_list_empty)).toBeVisible({ timeout: 30_000 })
        await page.getByRole('button', { name: en.backups_create }).click()
        const restore = page.getByRole('button', { name: en.backups_restore_action, exact: true })
        await expect(restore).toBeVisible({ timeout: 20_000 })
        await expectNoAccessibilityViolations(page)
        await page.setViewportSize({ width: 390, height: 844 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
            false
        )

        await addProject('After the backup')
        expect(await projectNames()).toHaveLength(2)

        await restore.click()
        const confirm = page.getByRole('button', { name: en.backups_restore_submit })
        await expect(confirm).toBeDisabled({ timeout: 20_000 })
        await expectNoAccessibilityViolations(page)
        const address = new URL(studioOrigin).host
        await page.getByRole('dialog').getByRole('textbox').first().fill(address)
        await page.getByLabel(en.backups_password_label).fill('not the password')
        await confirm.click()
        await expect(page.getByRole('alert')).toHaveText(en.backups_error_wrong_password)
        expect(server.stops()).toBe(0)

        await page.getByLabel(en.backups_password_label).fill(password)
        await confirm.click()
        await expect(page.getByRole('heading', { name: en.restoring_title })).toBeVisible()
        await expect(page.getByRole('heading', { name: en.restoring_done_title })).toBeVisible({
            timeout: 40_000,
        })
        expect(server.stops()).toBe(1)
        await expectNoAccessibilityViolations(page)

        await page.getByText(en.restoring_done_action, { exact: true }).click()
        await page.getByRole('textbox', { name: en.auth_email }).fill(email)
        await page.locator('input[type="password"]').fill(password)
        await page.keyboard.press('Enter')
        // Deliveries wait here until somebody says that the restored state is right.
        await expect(page.getByRole('button', { name: en.recovery_resume })).toBeVisible({
            timeout: 30_000,
        })
        expect(await projectNames()).toEqual(['Before the backup'])
    } finally {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await server.end()
    }
})
