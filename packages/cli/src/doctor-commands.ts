import type { Command } from 'commander'

import { describeAutonomy } from './admin-commands'
import { compareServerVersion, minimumServerVersion } from './compatibility'
import { CliError, connection, output, publicClient, result, type Options } from './context'

type CheckId = 'server' | 'version' | 'key' | 'read'
type CheckStatus = 'pass' | 'warn' | 'fail'

interface Check {
    readonly id: CheckId
    readonly status: CheckStatus
    readonly summary: string
    readonly fix: string | null
}

interface DoctorReport {
    readonly ok: boolean
    readonly checks: readonly Check[]
}

interface AccessKeySummary {
    readonly kind: 'session' | 'api_key'
    readonly projectAccess: 'all' | readonly string[]
    readonly actionAccess: 'all' | readonly string[]
    readonly isInstanceAdmin: boolean
    /** The server reports the key name once the `/api/access/key` schema carries it. */
    readonly name?: string | null
}

interface CheckOutcome {
    readonly status: CheckStatus
    readonly summary: string
    readonly fix?: string
}

const labels: Record<CheckId, string> = {
    server: 'Server',
    version: 'Version',
    key: 'Key',
    read: 'Read call',
}
const labelWidth = Math.max(...Object.values(labels).map(label => label.length))

const apiKeyFix =
    'create a key in Studio under Preferences, API keys, then pass it with POSTDOT_API_KEY or save it with auth login.'

const defaultFixes: Record<CheckId, string> = {
    server: 'start the server, or point --base-url (or POSTDOT_URL) at the right origin, then run postdot doctor again.',
    version:
        'check that --base-url points at the server and that it answers GET /api/version, then run postdot doctor again.',
    key: apiKeyFix,
    read: 'check that the key can read projects; a project-scoped key needs the project:read capability.',
}

function plural(count: number, noun: string) {
    return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function describeProjects(projectAccess: 'all' | readonly string[]) {
    return projectAccess === 'all' ? 'all projects' : plural(projectAccess.length, 'project')
}

function describeActions(actionAccess: 'all' | readonly string[]) {
    if (actionAccess === 'all') return 'all actions'
    if (actionAccess.length === 0) return 'no actions'
    const shown = actionAccess.slice(0, 4)
    const more = actionAccess.length > shown.length ? ', ...' : ''
    return `${plural(actionAccess.length, 'action')} (${shown.join(', ')}${more})`
}

function describeKey(summary: AccessKeySummary) {
    const name = summary.name?.trim() ?? ''
    const subject =
        summary.kind === 'api_key'
            ? `API key ${name.length > 0 ? name : 'unnamed'}`
            : 'session credential'
    // The key's own rights: its owner may administer the installation while the key may not.
    const administers =
        summary.isInstanceAdmin &&
        (summary.kind === 'session' ||
            (summary.projectAccess === 'all' &&
                (summary.actionAccess === 'all' ||
                    summary.actionAccess.includes('instance:admin'))))
    return [
        subject,
        describeProjects(summary.projectAccess),
        ...(summary.kind === 'api_key' ? [describeAutonomy(summary.actionAccess)] : []),
        describeActions(summary.actionAccess),
        ...(administers ? ['can administer the installation'] : []),
    ].join(', ')
}

/** The HTTP status a refused call carried, or null when the failure never reached the server. */
function responseStatus(error: CliError): number | null {
    const details = error.details
    if (typeof details !== 'object' || details === null || !('status' in details)) return null
    return typeof details.status === 'number' ? details.status : null
}

async function runCheck(id: CheckId, check: () => Promise<CheckOutcome>): Promise<Check> {
    try {
        const outcome = await check()
        return {
            id,
            status: outcome.status,
            summary: outcome.summary,
            fix: outcome.fix ?? null,
        }
    } catch (error) {
        if (!(error instanceof CliError)) throw error
        // `result()` words a missing response around writes; doctor only reads.
        if (error.code === 'transport_error')
            return {
                id,
                status: 'fail',
                summary: 'no response from the server',
                fix: defaultFixes.server,
            }
        // A 403 means the server recognised the key and refused this call: the fix is the
        // capability or role, not a new credential.
        if (responseStatus(error) === 403)
            return {
                id,
                status: 'fail',
                summary: `this key lacks the capability or role this check needs (${error.message})`,
                fix: defaultFixes[id],
            }
        const credentialProblem = error.exitCode === 3
        return {
            id,
            status: 'fail',
            summary: credentialProblem ? `authentication failed (${error.message})` : error.message,
            fix: credentialProblem ? apiKeyFix : defaultFixes[id],
        }
    }
}

async function checkServer(options: Options) {
    return await runCheck('server', async () => {
        const health = await result(publicClient(options).health.get())
        if (health.status !== 'ok')
            return { status: 'fail', summary: `health reports ${health.status}` }
        return { status: 'pass', summary: 'reachable' }
    })
}

async function checkVersion(options: Options) {
    const observed: { version: string | null } = { version: null }
    const check = await runCheck('version', async () => {
        // `/api/version` is public, so a missing key cannot make a healthy server look broken.
        const release = await result(publicClient(options).api.version.get())
        observed.version = release.version
        const comparison = compareServerVersion(release.version)
        return {
            status: comparison.status,
            summary: comparison.detail,
            ...(comparison.status === 'fail'
                ? { fix: `upgrade the server to Postdot ${minimumServerVersion} or later.` }
                : {}),
        }
    })
    return { check, reportedVersion: observed.version }
}

async function checkKey(options: Options) {
    return await runCheck('key', async () => {
        const grant = await result(connection(options).api.access.key.get())
        return { status: 'pass', summary: describeKey(grant) }
    })
}

async function checkRead(options: Options) {
    return await runCheck('read', async () => {
        const body = await result(connection(options).api.projects.get())
        return {
            status: 'pass',
            summary:
                body.projects.length === 0
                    ? 'no projects found'
                    : `${plural(body.projects.length, 'project')} reachable`,
        }
    })
}

async function inspect(options: Options): Promise<DoctorReport> {
    const server = await checkServer(options)
    const version = await checkVersion(options)
    const key = await checkKey(options)
    const read = await checkRead(options)
    const checks: Check[] = [
        version.reportedVersion === null || server.status !== 'pass'
            ? server
            : { ...server, summary: `reachable (Postdot ${version.reportedVersion})` },
        version.check,
        key,
        read,
    ]
    return { ok: !checks.some(check => check.status === 'fail'), checks }
}

function render(report: DoctorReport) {
    const lines = ['Postdot doctor']
    for (const check of report.checks) {
        lines.push(`${labels[check.id].padEnd(labelWidth)}  ${check.summary}`)
        if (check.fix !== null) lines.push(`Fix: ${check.fix}`)
    }
    const failed = report.checks.filter(check => check.status === 'fail').length
    const total = report.checks.length
    lines.push(
        '',
        failed === 0 ? `All ${total} checks passed.` : `${failed} of ${total} checks failed.`
    )
    return lines.join('\n')
}

export function registerDoctorCommands(program: Command) {
    program
        .command('doctor')
        .description(
            'Check the server, its release, the API key and a read call, then report what to fix.'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const report = await inspect(options)
            output(report, render(report), options)
            if (!report.ok)
                throw new CliError(
                    'Some checks failed. Fix them and run postdot doctor again.',
                    'doctor_failed',
                    1
                )
        })
}
