import { writeFileSync } from 'node:fs'

import { CliError, output, type Options } from './context'

/** Writes a CSV download to a file, as JSON, or to stdout, the same way every CSV command does. */
export function writeCsvDownload(
    download: { readonly csv: string; readonly filename: string },
    options: Options & { output?: string },
    written: (path: string, bytes: number) => string
) {
    if (options.output !== undefined) {
        const target = options.output.trim()
        if (!target) {
            throw new CliError('--output must not be empty.', 'invalid_input', 2)
        }
        try {
            writeFileSync(target, download.csv, 'utf8')
        } catch {
            throw new CliError(`Could not write the CSV to ${target}.`, 'io_error', 1)
        }
        const bytes = Buffer.byteLength(download.csv, 'utf8')
        output(
            { path: target, bytes, filename: download.filename },
            written(target, bytes),
            options
        )
        return
    }
    if (options.json) {
        process.stdout.write(
            `${JSON.stringify({ filename: download.filename, csv: download.csv })}\n`
        )
        return
    }
    process.stdout.write(download.csv)
}
