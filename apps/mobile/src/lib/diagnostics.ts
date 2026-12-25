import type { PostdotClient } from '@postdot/client'

import { read, routesOf, type Answer, type Call } from './routes'
import { studioKey, type Say, type StudioMessageKey } from './studio-messages'

export type CheckStatus = 'ok' | 'warning' | 'failed' | 'skipped'

export interface Check {
    readonly id: string
    readonly status: CheckStatus
    readonly summary: string
    readonly detail?: string
    readonly target?: string
}

export interface Checks {
    readonly checkedAt: number
    readonly checks: readonly Check[]
}

/** Something that failed on the server in the last days. */
export interface Problem {
    readonly id: string
    readonly occurredAt: number
    readonly source: string
    readonly code: string
    readonly message: string
    readonly projectId: string | null
    readonly subjectType: string | null
    readonly subjectId: string | null
}

export interface Problems {
    readonly items: readonly Problem[]
    readonly nextCursor: string | null
}

interface Routes {
    readonly diagnostics: {
        readonly checks: { readonly post: Call<Checks> }
        readonly problems: {
            readonly get: (options: {
                readonly query: { readonly limit: number; readonly before?: string }
            }) => Promise<Answer<Problems>>
        }
        readonly report: { readonly get: Call<string> }
    }
}

const routes = (client: PostdotClient) => routesOf<Routes>(client).diagnostics

// What asks for something first, then what is fine, then what does not apply.
const order: Readonly<Record<CheckStatus, number>> = { failed: 0, warning: 1, ok: 2, skipped: 3 }

export const byUrgency = (checks: readonly Check[]): readonly Check[] =>
    [...checks].sort((one, other) => order[one.status] - order[other.status])

export async function runChecks(client: PostdotClient): Promise<Checks> {
    const { checkedAt, checks } = read(await routes(client).checks.post())
    return { checkedAt, checks: byUrgency(checks) }
}

const PAGE = 50

export const listProblems = async (client: PostdotClient, before?: string): Promise<Problems> =>
    read(
        await routes(client).problems.get({
            query: { limit: PAGE, ...(before === undefined ? {} : { before }) },
        })
    )

/** The next page under the ones already read. One that moved meanwhile is not shown twice. */
export function withOlder(now: Problems, older: Problems): Problems {
    const known = new Set(now.items.map(({ id }) => id))
    return {
        items: [...now.items, ...older.items.filter(({ id }) => !known.has(id))],
        nextCursor: older.nextCursor,
    }
}

export const readReport = async (client: PostdotClient) => read(await routes(client).report.get())

export const statusWords: Readonly<Record<CheckStatus, StudioMessageKey>> = {
    ok: studioKey('diagnostics_status_ok'),
    warning: studioKey('diagnostics_status_warning'),
    failed: studioKey('diagnostics_status_failed'),
    skipped: studioKey('diagnostics_status_skipped'),
}

const checkNames: Readonly<Record<string, StudioMessageKey>> = {
    database: studioKey('diagnostics_check_database'),
    runtimes: studioKey('diagnostics_check_runtimes'),
    assistant: studioKey('assistant_title'),
    recovery_hold: studioKey('diagnostics_check_recovery'),
    media_storage: studioKey('diagnostics_check_media'),
    email: studioKey('diagnostics_check_email'),
    single_sign_on: studioKey('diagnostics_check_sso'),
    platforms: studioKey('diagnostics_check_platforms'),
    clock: studioKey('diagnostics_check_clock'),
    disk_space: studioKey('diagnostics_check_disk'),
    telemetry: studioKey('diagnostics_check_telemetry'),
}

export function checkName(id: string, say: Say): string {
    const platform = /^platform:(.+)$/u.exec(id)?.[1]
    if (platform !== undefined)
        return say('diagnostics_check_platform', {
            platform: platform.charAt(0).toUpperCase() + platform.slice(1),
        })
    const name = checkNames[id]
    return name === undefined ? id : say(name)
}

const sources: Readonly<Record<string, StudioMessageKey>> = {
    publication: studioKey('diagnostics_source_publication'),
    webhook: studioKey('diagnostics_source_webhook'),
    email: studioKey('diagnostics_source_email'),
    media: studioKey('diagnostics_source_media'),
    sign_in: studioKey('diagnostics_source_sign_in'),
    storage: studioKey('diagnostics_source_storage'),
    request: studioKey('diagnostics_source_request'),
}

export const sourceName = (source: string): StudioMessageKey =>
    sources[source] ?? studioKey('diagnostics_source_worker')
