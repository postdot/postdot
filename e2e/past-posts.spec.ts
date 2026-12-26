import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { isSafeE2EDataDirectory } from '../scripts/e2e-runtime'
import { AxeBuilder } from './support/accessibility'
import { createAuthenticatedProject } from './support/session'

// Past posts, on the server as it is, from a fake Mastodon and a fake Bluesky that answer in the
// shapes of the real ones: scripts/e2e-fake-networks.ts says what each account published.

const receiver = () => `http://127.0.0.1:${process.env.POSTDOT_E2E_RECEIVER_PORT}`
const shots = process.env.POSTDOT_PAST_POSTS_SHOTS

function connect(projectId: string, ...account: [network: string, id: string, name: string]) {
    const directory = process.env.POSTDOT_E2E_DATA_DIRECTORY
    if (!isSafeE2EDataDirectory(directory)) throw new Error('Unsafe fixture directory')
    const [network, id, name] = account
    const result = spawnSync(
        'bun',
        [
            'scripts/e2e-connect-account.ts',
            join(directory, 'postdot.sqlite'),
            projectId,
            network,
            id,
            name,
            ...(network === 'mastodon' ? [receiver()] : []),
        ],
        { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } }
    )
    expect(result.stderr).toBe('')
    return result.stdout.trim()
}
const shot = async (page: Page, name: string) => {
    if (shots === undefined) return
    await page.evaluate(() =>
        Promise.allSettled(document.getAnimations().map(animation => animation.finished))
    )
    await page.screenshot({ path: join(shots, `${name}.png`) })
}
const menu = (page: Page, channel: string) =>
    page.getByRole('button', { name: en.channel_manage.replace('{channel}', channel) })
async function choose(page: Page, channel: string, action: string) {
    await menu(page, channel).click()
    await page.getByRole('menuitem', { name: action, exact: true }).click()
}
const count = (page: Page) => page.getByRole('dialog').locator('[data-past-posts-count]')

interface Summary {
    readonly id: string
    readonly postId: string
    readonly channelId: string
    readonly externalId: string
}

test('two accounts bring what they published, twice, and take it back', async ({ page }) => {
    test.setTimeout(120_000)
    const { projectId } = await createAuthenticatedProject(page, {
        name: 'Field notes',
        freshAccount: true,
        email: `past-posts-${randomUUID()}@example.test`,
    })
    const mastodon = connect(projectId, 'mastodon', '42', 'Coast on Mastodon')
    const bluesky = connect(projectId, 'bluesky', 'did:plc:ada', 'Coast on Bluesky')
    const posts = async () =>
        (
            (await (await page.request.get(`/api/projects/${projectId}/publications`)).json()) as {
                publications: Summary[]
            }
        ).publications

    await page.goto(`/dashboard/projects/${projectId}/channels`)
    // Offered once, on the row of an account that was just connected.
    const row = page.locator(`[data-channel-row="${mastodon}"]`)
    await expect(row.getByText(en.past_posts_offer_note)).toBeVisible()
    await shot(page, '1-offer')
    await row.getByRole('button', { name: en.past_posts_action }).click()
    const dialog = page.getByRole('dialog')
    await expect(
        dialog.getByRole('radio', { name: en.past_posts_range_months_label })
    ).toBeChecked()
    await expect(dialog.getByRole('switch', { name: en.past_posts_pictures_label })).toBeChecked()
    await shot(page, '2-form')
    expect((await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations).toEqual(
        []
    )
    await dialog.getByRole('button', { name: en.past_posts_start_label }).click()
    await expect(count(page)).toHaveAttribute('data-past-posts-count', '4')
    await expect(dialog.getByRole('link', { name: en.planning_title })).toBeVisible()
    await shot(page, '3-done')
    await page.keyboard.press('Escape')
    await expect(row.getByText(en.past_posts_offer_note)).toHaveCount(0)

    await choose(page, 'Coast on Bluesky', en.past_posts_action)
    await dialog.getByRole('button', { name: en.past_posts_start_label }).click()
    await expect(count(page)).toHaveAttribute('data-past-posts-count', '2')
    await page.keyboard.press('Escape')

    // The post in common has two channels; the thread is one post; the repost stayed out.
    const first = await posts()
    const of = (externalId: string) => first.find(item => item.externalId === externalId)
    expect(first).toHaveLength(6)
    expect(new Set(first.map(item => item.postId)).size).toBe(5)
    expect(of('199')!.postId).toBe(of('at://did:plc:ada/app.bsky.feed.post/common')!.postId)
    expect(of('197')).toBeUndefined()
    expect(of('198')).toBeUndefined()
    const thread = await page.request.get(
        `/api/projects/${projectId}/publications/${of('196')!.id}/editor`
    )
    expect(await thread.json()).toMatchObject({
        editor: { draft: { content: { thread: [{ text: 'And the second part.' }] } } },
    })

    // The picture was copied, with its description.
    await page.goto(`/dashboard/projects/${projectId}/publications/${of('194')!.id}`)
    await expect(page.getByRole('img', { name: 'A small harbour' }).first()).toBeVisible()
    await shot(page, '4-post')

    // What followers alone can read stays off the page that everybody opens.
    const name = `coast-${randomUUID().slice(0, 8)}`
    const page0 = await page.request.put(`/api/projects/${projectId}/links-page`, {
        data: { revision: 0, name, enabled: true, content: { channelIds: [mastodon, bluesky] } },
    })
    expect(page0.status()).toBe(200)
    const visited = await (await page.request.get(`/l/${name}`)).text()
    expect(visited).toContain('The harbour at noon.')
    expect(visited).not.toContain('For followers only.')

    // A second time adds nothing.
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await choose(page, 'Coast on Mastodon', en.past_posts_action)
    await dialog.getByRole('button', { name: en.past_posts_newer_label }).click()
    await dialog.getByRole('button', { name: en.past_posts_start_label }).click()
    await expect(dialog.getByText(en.past_posts_none_note)).toBeVisible()
    await page.keyboard.press('Escape')
    expect(await posts()).toHaveLength(6)

    await choose(page, 'Coast on Mastodon', en.past_posts_remove_action)
    await expect(
        dialog.getByText(en.past_posts_remove_network_message.replace('{network}', 'Mastodon'))
    ).toBeVisible()
    await shot(page, '5-remove')
    await dialog.getByRole('button', { name: en.past_posts_remove_action }).click()
    await expect(page.getByText(en.past_posts_removed_label).first()).toBeVisible()
    const left = await posts()
    expect(left.map(item => item.channelId)).toEqual([bluesky, bluesky])
})

test('an import goes on without the page, and stops when it is told to', async ({ page }) => {
    const { projectId } = await createAuthenticatedProject(page, {
        name: 'Field notes',
        freshAccount: true,
        email: `past-posts-${randomUUID()}@example.test`,
    })
    const channelId = connect(projectId, 'mastodon', '77', 'Tides')
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await choose(page, 'Tides', en.past_posts_action)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: en.past_posts_start_label }).click()
    await expect(dialog.getByText(en.past_posts_running_note)).toBeVisible()
    await expect(count(page)).not.toHaveAttribute('data-past-posts-count', '0')
    await shot(page, '6-running')
    await dialog.getByRole('button', { name: en.common_close, exact: true }).last().click()
    const row = page.locator(`[data-channel-row="${channelId}"]`)
    const follow = row.getByRole('button', {
        name: new RegExp(en.past_posts_row_label.replace('{count}', '\\d+')),
    })
    await expect(follow).toBeVisible()
    await shot(page, '7-row')

    await page.reload()
    await follow.click()
    await dialog.getByRole('button', { name: en.past_posts_stop_label }).click()
    await expect(dialog.getByText(en.past_posts_stopped_note)).toBeVisible()
    await shot(page, '8-stopped')
    await dialog.getByRole('button', { name: en.common_continue }).click()
    await expect(count(page)).toHaveAttribute('data-past-posts-count', '120', { timeout: 15_000 })
})
