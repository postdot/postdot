import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import ar from '../apps/web/messages/ar.json' with { type: 'json' }
import en from '../apps/web/messages/en.json' with { type: 'json' }
import fa from '../apps/web/messages/fa.json' with { type: 'json' }
import { openLanguageMenu } from './locale'

/*
 * Arabic-script fonts (Noto Sans Arabic for ar/ur, Vazirmatn for fa) are
 * subset to the Arabic ranges and gated by unicode-range plus a :lang stack,
 * so Latin-locale users must download zero bytes of them while an Arabic or
 * Persian locale downloads only its own script family: one file per weight
 * the page actually renders. Noto ships separate regular, bold and black
 * subsets; the black (900) file must load only where 900 text renders, which
 * today is the image editor canvas, never an ordinary page. These tests assert
 * the network requests, not computed styles alone: this machine has a system
 * Noto Sans Arabic installed, which would mask a missing webfont.
 */
function trackFontRequests(page: Page) {
    const requests: string[] = []
    page.on('request', request => {
        const url = request.url()
        if (url.includes('noto-sans-arabic') || url.includes('vazirmatn')) {
            requests.push(url)
        }
    })
    return requests
}

test('an English page downloads no Arabic-script font bytes', async ({ page }) => {
    test.setTimeout(90_000)
    const scriptFontRequests = trackFontRequests(page)
    const hostFontRequests: string[] = []
    page.on('request', request => {
        if (request.url().includes('host-grotesk')) hostFontRequests.push(request.url())
    })

    await page.goto('/')
    await expect(
        page.getByRole('button', { name: en.auth_setup_postdot, exact: true })
    ).toBeVisible()
    await page.evaluate(() => document.fonts.ready)

    // Positive control: the harness does observe font downloads on this page.
    expect(hostFontRequests.length).toBeGreaterThan(0)
    expect(scriptFontRequests).toEqual([])
})

test('Arabic loads only Noto Sans Arabic files and Persian only Vazirmatn', async ({ page }) => {
    test.setTimeout(120_000)
    const scriptFontRequests = trackFontRequests(page)
    const suffix = randomUUID().slice(0, 8)

    await page.goto('/')
    await page.getByRole('button', { name: en.auth_setup_postdot, exact: true }).click()
    await page.getByLabel('Name').fill(`Fonts ${suffix}`)
    await page.getByLabel('Email').fill(`fonts-${suffix}@postdot.local`)
    await page.getByLabel('Password', { exact: true }).fill('script-fonts-password')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard/)

    // Wait until a script font was requested and no font load is pending, so
    // trailing per-weight face requests have landed before asserting.
    async function settleScriptFonts() {
        await expect.poll(() => scriptFontRequests.length, { timeout: 15_000 }).toBeGreaterThan(0)
        await expect
            .poll(() => page.evaluate(() => document.fonts.status), { timeout: 15_000 })
            .toBe('loaded')
    }

    scriptFontRequests.length = 0
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'العربية', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
    await expect(page.getByRole('heading', { name: ar.nav_projects, exact: true })).toBeVisible()
    await settleScriptFonts()

    // Production filenames are hashed (noto-sans-arabic-<hash>.woff2), so
    // match on the family slug, not the extension. The dashboard renders
    // Arabic at regular and bold weights only: at most those two files, from
    // Noto Sans Arabic alone, and never the 900 Black file.
    const arabicFiles = [...new Set(scriptFontRequests)]
    expect(arabicFiles.length).toBeGreaterThanOrEqual(1)
    expect(arabicFiles.length).toBeLessThanOrEqual(2)
    for (const file of arabicFiles) {
        expect(file).toContain('noto-sans-arabic')
        expect(file).not.toContain('vazirmatn')
        expect(file).not.toContain('-black')
    }

    scriptFontRequests.length = 0
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'فارسی', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'fa')
    await expect(page.getByRole('heading', { name: fa.nav_projects, exact: true })).toBeVisible()
    await settleScriptFonts()

    const persianFiles = [...new Set(scriptFontRequests)]
    expect(persianFiles.length).toBeGreaterThanOrEqual(1)
    for (const file of persianFiles) {
        expect(file).toContain('vazirmatn')
        expect(file).not.toContain('noto-sans-arabic')
    }
})
