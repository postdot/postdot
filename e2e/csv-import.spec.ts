import { randomUUID } from 'node:crypto'

import { expect, type Locator, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

// Real-browser journey for the CSV import dialog on the queue page: file
// choice, column mapping, date-format choice, channel mapping, preview and
// import go through the same client, API and core paths a person uses. The
// API and core units cover parsing rules; these scenarios cover the wiring
// between the dialog controls and those rules.

const PARIS = 'Europe/Paris'

function pad(value: number): string {
    return String(value).padStart(2, '0')
}

/** A calendar date at least two weeks ahead, so scheduled rows stay in the future. */
function futureCalendarDate(day: number, monthIndex: number): Date {
    const now = new Date()
    let year = now.getFullYear()
    let candidate = new Date(Date.UTC(year, monthIndex, day))
    while (candidate.getTime() < now.getTime() + 14 * 24 * 60 * 60 * 1000) {
        year++
        candidate = new Date(Date.UTC(year, monthIndex, day))
    }
    return candidate
}

function slashedEu(date: Date): string {
    return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`
}

function isoDay(date: Date): string {
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

/** Wall clock of an instant in Europe/Paris, independent of product formatting code. */
function parisWallClock(epochMs: number): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: PARIS,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(new Date(epochMs))
    const get = (type: string) => parts.find(part => part.type === type)?.value
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`
}

interface CreatedChannel {
    readonly id: string
    readonly name: string
}

async function createParisProject(
    page: Page,
    channelNames: readonly string[]
): Promise<{ projectId: string; channels: CreatedChannel[] }> {
    const { projectId } = await createAuthenticatedProject(page, { timeZone: PARIS })
    const channels: CreatedChannel[] = []
    for (const name of channelNames) {
        const response = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name },
        })
        expect(response.status()).toBe(201)
        const body = (await response.json()) as { channel: { id: string } }
        channels.push({ id: body.channel.id, name })
    }
    return { projectId, channels }
}

interface ProjectPublication {
    readonly id: string
    readonly channelId: string
    readonly state: string
    readonly scheduledAt: number | null
}

async function listPublications(
    page: Page,
    projectId: string,
    channelId?: string
): Promise<ProjectPublication[]> {
    const query = channelId === undefined ? 'limit=100' : `channelId=${channelId}&limit=100`
    const response = await page.request.get(`/api/projects/${projectId}/publications?${query}`)
    expect(response.ok()).toBe(true)
    const body = (await response.json()) as { publications: ProjectPublication[] }
    return body.publications
}

function csvFile(csv: string, name: string) {
    return { name, mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') }
}

async function openImportDialog(page: Page, projectId: string) {
    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await page.getByRole('button', { name: en.csv_import_open, exact: true }).click()
    // A finished import reports through a toast that also carries the dialog
    // role; scope every later lookup to the import dialog itself.
    const dialog = page
        .getByRole('dialog')
        .filter({ hasNotText: /posts? imported\. \d+ rows? failed\./ })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: en.csv_import_title })).toBeVisible()
    return dialog
}

async function expectImportDialogClosed(page: Page) {
    await expect(page.getByRole('button', { name: /Import \d+ posts?/ })).toBeHidden()
}

async function uploadCsv(dialog: Locator, csv: string, name: string) {
    await dialog.locator('input[type="file"]').setInputFiles(csvFile(csv, name))
    await expect(
        dialog.getByRole('button', { name: en.csv_import_mapping_continue_button, exact: true })
    ).toBeVisible()
}

function previewRow(dialog: Locator, text: string): Locator {
    return dialog.locator('tr', { hasText: text })
}

async function continueToPreview(dialog: Locator) {
    await dialog
        .getByRole('button', { name: en.csv_import_mapping_continue_button, exact: true })
        .click()
    await expect(dialog.getByRole('button', { name: /Import \d+ posts?/ }).first()).toBeVisible()
}

test('imports EU slashed dates read in the project time zone', async ({ page }) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    const channelName = `Paris desk ${suffix}`
    const { projectId, channels } = await createParisProject(page, [channelName])
    const date = futureCalendarDate(25, 2)
    const text = `Scheduled from a European spreadsheet ${suffix}`
    const csv = [
        'Text,Channels,Date',
        `"${text}",${channelName},${slashedEu(date)} 09:30`,
        '',
    ].join('\n')

    const dialog = await openImportDialog(page, projectId)
    await uploadCsv(dialog, csv, 'eu-dates.csv')

    // A day above 12 reads one way only: no format choice is demanded and
    // the timezone hint names the project zone.
    await expect(dialog.getByText(en.csv_import_mapping_date_ambiguous_hint)).toHaveCount(0)
    await expect(
        dialog.getByText(en.csv_import_mapping_timezone_hint.replace('{timeZone}', PARIS), {
            exact: true,
        })
    ).toBeVisible()
    await continueToPreview(dialog)

    const row = previewRow(dialog, text)
    await expect(row).toContainText(en.csv_import_status_valid_label)
    await expect(row).toContainText(channelName)
    await expect(row).toContainText('9:30')

    await dialog.getByRole('button', { name: /Import 1 post/ }).click()
    await expectImportDialogClosed(page)

    await expect
        .poll(async () => (await listPublications(page, projectId, channels[0]!.id)).length)
        .toBe(1)
    const [publication] = await listPublications(page, projectId, channels[0]!.id)
    expect(publication!.scheduledAt).not.toBeNull()
    expect(parisWallClock(publication!.scheduledAt!)).toBe(`${isoDay(date)} 09:30`)
})

test('requires an explicit format for ambiguous slashed dates and honors the picker', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    const channelName = `Ambiguous desk ${suffix}`
    const { projectId, channels } = await createParisProject(page, [channelName])
    const date = futureCalendarDate(3, 3)
    const text = `Ambiguous day and month ${suffix}`
    const csv = [
        'Text,Channels,Date',
        `"${text}",${channelName},${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} 09:30`,
        '',
    ].join('\n')

    const dialog = await openImportDialog(page, projectId)
    await uploadCsv(dialog, csv, 'ambiguous-dates.csv')

    await expect(dialog.getByText(en.csv_import_mapping_date_ambiguous_hint)).toBeVisible()
    const continueButton = dialog.getByRole('button', {
        name: en.csv_import_mapping_continue_button,
        exact: true,
    })
    await expect(continueButton).toBeDisabled()

    await dialog
        .getByRole('combobox', { name: en.csv_import_mapping_date_format_label, exact: true })
        .click()
    await page
        .getByRole('option', { name: en.csv_import_mapping_date_format_eu_label, exact: true })
        .click()
    await expect(continueButton).toBeEnabled()
    await continueToPreview(dialog)

    const row = previewRow(dialog, text)
    await expect(row).toContainText(en.csv_import_status_valid_label)
    await expect(row).toContainText('9:30')

    await dialog.getByRole('button', { name: /Import 1 post/ }).click()
    await expectImportDialogClosed(page)

    await expect
        .poll(async () => (await listPublications(page, projectId, channels[0]!.id)).length)
        .toBe(1)
    const [publication] = await listPublications(page, projectId, channels[0]!.id)
    expect(publication!.scheduledAt).not.toBeNull()
    // 03/04 read as EU is 3 April; read as US it would be 4 March.
    expect(parisWallClock(publication!.scheduledAt!)).toBe(`${isoDay(date)} 09:30`)
})

test('imports a dateless row as a draft beside a scheduled row', async ({ page }) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    const channelName = `Draft desk ${suffix}`
    const { projectId, channels } = await createParisProject(page, [channelName])
    const date = futureCalendarDate(25, 2)
    const draftText = `Dateless draft row ${suffix}`
    const scheduledText = `Timed row beside a draft ${suffix}`
    const csv = [
        'Text,Channels,Date',
        `"${draftText}",${channelName},`,
        `"${scheduledText}",${channelName},${slashedEu(date)} 09:30`,
        '',
    ].join('\n')

    const dialog = await openImportDialog(page, projectId)
    await uploadCsv(dialog, csv, 'draft-and-scheduled.csv')
    await continueToPreview(dialog)

    const draftRow = previewRow(dialog, draftText)
    await expect(draftRow).toContainText(en.csv_import_status_valid_label)
    await expect(draftRow).toContainText(en.csv_import_draft)
    const scheduledRow = previewRow(dialog, scheduledText)
    await expect(scheduledRow).toContainText(en.csv_import_status_valid_label)
    await expect(scheduledRow).toContainText('9:30')

    await dialog.getByRole('button', { name: /Import 2 posts/ }).click()
    await expectImportDialogClosed(page)

    await expect
        .poll(async () => (await listPublications(page, projectId, channels[0]!.id)).length)
        .toBe(2)
    const publications = await listPublications(page, projectId, channels[0]!.id)
    const draft = publications.find(publication => publication.scheduledAt === null)
    expect(draft?.state).toBe('draft')
    const scheduled = publications.find(publication => publication.scheduledAt !== null)
    expect(parisWallClock(scheduled!.scheduledAt!)).toBe(`${isoDay(date)} 09:30`)
})

test('retries a failed row through channel mapping without duplicating the imported row', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    const channelName = `Retry desk ${suffix}`
    const unmappedValue = `Night desk ${suffix}`
    const { projectId, channels } = await createParisProject(page, [channelName])
    const firstText = `First retry row ${suffix}`
    const secondText = `Second retry row ${suffix}`
    const firstDate = futureCalendarDate(25, 2)
    const secondDate = futureCalendarDate(26, 2)
    const csv = [
        'Text,Channels,Date',
        `"${firstText}",${channelName},${slashedEu(firstDate)} 09:30`,
        `"${secondText}",${unmappedValue},${slashedEu(secondDate)} 10:30`,
        '',
    ].join('\n')

    const dialog = await openImportDialog(page, projectId)
    await uploadCsv(dialog, csv, 'partial-retry.csv')
    await continueToPreview(dialog)

    const firstRow = previewRow(dialog, firstText)
    await expect(firstRow).toContainText(en.csv_import_status_valid_label)
    const secondRow = previewRow(dialog, secondText)
    await expect(secondRow).toContainText(en.csv_import_status_error)

    await dialog.getByRole('button', { name: /Import 1 post/ }).click()
    await expect
        .poll(async () => (await listPublications(page, projectId, channels[0]!.id)).length)
        .toBe(1)
    await expect(firstRow).toContainText(en.csv_import_status_created)
    await expect(dialog.getByRole('button', { name: /Import 0 posts/ })).toBeVisible()

    await dialog
        .getByRole('button', { name: en.csv_import_mapping_back_button, exact: true })
        .click()
    await dialog.getByRole('combobox', { name: unmappedValue, exact: true }).click()
    await page.getByRole('option', { name: channelName, exact: true }).click()
    await continueToPreview(dialog)

    await expect(firstRow).toContainText(en.csv_import_status_created)
    await expect(secondRow).toContainText(en.csv_import_status_valid_label)
    await expect(secondRow).toContainText(channelName)
    await expect(secondRow).toContainText('10:30')

    await dialog.getByRole('button', { name: /Import 1 post/ }).click()
    await expectImportDialogClosed(page)

    await expect
        .poll(async () => (await listPublications(page, projectId, channels[0]!.id)).length)
        .toBe(2)
    const publications = await listPublications(page, projectId, channels[0]!.id)
    const wallClocks = publications
        .map(publication =>
            publication.scheduledAt === null ? null : parisWallClock(publication.scheduledAt)
        )
        .sort()
    expect(wallClocks).toEqual([`${isoDay(firstDate)} 09:30`, `${isoDay(secondDate)} 10:30`])
})
