import { randomUUID } from 'node:crypto'

import { expect, type Page } from '@playwright/test'

import { fromStudio } from './support/origin'
import { joinProject } from './support/session'

export async function accounts(page: Page, editor: 'legacy' | 'default' = 'legacy') {
    const suffix = randomUUID()
    const password = 'account-isolation-password'
    const ownerEmail = `owner-${suffix}@example.test`
    const memberEmail = `member-${suffix}@example.test`
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: { name: 'Original author', email: ownerEmail, password },
    })
    expect(signup.status()).toBe(200)
    const origin = new URL(signup.url()).origin
    const owner = (await signup.json()).user as { id: string }
    const browser = page.context().browser()!
    const [made, admin, member] = await Promise.all([
        page.request.post('/api/projects', {
            data: { name: 'Shared recovery desk' },
        }),
        browser.newContext({ baseURL: origin }),
        browser.newContext({ baseURL: origin }),
    ])
    expect(made.status()).toBe(201)
    const { project } = await made.json()
    const [channelResponse, adminSignIn] = await Promise.all([
        page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name: 'Manual destination' },
        }),
        admin.request.post('/api/auth/sign-in/email', {
            headers: fromStudio,
            data: { email: ownerEmail, password },
        }),
    ])
    expect(channelResponse.status()).toBe(201)
    expect(adminSignIn.status()).toBe(200)
    const joining = await member.newPage()
    const { userId } = await joinProject(joining, admin.request, project.id, {
        name: 'Second author',
        email: memberEmail,
        password,
    })
    await joining.close()
    const second = { id: userId }
    return {
        owner,
        second,
        ownerEmail,
        memberEmail,
        password,
        admin,
        member,
        project,
        url: `/dashboard/projects/${project.id}/publications/new${editor === 'legacy' ? '?editor=legacy' : ''}`,
        endpoint: `/api/projects/${project.id}/publication-composer-draft`,
        close: async () => {
            await admin.close()
            await member.close()
        },
    }
}

export async function login(
    page: Page,
    email: string,
    password: string,
    labels = { email: 'Email', password: 'Password', submit: 'Sign in' }
) {
    await page.getByLabel(labels.email, { exact: true }).fill(email)
    await page.getByLabel(labels.password, { exact: true }).fill(password)
    await page.getByRole('button', { name: labels.submit, exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard/)
}
