import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'

import { InvalidArgumentError, type Command } from 'commander'

import { CliError } from './errors'

const maximumInputBytes = 1_048_576

export function nonnegativeInteger(value: string) {
    if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)))
        throw new InvalidArgumentError('Expected a nonnegative safe integer.')
    return Number(value)
}

export function signedInteger(value: string) {
    if (!/^-?(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)))
        throw new InvalidArgumentError('Expected a signed safe integer.')
    return Number(value)
}
/**
 * Parses a "use none to clear" integer option. Commander turns a null parse
 * result into an empty string, so the parser returns the `'none'` sentinel
 * and the call site maps it to null.
 */
export function nonnegativeOrNone(value: string): number | 'none' {
    return value === 'none' ? 'none' : nonnegativeInteger(value)
}

/** Parses a "use none to clear" text option; see `nonnegativeOrNone`. The sentinel is the string `'none'`. */
export function textOrNone(value: string): string {
    return value === 'none' ? 'none' : value
}

export function positiveInteger(value: string) {
    const parsed = nonnegativeInteger(value)
    if (parsed < 1) throw new InvalidArgumentError('Expected a positive safe integer.')
    return parsed
}
export function commaSeparatedIds(value: string) {
    const ids = value.split(',').map(id => id.trim())
    if (ids.some(id => !id))
        throw new InvalidArgumentError('Provide comma-separated identifiers without empty entries.')
    return ids
}

const slotWeekdays: Record<string, number> = {
    sun: 0,
    mon: 1,
    tue: 2,
    wed: 3,
    thu: 4,
    fri: 5,
    sat: 6,
}

export interface SlotOption {
    weekday: number
    minuteOfDay: number
}

/** Adds the repeatable `--slot` and `--clear-slots` options to a set-cadence command. */
export function addSlotOptions(command: Command) {
    command.option(
        '--slot <value>',
        'Weekly posting slot like mon=09:30 (repeatable). Replaces the channel slots; omit to keep them',
        (value: string, previous: SlotOption[] | undefined) => [
            ...(previous ?? []),
            slotValue(value),
        ]
    )
    command.option('--clear-slots', 'Remove every weekly posting slot')
}

/** Parses one `--slot mon=09:30` value into a weekly slot (weekday 0 Sunday to 6 Saturday). */
export function slotValue(value: string) {
    const match = /^(sun|mon|tue|wed|thu|fri|sat)=(\d{2}):(\d{2})$/i.exec(value.trim())
    const hour = match ? Number(match[2]) : Number.NaN
    const minute = match ? Number(match[3]) : Number.NaN
    if (!match || hour > 23 || minute > 59)
        throw new InvalidArgumentError('Expected a slot like mon=09:30.')
    return { weekday: slotWeekdays[match[1]!.toLowerCase()]!, minuteOfDay: hour * 60 + minute }
}

async function readJson(path: string): Promise<unknown> {
    let text: string
    try {
        if (path !== '-') {
            const info = await stat(path)
            if (!info.isFile() || info.size > maximumInputBytes)
                throw new Error('Invalid input file')
        }
        const input = path === '-' ? process.stdin : createReadStream(path)
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of input) {
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            size += bytes.length
            if (size > maximumInputBytes) throw new Error('Input too large')
            chunks.push(bytes)
        }
        text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
    } catch {
        throw new CliError(
            'Cannot read --input. Use a readable UTF-8 JSON file or stdin (-), at most 1 MiB.',
            'invalid_input',
            2
        )
    }
    let value: unknown
    try {
        value = JSON.parse(text) as unknown
    } catch {
        throw new CliError('--input must contain valid JSON.', 'invalid_input', 2)
    }
    return value
}

const maximumCsvBytes = 512 * 1024

/** Reads one CSV import file (or stdin with `-`), bounded like the server limit. */
export async function readCsvInput(path: string): Promise<string> {
    try {
        if (path !== '-') {
            const info = await stat(path)
            if (!info.isFile() || info.size > maximumCsvBytes) throw new Error('Invalid CSV file')
        }
        const input = path === '-' ? process.stdin : createReadStream(path)
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of input) {
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            size += bytes.length
            if (size > maximumCsvBytes) throw new Error('CSV input too large')
            chunks.push(bytes)
        }
        return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
    } catch {
        throw new CliError(
            'Cannot read --file. Use a readable UTF-8 CSV file or stdin (-), at most 512 KiB.',
            'invalid_input',
            2
        )
    }
}

export async function readJsonArray<T>(path: string): Promise<T> {
    const value = await readJson(path)
    if (!Array.isArray(value))
        throw new CliError('The input file must contain a JSON array.', 'invalid_input', 2)
    return value as T
}

export async function readJsonObject<T>(path: string): Promise<T> {
    const value = await readJson(path)
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw new CliError('--input must contain a JSON object.', 'invalid_input', 2)
    // The only untrusted JSON assertion: request types come from the selected
    // Treaty method; the server's Elysia schema remains authoritative.
    return value as T
}
