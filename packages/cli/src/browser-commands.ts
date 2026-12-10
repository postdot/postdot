import type { Command } from 'commander'

import { CliError, connection, output, result, type Options } from './context'
import { commandAt, requireConfirmation } from './operation-commands'

/**
 * Project browser sessions (SPEC-022 PR 2): signing out deletes the project's
 * browser archive and its wrapped key. An API key needs `browser:manage` for
 * the project; signing in again happens in Studio, never from a terminal.
 *
 * Tab records (SPEC-022 PR 3) are read-only here: `tabs` lists the saved
 * strip for a project. Opening, activating, and closing tabs stays in Studio
 * and over HTTP in this release; write parity lands with the access step.
 */
export function registerBrowserCommands(program: Command) {
    const browser = commandAt(
        program,
        'browser',
        'Manage the Assistant browser sessions that belong to a project.'
    )

    const signOut = browser
        .command('sign-out')
        .description(
            "Sign out of this project's browser session. Scheduled browser publishing for the project then stops as signed out until someone signs in again in Studio."
        )
        .requiredOption('--project <id>', 'Project identifier')
        .option('--session <name>', 'Browser session name', 'default')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string; session: string }>()
            if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(local.session)) {
                throw new CliError('Use a browser session name like my-blog.', 'invalid_input', 2)
            }
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.sessions({ name: local.session })
                    .clear.post({ confirm: true })
            )
            output(
                body,
                body.wasSignedIn
                    ? `Signed out of the ${local.session} browser session for project ${local.project}.`
                    : `The ${local.session} browser session for project ${local.project} was already signed out.`,
                options
            )
        })
    requireConfirmation(signOut)

    browser
        .command('tabs')
        .description(
            'List the browser tabs saved for a project, with the active tab marked. Read-only: tabs open and close in Studio.'
        )
        .requiredOption('--project <id>', 'Project identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string }>()
            const body = await result(
                connection(options).api.projects({ projectId: local.project }).browser.tabs.get()
            )
            const text =
                body.tabs.length === 0
                    ? `No browser tabs are saved for project ${local.project}.`
                    : body.tabs
                          .map(
                              tab =>
                                  `${tab.ordinal}. ${tab.title ? `${tab.title} - ` : ''}${tab.url}${tab.ordinal === body.activeOrdinal ? ' (active)' : ''}`
                          )
                          .join('\n')
            output(body, text, options)
        })
}
