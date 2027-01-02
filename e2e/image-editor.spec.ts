import { readFile } from 'node:fs/promises'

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

test('groups go inside groups, and are named', async ({ page }) => {
    const { editor, rows, draw, at } = await openBlankImage(page)
    await draw('r', -200)
    await draw('o', -60)
    await draw('r', 100)
    const press = async (dx: number, extend = false) => {
        if (extend) await page.keyboard.down('Shift')
        await page.mouse.click(...at(dx))
        if (extend) await page.keyboard.up('Shift')
    }
    await press(-200)
    await press(-60, true)
    await page.keyboard.press('Control+g')
    await page.keyboard.press('F2')
    const name = editor.getByRole('textbox', { name: en.channel_rename }).locator('visible=true')
    await expect(name).toBeFocused()
    await name.fill('Header')
    await name.press('Enter')
    await press(100, true)
    await page.keyboard.press('Control+g')

    // The group in the group, its two members, and the third object beside it.
    await expect(rows).toHaveCount(5)
    const inner = rows.filter({ hasText: 'Header' })
    await expect(inner).toHaveAttribute('data-layer-row', 'group')

    // Each double click goes one level deeper.
    const pressed = editor.locator('[data-layer-row] button[aria-pressed="true"]')
    await page.keyboard.press('Escape')
    await press(-200)
    await expect(pressed).toHaveCount(5)
    await page.mouse.dblclick(...at(-200))
    await expect(pressed).toHaveCount(3)
    await page.waitForTimeout(600)
    await page.mouse.dblclick(...at(-200))
    await expect(pressed).toHaveCount(1)

    // Its own name, given from the list.
    await rows.last().getByRole('button').first().dblclick()
    await page.keyboard.type('Logo')
    await page.keyboard.press('Enter')
    await expect(rows.last()).toContainText('Logo')

    // One level is taken apart at a time.
    await rows.first().click()
    await page.keyboard.press('Control+Shift+g')
    await expect(rows).toHaveCount(4)
    await expect(inner).toHaveCount(1)

    // The tool in hand stays readable under the pointer.
    const select = editor.locator('[data-image-tool="select"]')
    const colors = () =>
        select.evaluate(item => {
            const { color, backgroundColor } = getComputedStyle(item)
            return [color, backgroundColor]
        })
    await page.mouse.move(...at(0, 200))
    await expect(select).toHaveAttribute('aria-pressed', 'true')
    const atRest = await colors()
    await select.hover()
    await page.waitForTimeout(300)
    expect(await colors()).toEqual(atRest)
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
    await expect(width).toBeHidden()
    await page.mouse.move(...at(140, 40))
    await page.mouse.down()
    await page.mouse.move(...at(280, 80), { steps: 6 })
    await page.mouse.up()
    await page.keyboard.press('Escape')
    await page.mouse.click(...at(-100))
    await expect.poll(async () => Number(await width.inputValue()) / before).toBeCloseTo(1.5, 1)
})

/** The color drawn at a point of the view. */
const pixel = (page: Page, [x, y]: readonly [number, number]) =>
    page.locator('[data-image-canvas="true"] > canvas').evaluate(
        (canvas: HTMLCanvasElement, at) => {
            const box = canvas.getBoundingClientRect()
            const ratio = canvas.width / box.width
            const { data } = canvas
                .getContext('2d')!
                .getImageData((at.x - box.x) * ratio, (at.y - box.y) * ratio, 1, 1)
            return [data[0]!, data[1]!, data[2]!]
        },
        { x, y }
    )

test('an object casts a shadow, goes out of focus and takes grain', async ({ page }) => {
    const { editor, draw, at } = await openBlankImage(page)
    await draw('r', 0)
    const under = at(0, 44)
    expect(await pixel(page, under)).toEqual([255, 255, 255])
    await editor.getByRole('button', { name: `${en.common_add}, ${en.image_shadow_label}` }).click()
    await expect.poll(async () => (await pixel(page, under))[0]).toBeLessThan(235)
    const shadowed = (await pixel(page, under))[0]!

    // Out of focus, its edge spreads outside: the same place takes some of its color.
    const blur = field(editor, en.image_blur_soft_label).last()
    await blur.fill('40')
    await blur.press('Enter')
    await expect
        .poll(async () => {
            const [red, , blue] = await pixel(page, under)
            return blue! - red!
        })
        .toBeGreaterThan(20)
    expect(shadowed).toBeGreaterThan(0)
    await blur.fill('0')
    await blur.press('Enter')

    // Grain makes neighbors differ inside a plain fill.
    const inside = async () => {
        const seen = new Set<string>()
        for (let step = 0; step < 6; step += 1) seen.add((await pixel(page, at(step * 3))).join())
        return seen.size
    }
    expect(await inside()).toBe(1)
    const grain = editor.getByRole('slider', { name: en.image_grain_label })
    await grain.focus()
    await grain.press('End')
    await expect.poll(inside).toBeGreaterThan(3)
})

test('the page is pulled by its edges, and shown whole again with one button', async ({ page }) => {
    const { editor, draw, at } = await openBlankImage(page)
    await draw('r', 0)
    const width = field(editor, `${en.image_width_label}`).first()
    const objectWidth = await width.inputValue()
    await page.keyboard.press('Escape')

    const size = editor.locator('[data-image-action="page"]')
    const fit = editor.locator('[data-image-action="fit"]')
    await expect(size).toHaveText('1080 × 1080')
    await expect(fit).toBeDisabled()
    await size.click()
    const canvas = (await editor.locator('[data-image-canvas="true"]').boundingBox())!
    const label = (await size.boundingBox())!
    // The size is written 28 px above the left corner of the page, and 4 px before it.
    const left = label.x + 4
    const half = canvas.x + canvas.width / 2 - left
    const right = left + half * 2
    const middle = label.y + 28 + half
    await page.mouse.move(right, middle)
    await page.mouse.down()
    await page.mouse.move(right - half / 2, middle, { steps: 4 })
    await page.mouse.up()
    await expect(size).toHaveText(/^8\d\d × 1080$/)

    // Narrower on the right, the page has not moved, and neither has what is on it.
    expect(Math.abs((await size.boundingBox())!.x + 4 - left)).toBeLessThan(2)
    await expect(fit).toBeEnabled()
    await page.mouse.click(...at(0))
    await expect(width).toHaveValue(objectWidth)
    await fit.click()
    await expect(fit).toBeDisabled()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+z')
    await expect(size).toHaveText('1080 × 1080')
})

test('logos stand side by side as drawings, and other formats are kept too', async ({ page }) => {
    const { editor, rows } = await openBlankImage(page)
    const logo = (color: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><script>alert(1)</script><circle cx="12" cy="12" r="10" fill="${color}"/></svg>`
    const files = editor.locator('input[type="file"]')
    await files.setInputFiles(
        ['#e5383b', '#2457d6', '#2a9d8f'].map((color, index) => ({
            name: `logo-${index}.svg`,
            mimeType: 'image/svg+xml',
            buffer: Buffer.from(logo(color)),
        }))
    )
    await expect(rows).toHaveCount(3)
    await expect(rows.first()).toContainText(en.image_drawing_label)

    // Copied from a drawing program, a drawing comes as its source.
    await page.keyboard.press('Escape')
    await page.evaluate(source => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', source)
        window.dispatchEvent(new ClipboardEvent('paste', { clipboardData }))
    }, logo('#ffd60a'))
    await expect(rows).toHaveCount(4)

    // A bitmap of two red pixels: the library does not store that format.
    const bitmap = Buffer.alloc(62)
    bitmap.write('BM')
    bitmap.writeUInt32LE(62, 2)
    bitmap.writeUInt32LE(54, 10)
    bitmap.writeUInt32LE(40, 14)
    bitmap.writeInt32LE(2, 18)
    bitmap.writeInt32LE(1, 22)
    bitmap.writeUInt16LE(1, 26)
    bitmap.writeUInt16LE(24, 28)
    bitmap.fill(Buffer.from([0, 0, 255]), 54, 60)
    await files.setInputFiles([
        { name: 'dots.bmp', mimeType: 'image/bmp', buffer: bitmap },
        {
            name: 'pixel.gif',
            mimeType: 'image/gif',
            buffer: Buffer.from(
                '47494638396101000100800000000000ffffff21f90401000000002c000000000100010000020144003b',
                'hex'
            ),
        },
    ])
    await expect(rows).toHaveCount(6)

    await editor.locator('[data-image-action="export"]').click()
    await expect(page.getByText(en.image_design_exported_message)).toBeVisible()
    await editor.locator('[data-image-action="close"]').click()
    await page.getByRole('button', { name: en.editor_discard_changes, exact: true }).click()
    await page.getByRole('button', { name: 'Edit image', exact: true }).first().click()
    await expect(rows).toHaveCount(6)
    await expect(rows.nth(2)).toContainText(en.image_drawing_label)
})

test('a design is saved in place, exported apart, and starts others as a template', async ({
    page,
}) => {
    const { editor, rows, draw } = await openBlankImage(page)
    const designs = page.locator('[data-image-designs="true"]')
    const pictures = page.locator('[data-media-preview-asset]')
    const action = (name: string) => editor.locator(`[data-image-action="${name}"]`)
    const name = editor.locator('[data-image-design-name="true"]')
    await draw('r', -60)
    await name.fill('Tide poster')
    await action('save').click()
    // Saved, it stays open, and nothing is left to save.
    await expect(action('save')).toBeDisabled()
    await draw('o', 60)
    await page.keyboard.press('Control+s')
    await expect(action('save')).toBeDisabled()
    await action('close').click()
    await expect(editor).toBeHidden()

    // One design, whatever the number of saves, in a place of its own: no picture beside it.
    const tab = (label: string) => page.getByRole('tab', { name: label, exact: true })
    await expect(designs.getByRole('listitem')).toHaveCount(1)
    await tab(en.media_files_tab).click()
    await expect(designs).toHaveCount(0)
    await expect(pictures).toHaveCount(0)
    await tab(en.image_designs_title).click()
    await expect(designs.locator('img')).toHaveJSProperty('complete', true)
    expect(
        await designs.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)
    ).toBeGreaterThan(100)

    await designs.getByRole('button', { name: /^Tide poster/ }).click()
    await expect(rows).toHaveCount(2)
    await action('export').click()
    await expect(page.getByText(en.image_design_exported_message)).toBeVisible()
    await action('close').click()
    await expect(editor).toBeHidden()
    await tab(en.media_files_tab).click()
    await expect(pictures).toHaveCount(1)
    await tab(en.image_designs_title).click()

    // As a template, it opens as a copy that is not saved yet.
    await designs.getByRole('button', { name: /^Design actions/ }).click()
    await page.getByRole('menuitem', { name: en.image_template_make_label }).click()
    await expect(designs.getByText(en.image_template_label, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Create image', exact: true }).first().click()
    await editor.locator('[data-design-start="template"]').click()
    await expect(rows).toHaveCount(2)
    await name.fill('Moon poster')
    await action('save').click()
    await expect(action('save')).toBeDisabled()
    await action('close').click()
    await expect(designs.getByRole('listitem')).toHaveCount(2)
    const search = page.getByRole('searchbox', { name: en.image_designs_search_label })
    await search.fill('moon')
    await expect(designs.getByRole('listitem')).toHaveCount(1)
    await search.fill('sun')
    await expect(designs.getByText(en.image_designs_no_results)).toBeVisible()
    await search.fill('')

    await designs.getByRole('button', { name: 'Design actions, Tide poster' }).click()
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(designs.getByRole('listitem')).toHaveCount(1)
})

test('a design leaves as a drawing and as a file, and the file opens again', async ({ page }) => {
    const { editor, draw } = await openBlankImage(page)
    await draw('r', 0)
    await editor.locator('[data-image-design-name]').fill('Tide poster')
    const download = async (label: string) => {
        const saved = page.waitForEvent('download')
        await editor.getByRole('button', { name: en.image_format, exact: true }).click()
        await page.getByRole('menuitem', { name: label, exact: true }).click()
        return saved
    }
    // Neither needs the design to be saved by hand first.
    const drawing = await download(en.image_design_svg_label)
    expect(drawing.suggestedFilename()).toBe('Tide poster.svg')
    expect(await readFile((await drawing.path())!, 'utf8')).toContain('<svg')
    const file = await download(en.image_design_file_label)
    expect(file.suggestedFilename()).toBe('Tide poster.postdot')
    await editor.locator('[data-image-action="close"]').click()

    const designs = page.locator('[data-image-designs="true"]').getByRole('listitem')
    await expect(designs).toHaveCount(1)
    await page.locator('[data-design-file]').setInputFiles({
        name: 'Tide poster.postdot',
        mimeType: 'application/octet-stream',
        buffer: await readFile((await file.path())!),
    })
    await expect(designs).toHaveCount(2)
})

test('renaming a design during a save keeps the later name pending', async ({ page }) => {
    const { editor, draw } = await openBlankImage(page)
    const name = editor.getByRole('textbox', { name: en.image_design_name_label })
    const save = editor.locator('[data-image-action="save"]')
    await draw('r', 0)
    await name.fill('First title')
    let release!: () => void
    const gate = new Promise<void>(resolve => {
        release = resolve
    })
    const designs = /\/image-designs$/
    await page.route(
        url => designs.test(url.pathname),
        async route => {
            if (route.request().method() === 'POST') await gate
            await route.continue()
        }
    )
    const started = page.waitForRequest(
        request => request.method() === 'POST' && designs.test(new URL(request.url()).pathname)
    )
    await save.click()
    await started
    try {
        await name.fill('Later title')
    } finally {
        release()
    }
    await expect(page.getByText(en.image_design_saved_message)).toBeVisible()
    await expect(name).toHaveValue('Later title')
    await expect(save).toBeEnabled()
})

test('a design saved elsewhere meanwhile is not written over', async ({ page }) => {
    const { editor, draw } = await openBlankImage(page)
    const save = editor.locator('[data-image-action="save"]')
    await draw('r', 0)
    await save.click()
    await expect(save).toBeDisabled()
    const projectId = /projects\/([^/]+)/.exec(page.url())![1]!
    const at = `/api/projects/${projectId}/image-designs`
    const [design] = (
        (await (await page.request.get(at)).json()) as {
            designs: { id: string; revision: number }[]
        }
    ).designs
    const theirs = await page.request.patch(`${at}/${design!.id}`, {
        data: { name: 'Theirs', revision: design!.revision },
        headers: { origin: new URL(page.url()).origin },
    })
    expect(theirs.status()).toBe(200)
    await draw('o', 90)
    await save.click()
    await editor.getByRole('button', { name: en.image_design_copy_label }).click()
    await expect(save).toBeDisabled()
    const kept = (await (await page.request.get(at)).json()) as { designs: { name: string }[] }
    expect(kept.designs.map(({ name }) => name).sort()).toEqual(
        [en.image_design_untitled, 'Theirs'].sort()
    )
})

test('strokes make one drawing, which the eraser reaches and a photo does not mind', async ({
    page,
}) => {
    const { editor, rows, draw, at } = await openBlankImage(page)
    const canvas = editor.locator('canvas').first()
    /** The color shown there, from the middle of the view. */
    const colorAt = (dx: number, dy = 0) => {
        const [x, y] = at(dx, dy)
        return canvas.evaluate(
            (surface: HTMLCanvasElement, point) => {
                const box = surface.getBoundingClientRect()
                const ratio = surface.width / box.width
                const [r, g, b] = surface
                    .getContext('2d')!
                    .getImageData((point.x - box.x) * ratio, (point.y - box.y) * ratio, 1, 1).data
                return `#${[r!, g!, b!].map(part => part.toString(16).padStart(2, '0')).join('')}`
            },
            { x, y }
        )
    }
    const line = async (from: readonly [number, number], to: readonly [number, number]) => {
        await page.mouse.move(...at(...from))
        await page.mouse.down()
        await page.mouse.move(...at(...to), { steps: 12 })
        await page.mouse.up()
    }
    await draw('r', 0)
    const under = await colorAt(-20)
    await page.keyboard.press('Escape')

    await page.keyboard.press('Shift+P')
    const panel = editor.locator('[data-image-inspector="true"]')
    await panel.getByRole('textbox', { name: en.image_color_hex_label }).fill('d62839')
    await page.keyboard.press('Enter')
    await panel.getByRole('spinbutton', { name: en.image_thickness_label }).fill('30')
    await page.keyboard.press('Enter')
    await line([-150, 0], [150, 0])
    await line([-150, 90], [150, 90])
    await expect.poll(() => colorAt(-20)).toBe('#d62839')
    // Two strokes, one drawing over the square.
    await expect(rows).toHaveCount(2)
    await page.keyboard.press('Control+z')
    await expect.poll(() => colorAt(-20, 90)).toBe('#ffffff')
    await expect.poll(() => colorAt(-20)).toBe('#d62839')

    // Where it was erased, what the drawing covered is there again.
    await page.keyboard.press('e')
    await expect(panel).toContainText(en.image_eraser_hint)
    await line([-20, -60], [-20, 60])
    await expect.poll(() => colorAt(-20)).toBe(under)
    await expect.poll(() => colorAt(-90)).toBe('#d62839')

    // Back to holding things: the drawing is one object, and keeps its strokes once saved.
    await page.keyboard.press('v')
    await panel.getByRole('textbox', { name: en.image_color_hex_label }).fill('1a7f64')
    await page.keyboard.press('Enter')
    await expect.poll(() => colorAt(-90)).toBe('#1a7f64')
    await editor.locator('[data-image-action="save"]').click()
    await expect(editor.locator('[data-image-action="save"]')).toBeDisabled()
    await editor.locator('[data-image-action="close"]').click()
    await page.locator('[data-image-designs="true"]').getByRole('listitem').first().click()
    await expect(rows).toHaveCount(2)
    await expect.poll(() => colorAt(-90)).toBe('#1a7f64')
    await expect.poll(() => colorAt(-20)).toBe(under)
})

test('a curve is drawn with the pen, closed, reshaped, and exported as it shows', async ({
    page,
}) => {
    const { editor, rows, at } = await openBlankImage(page)
    const overlay = editor.locator('[data-path-points]')
    const points = editor.locator('[data-path-point]')
    const inspector = editor.locator('[data-image-inspector="true"]')
    const go = (dx: number, dy: number) => page.mouse.move(...at(dx, dy), { steps: 6 })
    const click = (dx: number, dy: number) => page.mouse.click(...at(dx, dy))
    const drag = async (from: readonly [number, number], to: readonly [number, number]) => {
        await go(...from)
        await page.mouse.down()
        await go(...to)
        await page.mouse.up()
    }

    await page.keyboard.press('p')
    await click(-120, 80)
    await drag([0, -80], [60, -80])
    await click(120, 80)
    await click(150, 120)
    await expect(overlay).toHaveAttribute('data-path-points', '4')
    // Points come off one by one, whichever way they are taken back.
    await page.keyboard.press('Backspace')
    await expect(overlay).toHaveAttribute('data-path-points', '3')
    await page.keyboard.press('Control+z')
    await expect(overlay).toHaveAttribute('data-path-points', '4')
    await page.keyboard.press('Control+z')
    await expect(overlay).toHaveAttribute('data-path-points', '3')
    await click(-120, 80)
    await expect(overlay).toHaveCount(0)
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText(en.image_path_label)
    await inspector
        .getByRole('button', { name: `${en.common_add}, ${en.image_fill_label}` })
        .click()

    // Its area can now be pressed, and opens its points.
    await page.mouse.dblclick(...at(0, 20))
    await expect(points).toHaveCount(3)
    await expect(editor.locator('[data-path-point="smooth"]')).toHaveCount(1)
    await drag([120, 80], [120, 140])
    await expect(inspector).toContainText('Point 3 of 3')
    await click(0, 110)
    await expect(points).toHaveCount(4)
    await page.keyboard.press('Delete')
    await expect(points).toHaveCount(3)
    await page.keyboard.press('Enter')
    await expect(points).toHaveCount(0)

    // The browser writes the file, the server draws the design: both are the same picture.
    await editor.locator('[data-image-action="save"]').click()
    await expect(editor.locator('[data-image-action="save"]')).toBeDisabled()
    const saved = page.waitForEvent('download')
    await editor.getByRole('button', { name: en.image_format, exact: true }).click()
    await page.getByRole('menuitem', { name: en.media_download_action, exact: true }).click()
    const file = (await readFile((await (await saved).path())!)).toString('base64')
    const projectId = /projects\/([^/]+)/.exec(page.url())![1]!
    const difference = await page.evaluate(
        async ({ projectId, file }) => {
            const root = `/api/projects/${projectId}/image-designs`
            const { designs } = (await (await fetch(root)).json()) as { designs: { id: string }[] }
            const drawn = await fetch(`${root}/${designs[0]!.id}/picture?edge=1080&format=png`)
            const pixels = async (blob: Blob) => {
                const image = await createImageBitmap(blob)
                const canvas = new OffscreenCanvas(image.width, image.height)
                const ctx = canvas.getContext('2d')!
                ctx.drawImage(image, 0, 0)
                return ctx.getImageData(0, 0, image.width, image.height).data
            }
            const one = await pixels(await (await fetch(`data:image/png;base64,${file}`)).blob())
            const other = await pixels(await drawn.blob())
            let inked = 0
            let apart = 0
            for (let index = 0; index < one.length; index += 4) {
                if (one[index] !== 255) inked += 1
                if (Math.abs(one[index]! - other[index]!) > 40) apart += 1
            }
            return { same: one.length === other.length, inked, share: apart / inked }
        },
        { projectId, file }
    )
    expect(difference.same).toBe(true)
    expect(difference.inked).toBeGreaterThan(10_000)
    expect(difference.share).toBeLessThan(0.005)
})
