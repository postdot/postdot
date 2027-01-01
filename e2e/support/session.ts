import { randomUUID } from 'node:crypto'

import { expect, type BrowserContext, type Page } from '@playwright/test'

import { fromStudio } from './origin'

export interface E2ESessionAccount {
    readonly email: string
    readonly name: string
    readonly password: string
    readonly userId: string
}

interface CachedAdminSession {
    readonly account: E2ESessionAccount
    readonly cookies: Awaited<ReturnType<BrowserContext['cookies']>>
    readonly key: string
}

let cachedAdmin: CachedAdminSession | undefined

function currentServerKey(): string {
    return `${process.env.POSTDOT_E2E_API_PORT ?? ''}:${process.env.POSTDOT_E2E_WEB_PORT ?? ''}:${process.env.POSTDOT_E2E_DATA_DIRECTORY ?? ''}`
}

/**
 * Authenticates `page`'s browser context as a shared worker-scoped admin user.
 *
 * The first call in a worker signs up once through the real `/api/auth/sign-up/email`
 * endpoint and caches the resulting session cookies. Subsequent tests inject those
 * cookies into their fresh `BrowserContext` without repeating scrypt password hashing
 * or booting `/setup`, while keeping `localStorage`, `sessionStorage`, IndexedDB, and
 * project data completely isolated per test.
 *
 * Only use this for tests that do not sign out or mutate user-level account state
 * (password, 2FA, passkeys, personal API keys, or user-global project counts).
 */
export async function authenticateAsAdmin(page: Page): Promise<E2ESessionAccount> {
    const key = currentServerKey()
    if (cachedAdmin?.key === key) {
        await page.context().addCookies(cachedAdmin.cookies)
        return cachedAdmin.account
    }

    const suffix = randomUUID().slice(0, 8)
    const account = await signUpFreshAccount(page, {
        email: `e2e-admin-${suffix}@postdot.local`,
        name: `E2E admin ${suffix}`,
        password: 'e2e-shared-admin-password',
    })
    const cookies = await page.context().cookies()
    cachedAdmin = { account, cookies, key }
    return account
}

/**
 * Creates a fresh user account directly through `/api/auth/sign-up/email` without
 * first navigating to `/` or `/setup`. Use when a test mutates user-level state,
 * signs out, or asserts on user-wide collections.
 */
export async function signUpFreshAccount(
    page: Page,
    options: {
        readonly email?: string
        readonly name?: string
        readonly password?: string
    } = {}
): Promise<E2ESessionAccount> {
    const suffix = randomUUID().slice(0, 8)
    const email = options.email ?? `e2e-user-${suffix}@postdot.local`
    const name = options.name ?? `E2E user ${suffix}`
    const password = options.password ?? 'e2e-user-fixture-password'
    const response = await page.request.post('/api/auth/sign-up/email', {
        data: { email, name, password },
    })
    expect(response.status()).toBe(200)
    const body = (await response.json()) as { user: { id: string } }
    return { email, name, password, userId: body.user.id }
}

/**
 * Authenticates via the shared worker admin session and creates a fresh isolated
 * project through `POST /api/projects`. Never navigates to `/setup` or `/overview`
 * unless `navigateToOverview` is requested.
 */
export async function createAuthenticatedProject(
    page: Page,
    options: {
        readonly name?: string
        readonly timeZone?: string
        readonly workspaceId?: string
        readonly freshWorkspaceName?: string
        readonly freshAccount?: boolean
        readonly email?: string
        readonly accountName?: string
        readonly password?: string
        readonly navigateToOverview?: boolean
    } = {}
): Promise<{
    readonly account: E2ESessionAccount
    readonly projectId: string
    readonly projectName: string
    readonly workspaceId: string
}> {
    const account = options.freshAccount
        ? await signUpFreshAccount(page, {
              email: options.email,
              name: options.accountName,
              password: options.password,
          })
        : await authenticateAsAdmin(page)
    let workspaceId = options.workspaceId
    if (workspaceId === undefined && options.freshWorkspaceName !== undefined) {
        const workspaceResponse = await page.request.post('/api/workspaces', {
            data: { name: options.freshWorkspaceName },
        })
        expect(workspaceResponse.status()).toBe(201)
        const workspaceBody = (await workspaceResponse.json()) as { workspace: { id: string } }
        workspaceId = workspaceBody.workspace.id
    }

    const projectName = options.name ?? `E2E project ${randomUUID().slice(0, 8)}`
    const projectResponse = await page.request.post('/api/projects', {
        data: {
            name: projectName,
            ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
            ...(workspaceId === undefined ? {} : { workspaceId }),
        },
    })
    expect(projectResponse.status()).toBe(201)
    const projectBody = (await projectResponse.json()) as {
        project: { id: string; workspaceId: string }
    }
    const projectId = projectBody.project.id

    if (options.navigateToOverview) {
        await page.goto(`/dashboard/projects/${projectId}/overview`)
        await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/overview$`))
    }

    return {
        account,
        projectId,
        projectName,
        workspaceId: projectBody.project.workspaceId,
    }
}

const defaultTestPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
)

/**
 * Uploads one media asset directly through the reserve, upload, and finalize API
 * instead of driving the media library dialog when upload UI is not under test.
 */
export async function uploadProjectMedia(
    page: Page,
    projectId: string,
    filename: string,
    options: {
        readonly bytes?: Buffer
        readonly contentType?: string
        readonly defaultAccessibilityText?: string
    } = {}
): Promise<string> {
    const bytes = options.bytes ?? defaultTestPng
    const reserved = await page.request.post(`/api/projects/${projectId}/media/uploads`, {
        data: {
            originalFilename: filename,
            contentType: options.contentType ?? 'image/png',
            expectedSize: bytes.byteLength,
            ...(options.defaultAccessibilityText === undefined
                ? {}
                : { defaultAccessibilityText: options.defaultAccessibilityText }),
        },
    })
    expect(reserved.status()).toBe(201)
    const intent = (await reserved.json()) as { upload: { intentId: string } }

    const uploaded = await page.request.put(
        `/api/projects/${projectId}/media/uploads/${intent.upload.intentId}`,
        { data: bytes }
    )
    expect(uploaded.status()).toBe(200)

    const finalized = await page.request.post(
        `/api/projects/${projectId}/media/uploads/${intent.upload.intentId}/finalize`
    )
    expect(finalized.status()).toBe(200)
    const finalizedBody = (await finalized.json()) as {
        status: 'ready' | 'failed'
        media: { asset: { id: string } }
    }
    expect(finalizedBody.status).toBe('ready')
    return finalizedBody.media.asset.id
}

/**
 * Signs up a fresh account and accepts an organization/project invitation through
 * the API, avoiding multi-page `/invite` -> `/login` -> `/overview` UI setup when
 * the invitation UI itself is not under test.
 */
export async function signUpAndAcceptInvitation(
    page: Page,
    invitationId: string,
    account: {
        readonly email: string
        readonly name: string
        readonly password: string
    }
): Promise<E2ESessionAccount> {
    const created = await signUpFreshAccount(page, account)
    const accepted = await page.request.post('/api/auth/organization/accept-invitation', {
        headers: fromStudio,
        data: { invitationId },
    })
    expect(accepted.status()).toBe(200)
    return created
}

/**
 * A second person of a project, invited as people are: a plain member of the workspace. An account
 * that signs up by itself here owns the workspace, and nothing can close its projects to it.
 */
export async function joinProject(
    page: Page,
    inviter: Page['request'],
    projectId: string,
    account: { readonly email: string; readonly name: string; readonly password: string }
): Promise<E2ESessionAccount> {
    const invited = await inviter.post(`/api/projects/${projectId}/invitations`, {
        headers: fromStudio,
        data: { email: account.email, role: 'editor' },
    })
    expect(invited.status()).toBe(201)
    const { invitation } = (await invited.json()) as { invitation: { id: string } }
    return signUpAndAcceptInvitation(page, invitation.id, account)
}

/** Opens the plan as a list: one sidebar entry, two views. */
export async function openPlanningList(page: Page) {
    await page.getByRole('link', { name: 'Planning', exact: true }).first().click()
    await page
        .getByRole('navigation', { name: 'Planning', exact: true })
        .getByRole('link', { name: 'List', exact: true })
        .click()
    await expect(page).toHaveURL(/\/queue(?:\?.*)?$/)
}
