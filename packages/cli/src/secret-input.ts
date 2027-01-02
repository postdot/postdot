import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'

import { CliError } from './errors'

export async function readSecret(
    fromStdin: boolean,
    json: boolean | undefined,
    label = 'API key',
    stdinOption = '--token-stdin'
) {
    let value: string
    if (fromStdin) {
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of process.stdin) {
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            size += bytes.length
            if (size > 16_384)
                throw new CliError(`The ${label} input exceeds 16 KiB.`, 'invalid_input', 2)
            chunks.push(bytes)
        }
        value = Buffer.concat(chunks).toString('utf8')
    } else {
        if (json || !process.stdin.isTTY || !process.stderr.isTTY)
            throw new CliError(
                stdinOption !== '--token-stdin'
                    ? `Pipe the ${label} through ${stdinOption}.`
                    : 'Pass the key through --token-stdin, or use POSTDOT_API_KEY directly for automation.',
                'interactive_input_required',
                2
            )
        // Readline owns editing and raw-mode restoration. Its output is muted so
        // typed/pasted credentials never reach either terminal output stream.
        const muted = new Writable({
            write(_chunk, _encoding, done) {
                done()
            },
        })
        const prompt = createInterface({
            input: process.stdin,
            output: muted,
            terminal: true,
            historySize: 0,
        })
        process.stderr.write(`${label} (hidden): `)
        try {
            value = await new Promise<string>((resolve, reject) => {
                prompt.once('SIGINT', () =>
                    reject(new CliError('Login cancelled.', 'cancelled', 130))
                )
                prompt.once('close', () =>
                    reject(new CliError(`No ${label} was entered.`, 'invalid_input', 2))
                )
                prompt.question('', resolve)
            })
        } finally {
            prompt.close()
            process.stderr.write('\n')
        }
    }
    const token = value.trim()
    if (!token || /\s/.test(token) || Buffer.byteLength(token) > 16_384)
        throw new CliError(`Provide one nonempty ${label} without whitespace.`, 'invalid_input', 2)
    return token
}

const maximumSecretBytes = 16_384

async function readSecretStream(label: string): Promise<string> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of process.stdin) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += bytes.length
        if (size > maximumSecretBytes)
            throw new CliError(`The ${label} exceeds 16 KiB.`, 'invalid_input', 2)
        chunks.push(bytes)
    }
    const text = Buffer.concat(chunks).toString('utf8').trim()
    if (!text) throw new CliError(`The ${label} from stdin was empty.`, 'invalid_input', 2)
    return text
}

function readSecretFile(path: string, label: string): string {
    let descriptor: number | undefined
    try {
        const info = lstatSync(path)
        if (!info.isFile() || info.isSymbolicLink() || info.size > maximumSecretBytes) {
            throw new Error('Invalid file')
        }
        descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
        const opened = fstatSync(descriptor)
        if (!opened.isFile() || opened.size > maximumSecretBytes) throw new Error('Invalid file')
        const value = readFileSync(descriptor, 'utf8').trim()
        if (!value) throw new Error('Empty secret')
        return value
    } catch {
        throw new CliError(
            `Cannot read a non-empty ${label} file (maximum 16 KiB).`,
            'invalid_input',
            2
        )
    } finally {
        if (descriptor !== undefined) closeSync(descriptor)
    }
}

export async function resolveOptionalSecret(
    label: string,
    directValue: string | undefined,
    fromStdin: boolean | undefined,
    filePath: string | undefined,
    envValue: string | undefined,
    envFilePath: string | undefined
): Promise<{ value?: string; usedStdin: boolean }> {
    const sources = [directValue !== undefined, Boolean(fromStdin), filePath !== undefined].filter(
        Boolean
    ).length
    if (sources > 1) {
        throw new CliError(
            `Specify at most one direct, file, or stdin option for ${label}.`,
            'invalid_input',
            2
        )
    }
    if (directValue !== undefined) {
        const trimmed = directValue.trim()
        if (!trimmed) throw new CliError(`The ${label} must not be empty.`, 'invalid_input', 2)
        return { value: trimmed, usedStdin: false }
    }
    if (fromStdin) return { value: await readSecretStream(label), usedStdin: true }
    if (filePath !== undefined) return { value: readSecretFile(filePath, label), usedStdin: false }
    if (envValue !== undefined && envValue.trim().length > 0)
        return { value: envValue.trim(), usedStdin: false }
    if (envFilePath !== undefined && envFilePath.trim().length > 0)
        return { value: readSecretFile(envFilePath.trim(), label), usedStdin: false }
    return { value: undefined, usedStdin: false }
}
