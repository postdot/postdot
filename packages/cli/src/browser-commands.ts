import type { Command } from 'commander'

import { CliError, connection, output, result, type Options } from './context'
import { commandAt, requireConfirmation } from './operation-commands'

const sessionPattern = /^[a-z0-9][a-z0-9-]{0,39}$/

function sessionFlags(command: Command) {
    return command.option('--session <name>', 'Browser session name', 'default')
}

function checkedSession(session: string): string {
    if (!sessionPattern.test(session)) {
        throw new CliError('Use a browser session name like my-blog.', 'invalid_input', 2)
    }
    return session
}

/**
 * The project browser from a terminal (SPEC-022 PR 5).
 *
 * The same contract as the panel and the API: `status` reads the session and
 * the queue, `start` and `queue` drive waiting starts, `open` and `tabs`
 * drive the page, `tab` opens, activates and closes saved tabs, and
 * `sign-out` ends the project's sign-in with a confirmation. A terminal never
 * watches the page: there is no `watch` command, because a terminal cannot
 * show a page and should not pretend to.
 * API keys reach all of this and never receive a frame or take control.
 */
export function registerBrowserCommands(program: Command) {
    const browser = commandAt(
        program,
        'browser',
        'Operate the Assistant browser that belongs to a project.'
    )

    browser
        .command('status')
        .description(
            'Show the project browser session, who may open it, and how many starts are live or waiting.'
        )
        .requiredOption('--project <id>', 'Project identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string }>()
            const body = await result(
                connection(options).api.projects({ projectId: local.project }).browser.get()
            )
            const access =
                body.access === 'owners'
                    ? 'Only project owners open this browser.'
                    : 'Project editors and owners open this browser.'
            const sessions =
                body.sessions.length === 0
                    ? 'No browser session is saved for this project yet.'
                    : `Sessions: ${body.sessions.map(session => session.name).join(', ')}.`
            output(
                body,
                [
                    access,
                    sessions,
                    `Live starts: ${body.queue.live} of ${body.queue.maxLive}. Waiting: ${body.queue.waiting} of ${body.queue.maxWaiting}.`,
                ].join(' '),
                options
            )
        })

    sessionFlags(browser.command('start'))
        .description('Start the project browser session, waiting in line when the server is full.')
        .requiredOption('--project <id>', 'Project identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string; session: string }>()
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.sessions.post({ name: checkedSession(local.session) })
            )
            output(
                body,
                body.state === 'ready'
                    ? `Started the ${body.name} browser session for project ${local.project}.`
                    : `Starting the browser, position ${body.position}. Ticket: ${body.ticket}. Poll it with browser queue status.`,
                options
            )
        })

    const queue = browser
        .command('queue')
        .description('Read or cancel a waiting browser start by its ticket.')

    queue
        .command('status <ticket>')
        .description('Show where a waiting browser start stands.')
        .requiredOption('--project <id>', 'Project identifier')
        .action(async (ticket: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string }>()
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.sessions.queue({ ticket })
                    .get()
            )
            output(
                body,
                body.state === 'queued'
                    ? `Browser start ${body.ticket} is queued at position ${body.position} of ${body.waiting} waiting.`
                    : `Browser start ${body.ticket} is ${body.state}.`,
                options
            )
        })

    queue
        .command('cancel <ticket>')
        .description('Remove a waiting browser start from the line.')
        .requiredOption('--project <id>', 'Project identifier')
        .action(async (ticket: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string }>()
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.sessions.queue.cancel.post({ ticket })
            )
            output(body, `Cancelled the waiting browser start ${ticket}.`, options)
        })

    sessionFlags(browser.command('open <url>'))
        .description(
            'Open an http or https address in the project browser and print where it landed.'
        )
        .requiredOption('--project <id>', 'Project identifier')
        .action(async (url: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string; session: string }>()
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.navigate.post({
                        url,
                        session: checkedSession(local.session),
                    })
            )
            output(body, `Opened ${body.url} in the ${body.name} browser session.`, options)
        })

    sessionFlags(browser.command('navigate <url>'))
        .description('Alias of open: go to an address in the project browser.')
        .requiredOption('--project <id>', 'Project identifier')
        .action(async (url: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string; session: string }>()
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.navigate.post({
                        url,
                        session: checkedSession(local.session),
                    })
            )
            output(body, `Opened ${body.url} in the ${body.name} browser session.`, options)
        })

    browser
        .command('back')
        .description('Go back one page in the project browser history.')
        .requiredOption('--project <id>', 'Project identifier')
        .option('--session <name>', 'Browser session name', 'default')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string; session: string }>()
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.history.back.post({ session: checkedSession(local.session) })
            )
            output(body, `The ${body.name} browser is at ${body.url}.`, options)
        })

    browser
        .command('forward')
        .description('Go forward one page in the project browser history.')
        .requiredOption('--project <id>', 'Project identifier')
        .option('--session <name>', 'Browser session name', 'default')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string; session: string }>()
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.history.forward.post({ session: checkedSession(local.session) })
            )
            output(body, `The ${body.name} browser is at ${body.url}.`, options)
        })

    browser
        .command('reload')
        .description('Reload the current project browser page.')
        .requiredOption('--project <id>', 'Project identifier')
        .option('--session <name>', 'Browser session name', 'default')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string; session: string }>()
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.reload.post({ session: checkedSession(local.session) })
            )
            output(body, `Reloaded the ${body.name} browser at ${body.url}.`, options)
        })

    browser
        .command('tabs')
        .description('List the project browser tabs, with the active tab marked.')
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

    const tab = browser
        .command('tab')
        .description('Open, activate or close one tab in the project browser strip.')

    sessionFlags(tab.command('open <url>'))
        .description('Open an address as a new tab and make it the live page.')
        .requiredOption('--project <id>', 'Project identifier')
        .option('--title <title>', 'Tab title')
        .action(async (url: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string; session: string; title?: string }>()
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.tabs.post({
                        url,
                        session: checkedSession(local.session),
                        ...(local.title === undefined ? {} : { title: local.title }),
                    })
            )
            output(
                body,
                body.materialization === 'failed'
                    ? `Saved the tab, but the live page did not open it: ${body.materializeError ?? 'the browser is unavailable'}`
                    : `Opened ${body.tab.url} as tab ${body.tab.ordinal} of the ${body.sessionName} browser session.`,
                options
            )
        })

    tab.command('activate <ordinal>')
        .description('Make a saved tab the live page.')
        .requiredOption('--project <id>', 'Project identifier')
        .action(async (ordinal: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string }>()
            if (!/^[0-9]+$/.test(ordinal)) {
                throw new CliError('Use the tab number from browser tabs.', 'invalid_input', 2)
            }
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.tabs({ ordinal })
                    .activate.post()
            )
            output(
                body,
                `Tab ${ordinal} is the live page of the ${body.sessionName} browser.`,
                options
            )
        })

    tab.command('close <ordinal>')
        .description('Close one tab in the project browser strip.')
        .requiredOption('--project <id>', 'Project identifier')
        .action(async (ordinal: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string }>()
            if (!/^[0-9]+$/.test(ordinal)) {
                throw new CliError('Use the tab number from browser tabs.', 'invalid_input', 2)
            }
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.tabs({ ordinal })
                    .delete()
            )
            const remaining =
                body.tabs.length === 0
                    ? 'No browser tabs are left.'
                    : `Tabs left: ${body.tabs.map(candidate => candidate.ordinal).join(', ')}.`
            output(body, `Closed tab ${ordinal}. ${remaining}`, options)
        })

    const signOut = sessionFlags(browser.command('sign-out'))
        .description(
            "Sign out of this project's browser session. Scheduled browser publishing for the project then stops as signed out until someone signs in again in Studio."
        )
        .requiredOption('--project <id>', 'Project identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const local = command.opts<{ project: string; session: string }>()
            const session = checkedSession(local.session)
            const body = await result(
                connection(options)
                    .api.projects({ projectId: local.project })
                    .browser.sessions({ name: session })
                    .clear.post({ confirm: true })
            )
            output(
                body,
                body.wasSignedIn
                    ? `Signed out of the ${session} browser session for project ${local.project}.`
                    : `The ${session} browser session for project ${local.project} was already signed out.`,
                options
            )
        })
    requireConfirmation(signOut)
}
