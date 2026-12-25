import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { AxeBuilder } from './support/accessibility'
import { createAuthenticatedProject } from './support/session'

const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

interface SharedFile {
    readonly name: string
    readonly type: string
}

/** Installing Studio is the browser's part; its event is what gives Studio the share worker. */
async function installStudio(page: Page) {
    await page.goto('/login')
    await expect(
        page.getByRole('button', { name: en.auth_sign_in_button, exact: true })
    ).toBeVisible()
    await page.evaluate(async () => {
        window.dispatchEvent(new Event('appinstalled'))
        while (
            (await navigator.serviceWorker.getRegistration('/dashboard/share'))?.active?.state !==
            'activated'
        )
            await new Promise(resolve => setTimeout(resolve, 20))
    })
}

/** The same navigation the browser makes for a share target: a multipart form, posted. */
async function shareToStudio(
    page: Page,
    fields: Readonly<Record<string, string>>,
    files: readonly SharedFile[]
) {
    await page.evaluate(
        ({ fields, files, png }) => {
            const form = document.createElement('form')
            form.action = '/dashboard/share'
            form.method = 'post'
            form.enctype = 'multipart/form-data'
            for (const [name, value] of Object.entries(fields)) {
                const input = document.createElement('input')
                input.type = 'hidden'
                input.name = name
                input.value = value
                form.append(input)
            }
            const bytes = Uint8Array.from(atob(png), character => character.charCodeAt(0))
            const transfer = new DataTransfer()
            for (const { name, type } of files)
                transfer.items.add(new File([bytes], name, { type }))
            const input = document.createElement('input')
            input.type = 'file'
            input.name = 'files'
            input.multiple = true
            input.files = transfer.files
            form.append(input)
            document.body.append(form)
            form.submit()
        },
        { fields, files, png }
    )
}

test('a link and a picture shared while signed out fill the composer after sign-in', async ({
    page,
}) => {
    const { account, projectId, projectName, workspaceId } = await createAuthenticatedProject(
        page,
        { freshAccount: true, name: 'Harbour news' }
    )
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Hand channel' },
    })
    expect(channel.status()).toBe(201)
    await createSecondProject(page, workspaceId)
    await page.context().clearCookies()

    await installStudio(page)
    await shareToStudio(page, { title: 'A morning at sea', url: 'https://example.test/sea' }, [
        { name: 'sea.png', type: 'image/png' },
    ])

    await expect(page).toHaveURL(/\/login\?continue=/)
    await page.getByLabel(en.auth_email, { exact: true }).fill(account.email)
    await page.getByLabel(en.auth_password, { exact: true }).fill(account.password)
    await page.getByRole('button', { name: en.auth_sign_in_button, exact: true }).click()

    await expect(page).toHaveURL(/\/dashboard\/share$/)
    const words = 'A morning at sea\nhttps://example.test/sea'
    await expect(page.getByLabel(en.csv_import_column_text, { exact: true })).toHaveValue(words)
    await expect(page.getByRole('img', { name: 'sea.png' })).toBeVisible()
    expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([])

    await page.getByRole('combobox', { name: en.nav_project, exact: true }).click()
    await page.getByRole('option', { name: projectName }).click()
    // Until the person chooses, nothing left this device.
    const media = () => page.request.get(`/api/projects/${projectId}/media`)
    expect(((await (await media()).json()) as { media: unknown[] }).media).toEqual([])
    await page.locator('main').getByRole('button', { name: en.nav_new_publication }).click()

    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/publications/new$`))
    const body = page.getByRole('textbox', { name: en.publication_new_source_content, exact: true })
    await expect(body).toContainText('A morning at sea')
    await expect(body).toContainText('https://example.test/sea')
    await expect(page.getByRole('button', { name: 'View sea.png' })).toBeVisible()

    // Used once: the page has nothing more to offer.
    await page.goto('/dashboard/share')
    await expect(page.getByText(en.capture_missing_title)).toBeVisible()
})

test('a share whose picture fails to upload keeps its words and becomes an idea', async ({
    page,
}) => {
    const { projectId } = await createAuthenticatedProject(page, { freshAccount: true })
    await installStudio(page)
    let refuse = true
    await page.route(
        url => url.pathname === `/api/projects/${projectId}/media/uploads`,
        route => (refuse ? route.abort() : route.fallback())
    )
    await shareToStudio(page, { text: 'Keep the quiet harbour' }, [
        { name: 'harbour.png', type: 'image/png' },
        { name: 'harbour.xyz', type: 'image/x-unknown' },
    ])

    await expect(page.getByText(/harbour\.xyz/)).toBeVisible()
    const idea = page.locator('main').getByRole('button', { name: en.ideas_capture_label })
    await idea.click()
    await expect(page.getByRole('alert')).toContainText('harbour.png')
    await expect(page.getByLabel(en.csv_import_column_text, { exact: true })).toHaveValue(
        'Keep the quiet harbour'
    )

    refuse = false
    await idea.click()
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/ideas$`))
    await expect(page.locator('main').getByText('Keep the quiet harbour').first()).toBeVisible()
})

async function createSecondProject(page: Page, workspaceId: string) {
    const response = await page.request.post('/api/projects', {
        data: { name: 'Another project', workspaceId },
    })
    expect(response.status()).toBe(201)
}
