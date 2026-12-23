import { expect, test, type Locator, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

async function openBlankImage(page: Page) {
    const { projectId } = await createAuthenticatedProject(page)
    await page.goto(`/dashboard/projects/${projectId}/media`)
    await page.getByRole('button', { name: 'Create image', exact: true }).first().click()
    const editor = page.locator('[data-image-editor="true"]')
    const canvas = editor.locator('[data-image-canvas="true"]')
    await expect(canvas).toBeVisible()
    const box = (await canvas.boundingBox())!
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    /** Draws a square of 80 px around a point, given from the middle of the view. */
    const draw = async (tool: string, dx: number) => {
        await page.keyboard.press(tool)
        await page.mouse.move(middle.x + dx - 40, middle.y - 40)
        await page.mouse.down()
        await page.mouse.move(middle.x + dx + 40, middle.y + 40, { steps: 4 })
        await page.mouse.up()
    }
    const at = (dx: number, dy = 0) => [middle.x + dx, middle.y + dy] as const
    const rows = editor.locator('[data-layer-row]')
    return { editor, rows, draw, at }
}

const field = (editor: Locator, name: string) => editor.getByRole('spinbutton', { name })

test('objects are grouped, moved together, hidden and copied as one', async ({ page }) => {
    const { editor, rows, draw, at } = await openBlankImage(page)
    await draw('r', -100)
    await draw('o', 100)
    await expect(rows).toHaveCount(2)

    await page.mouse.click(...at(-100))
    await page.keyboard.down('Shift')
    await page.mouse.click(...at(100))
    await page.keyboard.up('Shift')
    await page.keyboard.press('Control+g')
    // One row for the group, and its two members under it.
    await expect(rows).toHaveCount(3)
    await expect(rows.first()).toHaveAttribute('data-layer-row', 'group')

    // A press on one member moves both; a double click goes inside, to one of them.
    await page.keyboard.press('Escape')
    const x = field(editor, `${en.image_position_label} X`)
    const readX = async (dx: number) => {
        await page.mouse.dblclick(...at(dx))
        const value = Number(await x.inputValue())
        await page.keyboard.press('Escape')
        return value
    }
    const [square, circle] = [await readX(-100), await readX(100)]
    await page.mouse.move(...at(-100))
    await page.mouse.down()
    await page.keyboard.down('Control')
    await page.mouse.move(...at(-60, 30), { steps: 4 })
    await page.mouse.up()
    await page.keyboard.up('Control')
    await page.keyboard.press('Escape')
    const moved = (await readX(-60)) - square
    expect(moved).toBeGreaterThan(10)
    expect((await readX(140)) - circle).toBe(moved)

    // Copied from the list, pasted from the keyboard: a second group, not two loose objects.
    await rows.first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: new RegExp(`^${en.common_copy}`) }).click()
    await page.keyboard.press('Control+v')
    await expect(rows).toHaveCount(6)
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Control+v')
    await expect(rows).toHaveCount(9)
    await expect(editor.locator('[data-layer-row="group"]')).toHaveCount(3)

    await page.keyboard.press('Control+Shift+g')
    await expect(rows).toHaveCount(8)
    await page.keyboard.press('Delete')
    await expect(rows).toHaveCount(6)

    // The eye is there without looking for it, and hides the whole group.
    const hide = rows.first().getByRole('button', { name: new RegExp(`^${en.image_hide_label}`) })
    await expect(hide).toBeVisible()
    await hide.click()
    await expect(
        editor.getByRole('button', { name: new RegExp(`^${en.image_show_label}`) })
    ).toHaveCount(3)
})

test('a color is typed in place, or taken from the image', async ({ page }) => {
    const { editor, draw, at } = await openBlankImage(page)
    await draw('r', -100)
    const code = editor.getByRole('textbox', {
        name: `${en.image_fill_label}, ${en.image_color_hex_label}`,
    })
    await code.fill('1a7f64')
    await expect(
        editor.getByRole('button', { name: `${en.image_fill_label}, #1A7F64` })
    ).toBeVisible()
    await page.keyboard.press('Enter')

    await draw('o', 100)
    await editor.getByRole('button', { name: new RegExp(`^${en.image_fill_label}, #`) }).click()
    await page.getByRole('button', { name: en.image_color_pick_label }).click()
    await page.mouse.move(...at(-100))
    await page.mouse.click(...at(-100))
    await expect(code).toHaveValue(/^1a7f64$/iu)

    // I does the same without opening anything; Escape gives up without touching the color.
    await page.keyboard.press('i')
    await page.keyboard.press('Escape')
    await expect(code).toHaveValue(/^1a7f64$/iu)
    await page.keyboard.press('i')
    await page.mouse.click(...at(0, 60))
    await expect(code).toHaveValue(/^ffffff$/iu)
})

test('several objects are resized as one picture', async ({ page }) => {
    const { editor, draw, at } = await openBlankImage(page)
    await draw('r', -100)
    await draw('r', 100)
    const width = field(editor, en.image_width_label)
    const before = Number(await width.inputValue())
    await page.keyboard.press('Control+a')
    await page.mouse.move(...at(140, 40))
    await page.mouse.down()
    await page.mouse.move(...at(280, 80), { steps: 6 })
    await page.mouse.up()
    await page.keyboard.press('Escape')
    await page.mouse.click(...at(-100))
    expect(Number(await width.inputValue()) / before).toBeCloseTo(1.5, 1)
})
