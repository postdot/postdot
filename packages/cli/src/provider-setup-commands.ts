import type { Command } from 'commander'

import { CliError, connection, output, result, type Options } from './context'

interface ProviderSetupRow {
    readonly providerId: string
    readonly credential: 'application' | 'token'
    readonly state: string
    readonly callbackUrl: string | null
    readonly scopes: readonly string[]
    readonly review: string
    readonly guide: string
    readonly application: { readonly name: string } | null
    readonly connectedChannelCount: number
}

interface ProviderSetupChecklist {
    readonly publicUrl: { readonly value: string | null; readonly problem: string | null }
    readonly providers: readonly ProviderSetupRow[]
}

interface ProviderSetupTest {
    readonly providerId: string
    readonly step: string
    readonly checked: string
    readonly detail: string | null
}

function formatTest(test: ProviderSetupTest): string {
    const lines = [`${test.providerId}: ${test.step}`]
    lines.push(`  checked: ${test.checked}`)
    if (test.detail !== null) lines.push(`  detail: ${test.detail}`)
    return lines.join('\n')
}

function publicUrlLine(publicUrl: ProviderSetupChecklist['publicUrl']): string {
    if (publicUrl.problem === null) return `Public address: ${publicUrl.value}`
    if (publicUrl.problem === 'missing') return 'Public address: not set (no callback is complete)'
    return `Public address: ${publicUrl.value ?? 'not set'} (${publicUrl.problem})`
}

function formatRow(row: ProviderSetupRow): string {
    const lines = [`${row.providerId}: ${row.state}`]
    lines.push(`  callback: ${row.callbackUrl ?? 'none; the platform issues the token'}`)
    lines.push(`  scopes: ${row.scopes.join(', ')}`)
    lines.push(`  review: ${row.review}`)
    if (row.application !== null) lines.push(`  application: ${row.application.name}`)
    if (row.credential === 'token') lines.push(`  connected channels: ${row.connectedChannelCount}`)
    lines.push(`  guide: /docs/providers/${row.guide}`)
    return lines.join('\n')
}

function formatChecklist(checklist: ProviderSetupChecklist): string {
    return [publicUrlLine(checklist.publicUrl), ...checklist.providers.map(formatRow)].join('\n\n')
}

/**
 * The platform setup checklist on the command line, from the same API answer
 * Studio renders, so a self-hoster can paste a callback into a provider portal
 * or a deployment script without opening a browser.
 */
export function registerProviderSetupCommands(program: Command) {
    const providers = program
        .command('providers')
        .description('Inspect the setup checklist of the platforms that need an application.')

    providers
        .command('setup [provider]')
        .description('Show the callback, scopes, review state and state of each platform.')
        .action(async (provider: string | undefined, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const checklist = (await result(
                connection(options).api.settings['provider-setup'].get()
            )) as ProviderSetupChecklist
            if (provider === undefined) {
                output(checklist, formatChecklist(checklist), options)
                return
            }
            const row = checklist.providers.find(candidate => candidate.providerId === provider)
            if (row === undefined)
                throw new CliError(
                    `No platform named ${provider}. Known platforms: ${checklist.providers
                        .map(candidate => candidate.providerId)
                        .join(', ')}.`,
                    'unknown_provider',
                    2
                )
            output(
                { publicUrl: checklist.publicUrl, provider: row },
                `${publicUrlLine(checklist.publicUrl)}\n\n${formatRow(row)}`,
                options
            )
        })

    providers
        .command('test <provider>')
        .description(
            'Ask the platform the cheapest question it allows about the saved application.'
        )
        .action(async (provider: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const test = (await result(
                connection(options)
                    .api.settings['provider-setup']({ provider: provider })
                    .test.post()
            )) as ProviderSetupTest
            output(test, formatTest(test), options)
            // A named failing step is the report, not an error: the command
            // succeeded at telling the operator what to correct.
        })
}
