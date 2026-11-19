import { writeFileSync } from 'node:fs'

import type { Command } from 'commander'

import { CliError, connection, output, positiveInteger, result, type Options } from './context'

function formatChecksHuman(data: {
    readonly checkedAt: number
    readonly checks: readonly {
        readonly id: string
        readonly status: string
        readonly summary: string
        readonly detail?: string
    }[]
}): string {
    const lines = [`Checked at: ${new Date(data.checkedAt).toISOString()}`]
    for (const check of data.checks) {
        const detail = check.detail ? ` (${check.detail})` : ''
        lines.push(`[${check.status}] ${check.id}: ${check.summary}${detail}`)
    }
    return lines.join('\n')
}

function formatProblemsHuman(data: {
    readonly items: readonly {
        readonly occurredAt: number
        readonly source: string
        readonly code: string
        readonly message: string
        readonly projectId: string | null
        readonly subjectType: string | null
        readonly subjectId: string | null
    }[]
    readonly nextCursor: string | null
}): string {
    if (data.items.length === 0) return 'No recent installation problems.'
    const lines = data.items.map(item => {
        const timestamp = new Date(item.occurredAt).toISOString()
        const contextParts: string[] = []
        if (item.projectId) contextParts.push(`project=${item.projectId}`)
        if (item.subjectType && item.subjectId) {
            contextParts.push(`${item.subjectType}=${item.subjectId}`)
        }
        const suffix = contextParts.length > 0 ? ` (${contextParts.join(', ')})` : ''
        return `${timestamp} [${item.source}] ${item.code}: ${item.message}${suffix}`
    })
    if (data.nextCursor !== null) {
        lines.push(`Next cursor: ${data.nextCursor}`)
    }
    return lines.join('\n')
}

export function registerDiagnosticsCommands(program: Command) {
    const diagnostics = program
        .command('diagnostics')
        .description('Inspect installation health, recent problems, and shareable reports.')

    diagnostics
        .command('checks')
        .description('Run live diagnostic checks on the installation.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const client = connection(options)
            const data = await result(client.api.diagnostics.checks.post())
            output(data, formatChecksHuman(data), options)
        })

    diagnostics
        .command('problems')
        .description('List recent installation problems.')
        .option('--limit <count>', 'Maximum problems to return (1-200)', positiveInteger)
        .option('--before <cursor>', 'Pagination cursor returned by a previous call')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { limit?: number; before?: string }
            >()
            if (options.limit !== undefined && options.limit > 200) {
                throw new CliError('--limit must be between 1 and 200.', 'invalid_input', 2)
            }
            const client = connection(options)
            const data = await result(
                client.api.diagnostics.problems.get({
                    query: {
                        ...(options.limit === undefined ? {} : { limit: options.limit }),
                        ...(options.before === undefined ? {} : { before: options.before }),
                    },
                })
            )
            output(data, formatProblemsHuman(data), options)
        })

    diagnostics
        .command('report')
        .description('Download a shareable plain-text diagnostics report.')
        .option('-o, --output <file>', 'Write the report to a file instead of stdout')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { output?: string }>()
            const client = connection(options)
            const reportText = await result(client.api.diagnostics.report.get())
            if (options.output !== undefined) {
                const target = options.output.trim()
                if (!target) {
                    throw new CliError('--output must not be empty.', 'invalid_input', 2)
                }
                try {
                    writeFileSync(target, reportText, 'utf8')
                } catch {
                    throw new CliError(
                        `Could not write diagnostics report to ${target}.`,
                        'io_error',
                        1
                    )
                }
                const bytes = Buffer.byteLength(reportText, 'utf8')
                output(
                    { path: target, bytes },
                    `Diagnostics report written to ${target} (${bytes} bytes).`,
                    options
                )
                return
            }
            if (options.json) {
                process.stdout.write(`${JSON.stringify({ report: reportText })}\n`)
                return
            }
            process.stdout.write(reportText.endsWith('\n') ? reportText : `${reportText}\n`)
        })
}
