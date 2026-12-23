import { expect, test } from '@playwright/test'

import { authenticateAsAdmin, createAuthenticatedProject } from './support/session'

test('somebody without a Postdot session answers a connection link asked for with a key', async ({
    page,
    browser,
}) => {
    await authenticateAsAdmin(page)
    const { projectId } = await createAuthenticatedProject(page)
    const application = await page.request.post('/api/settings/provider-applications', {
        data: {
            providerId: 'x',
            name: 'Connection link',
            clientId: 'connection-link-client',
            clientSecret: 'connection-link-secret',
        },
    })
    expect(application.ok(), await application.text()).toBe(true)
    const created = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Harbour desk', profile: 'x' },
    })
    const { channel } = (await created.json()) as { channel: { id: string } }
    const key = await page.request.post('/api/api-keys', {
        data: { name: 'Agent', permissions: { project: ['read'], channel: ['manage'] } },
    })
    const { token } = (await key.json()) as { token: string }

    const person = await browser.newContext({ locale: 'en-US' })
    try {
        const links = `/api/projects/${projectId}/channels/${channel.id}/connection-links`
        const headers = { authorization: `Bearer ${token}` }
        const saved = (await application.json()) as { application: { id: string } }
        const asked = await person.request.post(links, {
            headers,
            data: { providerApplicationId: saved.application.id },
        })
        expect(asked.status(), await asked.text()).toBe(201)
        const { link, url } = (await asked.json()) as { link: { id: string }; url: string }

        const visitor = await person.newPage()
        // The network is the one thing that is not real here: it refuses the account.
        await visitor.route('https://x.com/**', route => {
            const asked = new URL(route.request().url()).searchParams
            const back = new URL(asked.get('redirect_uri')!)
            back.searchParams.set('error', 'access_denied')
            back.searchParams.set('state', asked.get('state')!)
            return route.fulfill({
                contentType: 'text/html',
                body: `<a href="${back.toString().replaceAll('&', '&amp;')}">Cancel</a>`,
            })
        })
        await visitor.goto(url)
        await expect(visitor.getByText('Harbour desk')).toBeVisible()
        await visitor.getByRole('button', { name: /^Continue to/ }).click()
        await visitor.getByRole('link', { name: 'Cancel' }).click()

        await expect(visitor.getByRole('alert')).toContainText('was not approved')
        await expect(visitor.getByRole('button', { name: 'Try again' })).toBeVisible()
        const state = await person.request.get(`${links}/${link.id}`, { headers })
        expect(await state.json()).toMatchObject({
            link: { state: 'waiting', lastOutcome: 'authorization_denied' },
        })
        // The page gave no session: the web app still asks this person to sign in.
        expect((await person.request.get('/api/projects')).status()).toBe(401)
    } finally {
        await person.close()
    }
})
