import { InvalidArgumentError, Option, type Command } from 'commander'

import { CliError, output, positiveInteger, projectConnection, result } from './context'
import type { Options } from './context'
import { commaSeparatedIds, nonnegativeInteger, textOrNone } from './input'

/**
 * Agentic automations for one project: a trigger (manual, schedule or event),
 * a plain-language mission and the actions its owner granted at setup. Runs
 * act as the automation's owner, charge their budget and honour the
 * installation kill switch; `delete` and `run` demand `--confirm`.
 */

const triggerKinds = ['manual', 'schedule', 'event'] as const
type TriggerKind = (typeof triggerKinds)[number]
const eventKinds = ['comment_received', 'publication_failed', 'feed_item'] as const
type EventKind = (typeof eventKinds)[number]
const automationActions = ['draft', 'schedule', 'publish', 'reply_comments'] as const

const weekdayNames: Record<string, number> = {
    sun: 0,
    sunday: 0,
    mon: 1,
    monday: 1,
    tue: 2,
    tuesday: 2,
    wed: 3,
    wednesday: 3,
    thu: 4,
    thursday: 4,
    fri: 5,
    friday: 5,
    sat: 6,
    saturday: 6,
}

function parseDaysOfWeek(value: string): number[] {
    const days = value.split(',').map(part => {
        const token = part.trim().toLowerCase()
        if (token === '') throw new InvalidArgumentError('Expected weekday days like mon,wed.')
        const named = weekdayNames[token]
        if (named !== undefined) return named
        const numeric = Number(token)
        if (!Number.isInteger(numeric) || numeric < 0 || numeric > 6)
            throw new InvalidArgumentError('Weekdays are 0 (Sunday) to 6 (Saturday), or names.')
        return numeric
    })
    return [...new Set(days)]
}

function parseHour(value: string): number {
    const parsed = nonnegativeInteger(value)
    if (parsed > 23) throw new InvalidArgumentError('Expected an hour from 0 to 23.')
    return parsed
}

function parseMinute(value: string): number {
    const parsed = nonnegativeInteger(value)
    if (parsed > 59) throw new InvalidArgumentError('Expected a minute from 0 to 59.')
    return parsed
}

function parseTokenCap(value: string): number | 'none' {
    if (value === 'none') return 'none'
    const parsed = nonnegativeInteger(value)
    if (parsed < 1) throw new InvalidArgumentError('Expected a token cap of at least 1, or none.')
    return parsed
}

type AutomationAction = (typeof automationActions)[number]

function parseAllowedActions(value: string): AutomationAction[] {
    const items = commaSeparatedIds(value)
    for (const item of items) {
        if (!(automationActions as readonly string[]).includes(item))
            throw new InvalidArgumentError(
                `Unknown action "${item}". Valid actions: ${automationActions.join(', ')}`
            )
    }
    return items as AutomationAction[]
}

type ScheduleInput = {
    daysOfWeek?: readonly number[]
    hour?: number
    minute?: number
    timeZone?: string
}

type AutomationSchedule = {
    daysOfWeek: number[]
    hour: number
    minute: number
    timeZone: string
}

function buildSchedule(
    options: ScheduleInput,
    triggerKind: TriggerKind | undefined,
    required: boolean
): AutomationSchedule | undefined {
    const hasAny =
        options.daysOfWeek !== undefined ||
        options.hour !== undefined ||
        options.minute !== undefined ||
        options.timeZone !== undefined
    if (triggerKind !== undefined && triggerKind !== 'schedule' && hasAny)
        throw new CliError(
            'Only a scheduled automation takes schedule flags. Use --trigger schedule.',
            'invalid_input',
            2
        )
    if (!hasAny && !required) return undefined
    if (
        options.daysOfWeek === undefined ||
        options.hour === undefined ||
        options.minute === undefined ||
        options.timeZone === undefined
    )
        throw new CliError(
            'A schedule needs all of --days-of-week, --hour, --minute and --time-zone.',
            'invalid_input',
            2
        )
    return {
        daysOfWeek: [...options.daysOfWeek],
        hour: options.hour,
        minute: options.minute,
        timeZone: options.timeZone,
    }
}

function checkEventKind(
    triggerKind: TriggerKind | undefined,
    eventKind: string | undefined,
    requiredForEvent: boolean
) {
    const chosen = eventKind !== undefined && eventKind !== 'none' ? eventKind : undefined
    if (triggerKind !== undefined && triggerKind !== 'event' && chosen !== undefined)
        throw new CliError(
            'Only an event automation takes --event-kind. Use --trigger event.',
            'invalid_input',
            2
        )
    if (requiredForEvent && triggerKind === 'event' && chosen === undefined)
        throw new CliError(
            'An event automation needs --event-kind comment_received, publication_failed or feed_item.',
            'invalid_input',
            2
        )
    return chosen as EventKind | undefined
}

interface AutomationShape {
    readonly id: string
    readonly name: string
    readonly triggerKind: string
    readonly eventKind: string | null
    readonly status: string
    readonly nextRunAt: number | null
    readonly allowedActions: readonly string[]
    readonly maxActionsPerRun: number
}

function describeAutomation(automation: AutomationShape): string {
    const trigger = automation.eventKind
        ? `${automation.triggerKind} (${automation.eventKind})`
        : automation.triggerKind
    const next =
        automation.nextRunAt === null
            ? ''
            : `  next ${new Date(automation.nextRunAt).toISOString().slice(0, 16).replace('T', ' ')}`
    return `${automation.id}  ${automation.name}  ${trigger}  ${automation.status}${next}  actions:${automation.allowedActions.join(',') || 'none'}  max:${automation.maxActionsPerRun}`
}

type AutomationOptions = Options & {
    project?: string
    automation?: string
    name?: string
    instructions?: string
    trigger?: TriggerKind
    eventKind?: string
    daysOfWeek?: readonly number[]
    hour?: number
    minute?: number
    timeZone?: string
    allowedActions?: readonly AutomationAction[]
    channels?: readonly string[] | boolean
    maxActions?: number
    perRunCap?: number | 'none'
    model?: string
    pause?: boolean
    resume?: boolean
    pausedReason?: string
    limit?: number
}

function addTriggerOptions(target: Command, forUpdate: boolean) {
    target
        .addOption(
            new Option(
                '--trigger <kind>',
                forUpdate ? 'Trigger kind; omit to keep it' : 'Trigger kind (default: manual)'
            ).choices([...triggerKinds])
        )
        .addOption(
            new Option(
                '--event-kind <kind>',
                forUpdate
                    ? 'Event to listen for: comment_received, publication_failed or feed_item; none clears it'
                    : 'Event to listen for: comment_received, publication_failed or feed_item (required with --trigger event)'
            ).choices([...eventKinds, 'none'])
        )
        .option(
            '--days-of-week <days>',
            'Weekdays the run may start on, comma-separated 0-6 or names like mon,wed (0 is Sunday)',
            parseDaysOfWeek
        )
        .option('--hour <hour>', 'Hour of the scheduled run, 0 to 23', parseHour)
        .option('--minute <minute>', 'Minute of the scheduled run, 0 to 59', parseMinute)
        .option('--time-zone <zone>', 'IANA time zone of the schedule, for example Europe/Paris')
    return target
}

function channelIdsOf(options: AutomationOptions): readonly string[] | null | undefined {
    if (options.channels === false) return null
    if (Array.isArray(options.channels)) return options.channels
    return undefined
}

function perRunCapOf(options: AutomationOptions): number | null | undefined {
    if (options.perRunCap === undefined) return undefined
    return options.perRunCap === 'none' ? null : options.perRunCap
}

export function registerAutomationCommands(program: Command) {
    const automations = program
        .command('automations')
        .description('Manage a project’s agentic automations and their runs.')

    automations
        .command('list')
        .description('List the automations of a project with their trigger and grant.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot automations list --project proj-1\n  postdot automations list --json'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AutomationOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(client.api.projects({ projectId }).automations.get())) as {
                readonly automations: readonly AutomationShape[]
                readonly canManage: boolean
            }
            output(
                body,
                body.automations.length === 0
                    ? 'No automations yet. Create one with postdot automations create.'
                    : body.automations.map(describeAutomation).join('\n'),
                options
            )
        })

    const create = addTriggerOptions(
        automations
            .command('create')
            .description('Create an automation owned by you; its runs charge your budget.')
            .option('--project <id>', 'Project identifier (or profile default)')
            .requiredOption('--name <text>', 'Automation name')
            .requiredOption('--instructions <text>', 'Plain-language mission for the assistant')
            .option(
                '--allowed-actions <actions>',
                `Comma-separated grant: ${automationActions.join(', ')}`,
                parseAllowedActions
            )
            .option(
                '--channels <ids>',
                'Comma-separated channel IDs in scope; omit for any channel of the project',
                commaSeparatedIds
            )
            .option('--no-channels', 'Any channel of the project (the default scope)')
            .option(
                '--max-actions <count>',
                'Most actions one run may take, 1 to 1000',
                positiveInteger
            )
            .option(
                '--per-run-cap <tokens|none>',
                'Tokens one run may spend, or none for no per-run cap',
                parseTokenCap
            )
            .option('--model <name>', 'Model override for this automation'),
        false
    )
    create.action(async (_local, command: Command) => {
        const options = command.optsWithGlobals<AutomationOptions>()
        const { client, projectId } = projectConnection(options)
        const triggerKind: TriggerKind = options.trigger ?? 'manual'
        const eventKind = checkEventKind(triggerKind, options.eventKind, true)
        const schedule = buildSchedule(options, triggerKind, triggerKind === 'schedule')
        if (options.maxActions !== undefined && options.maxActions > 1000)
            throw new CliError('--max-actions is at most 1000.', 'invalid_input', 2)
        const channelIds = channelIdsOf(options)
        const perRunTokenCap = perRunCapOf(options)
        const body = (await result(
            client.api.projects({ projectId }).automations.post({
                name: options.name!,
                instructions: options.instructions!,
                triggerKind,
                ...(eventKind === undefined ? {} : { eventKind }),
                ...(schedule === undefined ? {} : { schedule }),
                ...(options.allowedActions === undefined
                    ? {}
                    : { allowedActions: [...options.allowedActions] }),
                ...(channelIds === undefined
                    ? {}
                    : { channelIds: channelIds === null ? null : [...channelIds] }),
                ...(options.maxActions === undefined
                    ? {}
                    : { maxActionsPerRun: options.maxActions }),
                ...(perRunTokenCap === undefined ? {} : { perRunTokenCap }),
                ...(options.model === undefined ? {} : { model: options.model }),
            })
        )) as unknown as AutomationShape
        output(body, `Created automation ${describeAutomation(body)}`, options)
    })

    automations
        .command('get')
        .description('Read one automation with its trigger, instructions and grant.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--automation <id>', 'Automation identifier')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AutomationOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(
                client.api
                    .projects({ projectId })
                    .automations({ automationId: options.automation! })
                    .get()
            )) as unknown as AutomationShape & { readonly instructions: string }
            output(body, `${describeAutomation(body)}\n${body.instructions}`, options)
        })

    const update = addTriggerOptions(
        automations
            .command('update')
            .description(
                'Edit an automation’s mission, trigger, grant or pause state; omitted flags keep their value.'
            )
            .option('--project <id>', 'Project identifier (or profile default)')
            .requiredOption('--automation <id>', 'Automation identifier')
            .option('--name <text>', 'New automation name')
            .option('--instructions <text>', 'New plain-language mission')
            .option(
                '--allowed-actions <actions>',
                `Comma-separated grant: ${automationActions.join(', ')}`,
                parseAllowedActions
            )
            .option('--channels <ids>', 'Comma-separated channel IDs in scope', commaSeparatedIds)
            .option('--no-channels', 'Clear the channel scope (any channel of the project)')
            .option(
                '--max-actions <count>',
                'Most actions one run may take, 1 to 1000',
                positiveInteger
            )
            .option(
                '--per-run-cap <tokens|none>',
                'Tokens one run may spend, or none to clear the cap',
                parseTokenCap
            )
            .option('--model <name>', 'Model override, or none to clear it', textOrNone)
            .option('--pause', 'Pause the automation; future runs stop until resumed')
            .option('--resume', 'Resume a paused automation')
            .option('--paused-reason <text>', 'Why the automation is paused'),
        true
    )
    update.action(async (_local, command: Command) => {
        const options = command.optsWithGlobals<AutomationOptions>()
        const { client, projectId } = projectConnection(options)
        if (options.pause && options.resume)
            throw new CliError('Pass --pause or --resume, not both.', 'invalid_input', 2)
        if (options.maxActions !== undefined && options.maxActions > 1000)
            throw new CliError('--max-actions is at most 1000.', 'invalid_input', 2)
        const eventKind = checkEventKind(options.trigger, options.eventKind, false)
        const schedule = buildSchedule(options, options.trigger, false)
        const channelIds = channelIdsOf(options)
        const perRunTokenCap = perRunCapOf(options)
        const patch = {
            ...(options.name === undefined ? {} : { name: options.name }),
            ...(options.instructions === undefined ? {} : { instructions: options.instructions }),
            ...(options.trigger === undefined ? {} : { triggerKind: options.trigger }),
            ...(options.eventKind === undefined
                ? {}
                : { eventKind: options.eventKind === 'none' ? null : eventKind }),
            ...(schedule === undefined ? {} : { schedule }),
            ...(options.allowedActions === undefined
                ? {}
                : { allowedActions: [...options.allowedActions] }),
            ...(channelIds === undefined
                ? {}
                : { channelIds: channelIds === null ? null : [...channelIds] }),
            ...(options.maxActions === undefined ? {} : { maxActionsPerRun: options.maxActions }),
            ...(perRunTokenCap === undefined ? {} : { perRunTokenCap }),
            ...(options.model === undefined
                ? {}
                : { model: options.model === 'none' ? null : options.model }),
            ...(options.pause
                ? { status: 'paused' as const }
                : options.resume
                  ? { status: 'active' as const }
                  : {}),
            ...(options.pausedReason === undefined ? {} : { pausedReason: options.pausedReason }),
        }
        if (Object.keys(patch).length === 0)
            throw new CliError('Pass at least one flag to update.', 'invalid_input', 2)
        const body = (await result(
            client.api
                .projects({ projectId })
                .automations({ automationId: options.automation! })
                .patch(patch)
        )) as unknown as AutomationShape
        output(body, `Updated automation ${describeAutomation(body)}`, options)
    })

    automations
        .command('delete')
        .description('Delete an automation and its whole run history.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--automation <id>', 'Automation identifier')
        .requiredOption('--confirm', 'Confirm the deletion; it cannot be undone')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AutomationOptions>()
            const { client, projectId } = projectConnection(options)
            await result(
                client.api
                    .projects({ projectId })
                    .automations({ automationId: options.automation! })
                    .delete()
            )
            output({ deleted: true }, `Deleted automation ${options.automation}.`, options)
        })

    automations
        .command('run')
        .description('Run an automation now, as its owner; refuses while paused or over budget.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--automation <id>', 'Automation identifier')
        .requiredOption('--confirm', 'Confirm starting a run that spends assistant tokens')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AutomationOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(
                client.api
                    .projects({ projectId })
                    .automations({ automationId: options.automation! })
                    .run.post()
            )) as unknown as {
                readonly id: string
                readonly status: string
                readonly summary: string | null
                readonly totalTokens: number
            }
            output(
                body,
                `Run ${body.id}: ${body.status}, ${body.totalTokens} tokens${body.summary ? ` — ${body.summary}` : ''}`,
                options
            )
        })

    automations
        .command('runs')
        .description('Read an automation’s run history, newest first.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--automation <id>', 'Automation identifier')
        .option('--limit <count>', 'Runs to return, 1 to 100 (default 20)', positiveInteger)
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AutomationOptions>()
            const { client, projectId } = projectConnection(options)
            if (options.limit !== undefined && options.limit > 100)
                throw new CliError('--limit is at most 100.', 'invalid_input', 2)
            const body = (await result(
                client.api
                    .projects({ projectId })
                    .automations({ automationId: options.automation! })
                    .runs.get(
                        options.limit === undefined
                            ? undefined
                            : { query: { limit: options.limit } }
                    )
            )) as unknown as {
                readonly runs: readonly {
                    readonly id: string
                    readonly status: string
                    readonly triggeredBy: string
                    readonly totalTokens: number
                    readonly startedAt: number
                    readonly summary: string | null
                    readonly errorMessage: string | null
                }[]
            }
            output(
                body,
                body.runs.length === 0
                    ? 'No runs yet.'
                    : body.runs
                          .map(
                              run =>
                                  `${run.id}  ${new Date(run.startedAt).toISOString().slice(0, 16).replace('T', ' ')}  ${run.triggeredBy}  ${run.status}  ${run.totalTokens} tokens${run.summary ? `  ${run.summary}` : run.errorMessage ? `  ${run.errorMessage}` : ''}`
                          )
                          .join('\n'),
                options
            )
        })
}

/** The CLI commands' choices, exported so the parity test names the same operations. */
export const automationCommandOperationIds = [
    'listProjectAutomations',
    'createProjectAutomation',
    'getProjectAutomation',
    'updateProjectAutomation',
    'deleteProjectAutomation',
    'runProjectAutomation',
    'listProjectAutomationRuns',
] as const
