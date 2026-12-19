import { DomainInvariantError } from '@postdot/core'
import { CadenceConflictError, PostCompositionConflictError } from '@postdot/db'

import { normalizeCsvHeader, parseCsvRecords, CsvParseError } from './csv-parser'

export const MAX_IMPORT_ROWS = 100
export const MAX_CSV_BYTES = 512 * 1024

export interface CsvImportChannel {
    readonly id: string
    readonly name: string
    readonly state: string
    readonly executionMode?: 'manual' | 'automatic'
}

export interface PreparedCsvImportRow {
    readonly rowNumber: number
    readonly text: string
    readonly title?: string
    readonly channels: readonly CsvImportChannel[]
    readonly scheduledAt: number | null
    /** Tag names from the optional tags column, resolved by the caller. */
    readonly tagNames?: readonly string[]
    /** Media URL from the optional media_url column (mapped imports). */
    readonly mediaUrl?: string
}

export interface CsvImportRowError {
    readonly rowNumber: number
    readonly error: string
    readonly textPreview: string
    readonly resolvedChannels: readonly { readonly id: string; readonly name: string }[]
    readonly scheduledAt: number | null
}

export type ValidatedCsvImportRow =
    | { readonly rowNumber: number; readonly prepared: PreparedCsvImportRow }
    | CsvImportRowError

export type ValidatedCsvImport =
    | { readonly ok: true; readonly rows: readonly ValidatedCsvImportRow[] }
    | { readonly ok: false; readonly error: string }

const supportedColumns = ['text', 'channels', 'scheduled_at', 'title'] as const

/**
 * Optional columns a mapped import rewrites into the canonical CSV. They are
 * read here so their values are never dropped unseen: a link is a row error
 * (posts have no link field), tags travel as names for the caller to resolve,
 * and a media URL travels to the caller's media importer.
 */
const optionalImportColumns = ['media_url', 'link', 'tags'] as const

function textPreview(text: string): string {
    const collapsed = text.replace(/\s+/g, ' ').trim()
    return collapsed.length > 80 ? `${collapsed.slice(0, 80)}…` : collapsed
}

const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/
const dateTime =
    /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?([Zz]|[+-]\d{2}:?\d{2})?$/

function validCalendarDate(year: number, month: number, day: number): boolean {
    if (month < 1 || month > 12 || day < 1 || day > 31) return false
    const date = new Date(Date.UTC(year, month - 1, day))
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    )
}

/**
 * Parses an ISO 8601 date or date-time. A value without an offset is read as
 * UTC so imports do not depend on the server timezone. Returns null for
 * anything else, including impossible calendar dates.
 */
export function parseImportTimestamp(value: string): number | null {
    const trimmed = value.trim()
    const dateMatch = dateOnly.exec(trimmed)
    if (dateMatch) {
        const [year, month, day] = [
            Number(dateMatch[1]),
            Number(dateMatch[2]),
            Number(dateMatch[3]),
        ]
        return validCalendarDate(year, month, day) ? Date.UTC(year, month - 1, day) : null
    }
    const match = dateTime.exec(trimmed)
    if (!match) return null
    const [year, month, day, hour, minute] = [
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
    ]
    const second = match[6] === undefined ? 0 : Number(match[6])
    if (!validCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return null
    let iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] ?? '00'}`
    if (match[7] !== undefined) iso += `.${match[7].padEnd(3, '0')}`
    const offset = match[8]
    if (offset === undefined || offset === 'Z' || offset === 'z') {
        iso += 'Z'
    } else {
        const compact = /^([+-]\d{2})(\d{2})$/.exec(offset)
        iso += compact ? `${compact[1]}:${compact[2]}` : offset
    }
    const parsed = Date.parse(iso)
    return Number.isFinite(parsed) ? parsed : null
}

function resolveChannelToken(
    token: string,
    channels: readonly CsvImportChannel[]
): { readonly channel: CsvImportChannel } | { readonly error: string } {
    const byId = channels.filter(channel => channel.id === token)
    if (byId.length === 1) return { channel: byId[0]! }
    if (byId.length > 1)
        return { error: `Channel reference "${token}" matches more than one channel` }
    const wanted = token.toLowerCase()
    const byName = channels.filter(channel => channel.name.trim().toLowerCase() === wanted)
    if (byName.length === 1) return { channel: byName[0]! }
    if (byName.length > 1)
        return {
            error: `Channel name "${token}" matches ${byName.length} channels. Use a channel ID instead.`,
        }
    return { error: `Unknown channel "${token}". Check the name or ID in this project.` }
}

export function validateCsvImport(input: {
    readonly csv: string
    readonly channels: readonly CsvImportChannel[]
    readonly defaultChannelIds?: readonly string[]
    readonly now: number
}): ValidatedCsvImport {
    let records: string[][]
    try {
        records = parseCsvRecords(input.csv)
    } catch (error) {
        if (error instanceof CsvParseError) return { ok: false, error: error.message }
        throw error
    }
    if (records.length === 0) return { ok: false, error: 'The CSV file is empty.' }

    const headers = records[0]!.map(normalizeCsvHeader)
    const seen = new Set<string>()
    for (const header of headers) {
        if (
            supportedColumns.includes(header as (typeof supportedColumns)[number]) ||
            optionalImportColumns.includes(header as (typeof optionalImportColumns)[number])
        ) {
            if (seen.has(header))
                return { ok: false, error: `The CSV has the ${header} column more than once.` }
            seen.add(header)
        }
    }
    if (!seen.has('text'))
        return {
            ok: false,
            error: 'The CSV needs a text column with the post text for each row.',
        }

    const dataRecords = records.slice(1)
    if (dataRecords.length > MAX_IMPORT_ROWS)
        return {
            ok: false,
            error: `This file has ${dataRecords.length} rows. Import at most ${MAX_IMPORT_ROWS} rows at a time.`,
        }

    const columnIndex = (name: string) => headers.indexOf(name)
    const rows: ValidatedCsvImportRow[] = []

    dataRecords.forEach((record, index) => {
        const rowNumber = index + 2
        const cell = (name: string) => {
            const column = columnIndex(name)
            return column === -1 ? '' : (record[column] ?? '')
        }
        const text = cell('text')
        const fail = (
            error: string,
            resolvedChannels: readonly CsvImportChannel[] = [],
            scheduledAt: number | null = null
        ) => {
            rows.push({
                rowNumber,
                error,
                textPreview: textPreview(text),
                resolvedChannels: resolvedChannels.map(({ id, name }) => ({ id, name })),
                scheduledAt,
            })
        }

        if (record.length > headers.length) {
            fail(
                `This row has ${record.length} fields but the header has ${headers.length}. Quote commas inside a field.`
            )
            return
        }
        if (text.trim() === '') {
            fail('The text is empty. Every row needs post text.')
            return
        }

        let scheduledAt: number | null = null
        const scheduledRaw = cell('scheduled_at').trim()
        if (scheduledRaw !== '') {
            const parsed = parseImportTimestamp(scheduledRaw)
            if (parsed === null) {
                fail(
                    `"${scheduledRaw}" is not a valid date and time. Use ISO 8601, for example 2026-02-01T09:00:00Z.`
                )
                return
            }
            if (parsed <= input.now) {
                fail(`"${scheduledRaw}" is in the past. Use a future date and time.`, [], parsed)
                return
            }
            scheduledAt = parsed
        }

        const channelsCell = cell('channels')
        const tokens = channelsCell
            .split(/[,;]/)
            .map(token => token.trim())
            .filter(token => token !== '')
        const wanted = tokens.length > 0 ? tokens : [...(input.defaultChannelIds ?? [])]
        if (wanted.length === 0) {
            fail(
                'This row has no channel. Name a channel in the row or choose default channels for the import.',
                [],
                scheduledAt
            )
            return
        }

        const resolved: CsvImportChannel[] = []
        for (const token of wanted) {
            const outcome = resolveChannelToken(token, input.channels)
            if ('error' in outcome) {
                fail(outcome.error, resolved, scheduledAt)
                return
            }
            const { channel } = outcome
            if (channel.state !== 'active') {
                fail(`Channel "${channel.name}" is not active.`, resolved, scheduledAt)
                return
            }
            if (!resolved.some(item => item.id === channel.id)) resolved.push(channel)
        }

        const link = cell('link').trim()
        if (link !== '') {
            fail(
                `The link "${link}" cannot be imported because posts have no link field. Add the link to the post text instead.`,
                resolved,
                scheduledAt
            )
            return
        }

        const tagNames = [
            ...new Set(
                cell('tags')
                    .split(/[,;]/)
                    .map(name => name.trim())
                    .filter(name => name !== '')
            ),
        ]
        const mediaUrl = cell('media_url').trim()

        const title = cell('title').trim()
        rows.push({
            rowNumber,
            prepared: {
                rowNumber,
                text: text.trim(),
                ...(title === '' ? {} : { title }),
                channels: resolved,
                scheduledAt,
                ...(tagNames.length === 0 ? {} : { tagNames }),
                ...(mediaUrl === '' ? {} : { mediaUrl }),
            },
        })
    })

    return { ok: true, rows }
}

export function csvImportTextPreview(text: string): string {
    return textPreview(text)
}

/**
 * Message shown for a row the creation service refused. Domain refusals are
 * safe and specific, so people can fix the row. Anything else collapses to
 * one generic sentence instead of leaking storage or runtime internals.
 */
export function importRowErrorMessage(error: unknown): string {
    if (error instanceof CadenceConflictError) return error.message
    if (error instanceof PostCompositionConflictError) return error.message
    if (error instanceof DomainInvariantError) return error.message
    return 'This row could not be created. Check the text, channels and scheduled time, then import it again.'
}
