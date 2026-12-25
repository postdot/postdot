import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

// WebMCP is a trial of some browsers. The test gives the page the object they add, then acts as
// the agent would: through the tools Studio offered, against the real server.

interface Offered {
    readonly name: string
    readonly execute: (input: object) => Promise<unknown>
}

const names = (page: Page) =>
    page.evaluate(() =>
        (window as unknown as { offered: Offered[] }).offered.map(each => each.name)
    )

const call = (page: Page, name: string, input: object = {}) =>
    page.evaluate(
        async ([tool, given]) => {
            const { offered } = window as unknown as { offered: Offered[] }
            try {
                return await offered.find(each => each.name === tool)!.execute(given)
            } catch (error) {
                return { refused: (error as Error).message }
            }
        },
        [name, input] as const
    )

test('an agent of the browser prepares a post and never publishes it, once Labs allows it', async ({
    page,
}) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => {
        const offered: Offered[] = []
        Object.assign(window, { offered })
        // A browser that has its own would keep what Studio offers to itself.
        Object.defineProperty(document, 'modelContext', {
            value: {
                async registerTool(tool: Offered, { signal }: { signal: AbortSignal }) {
                    offered.push(tool)
                    signal.addEventListener('abort', () => offered.splice(offered.indexOf(tool), 1))
                },
            },
        })
    })
    const { projectId } = await createAuthenticatedProject(page, { name: 'Agent desk' })
    const overview = `/dashboard/projects/${projectId}/overview`
    const toggle = async (enabled: boolean) =>
        expect(
            (
                await page.request.put('/api/settings/labs', {
                    data: { features: [{ id: 'studio-page-tools', enabled }] },
                })
            ).status()
        ).toBe(200)

    await page.goto(overview)
    await expect(page.locator('main').first()).toBeVisible()
    expect(await names(page)).toEqual([])

    await toggle(true)
    try {
        await page.goto(overview)
        await expect.poll(() => names(page)).toContain('postdot_write_post')
        expect((await names(page)).filter(name => /publish|schedule|delete/.test(name))).toEqual([])
        expect(await call(page, 'postdot_context')).toMatchObject({
            project: { name: 'Agent desk' },
        })
        expect(await call(page, 'postdot_write_post', { text: 7 })).toMatchObject({
            refused: expect.stringContaining('"text"'),
        })

        await call(page, 'postdot_write_post', { text: 'Written by the agent' })
        const editor = page.getByRole('textbox', {
            name: en.publication_new_source_content,
            exact: true,
        })
        await expect(editor).toHaveText('Written by the agent')
        // The page is open already: a second text joins the first.
        await call(page, 'postdot_write_post', { text: 'And again' })
        await expect(editor).toContainText('Written by the agent')
        await expect(editor).toContainText('And again')

        await call(page, 'postdot_save_idea', { text: 'An idea for later' })
        const { ideas } = (await (
            await page.request.get(`/api/projects/${projectId}/ideas`)
        ).json()) as { ideas: unknown[] }
        expect(ideas).toHaveLength(1)
        const { publications } = (await (
            await page.request.get(`/api/projects/${projectId}/publications`)
        ).json()) as { publications: unknown[] }
        expect(publications).toHaveLength(0)
    } finally {
        await toggle(false)
    }
})
