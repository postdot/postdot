import type { PostdotClient } from '@postdot/client'

import { MobileApiError, parseApiError } from './api'
import { refusalWord } from './refusals'
import { studioKey, type StudioMessageKey, type StudioMessageParams } from './studio-messages'

export type LifecycleState = 'active' | 'archiving' | 'archived' | 'deleting' | 'deleted'
export type LifecycleAction = 'archive' | 'restore' | 'delete'

/** What a project holds, and so what archiving or deleting it touches. */
export interface ProjectImpact {
    readonly kind: 'project' | 'workspace'
    readonly id: string
    readonly name: string
    readonly state: LifecycleState
    readonly imageUrl: string | null
    /** The state of things this was read in: the server refuses an answer given on another. */
    readonly fingerprint: string
    readonly cleanupPending: number
    readonly counts: Readonly<Record<string, number>>
    readonly publications: Readonly<Record<string, number>>
    readonly pending: number
    readonly uncertain: number
}

/** What a person has to say before the server goes on. */
export interface LifecycleAnswers {
    readonly cancelPending: boolean
    readonly acknowledgeUncertain: boolean
    readonly confirmName: string
}

export const noAnswers: LifecycleAnswers = {
    cancelPending: false,
    acknowledgeUncertain: false,
    confirmName: '',
}

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

type Body = LifecycleAnswers & { readonly fingerprint: string }

/** The routes the shared client type leaves out, as the server declares them. */
interface Routes {
    readonly 'resource-removals': {
        get(): Promise<Answer<{ readonly resources: readonly ProjectImpact[] }>>
    }
    projects(args: { readonly projectId: string }): {
        readonly lifecycle: {
            get(): Promise<Answer<ProjectImpact>>
            delete(body: Body): Promise<Answer<ProjectImpact>>
            readonly archive: { post(body: Body): Promise<Answer<ProjectImpact>> }
            readonly restore: { post(body: Body): Promise<Answer<ProjectImpact>> }
        }
    }
}

const routes = (client: PostdotClient) => client.api as unknown as Routes

function read<T>({ data, error, status }: Answer<T>): T {
    if (error !== null || data === null) throw parseApiError(status, error)
    return data
}

/** Null for whoever may not archive or delete the project. */
export async function readImpact(
    client: PostdotClient,
    projectId: string
): Promise<ProjectImpact | null> {
    try {
        return read(await routes(client).projects({ projectId }).lifecycle.get())
    } catch (caught) {
        if (caught instanceof MobileApiError && [403, 404].includes(caught.status)) return null
        throw caught
    }
}

/** The projects put away that the person may bring back, and those still being removed. */
export async function listArchivedProjects(
    client: PostdotClient
): Promise<readonly ProjectImpact[]> {
    const { resources } = read(await routes(client)['resource-removals'].get())
    return resources.filter(({ kind, state }) => kind === 'project' && state !== 'deleted')
}

export async function changeLifecycle(
    client: PostdotClient,
    { id, fingerprint }: ProjectImpact,
    action: LifecycleAction,
    answers: LifecycleAnswers
): Promise<ProjectImpact> {
    const { lifecycle } = routes(client).projects({ projectId: id })
    const body = { ...answers, fingerprint }
    if (action === 'delete') return read(await lifecycle.delete(body))
    return read(await lifecycle[action].post(body))
}

const refusals: Readonly<Record<string, StudioMessageKey>> = {
    stale_impact: studioKey('lifecycle_error_stale'),
    cancellation_required: studioKey('lifecycle_error_cancel'),
    name_required: studioKey('lifecycle_error_name'),
    uncertain_outcomes: studioKey('lifecycle_error_uncertain'),
    workspace_archived: studioKey('lifecycle_error_workspace'),
    retirement_started: studioKey('lifecycle_error_started'),
}

export const lifecycleRefusal = (error: unknown): StudioMessageKey =>
    (error instanceof MobileApiError ? refusals[error.code] : undefined) ?? refusalWord(error)

export type Sentence = readonly [key: StudioMessageKey, params?: StudioMessageParams]

/** What happens to the posts, the channels and the media, in Studio's order. */
export function consequences(
    { publications, counts }: Pick<ProjectImpact, 'publications' | 'counts'>,
    action: 'archive' | 'delete',
    cancelPending: boolean
): readonly Sentence[] {
    const counted = (count: number) => ({ count, total: count })
    const scheduled = (publications.scheduled ?? 0) + (publications.ready ?? 0)
    const media = counts.media_assets ?? 0
    const deletes = action === 'delete'
    return [
        scheduled === 0
            ? [studioKey('lifecycle_no_scheduled')]
            : [
                  cancelPending
                      ? studioKey('lifecycle_scheduled_cancelled')
                      : studioKey('lifecycle_scheduled_pending'),
                  counted(scheduled),
              ],
        [
            deletes
                ? studioKey('lifecycle_project_channels_removed')
                : studioKey('lifecycle_project_channels_stopped'),
            counted(counts.channels ?? 0),
        ],
        media === 0
            ? [
                  deletes
                      ? studioKey('lifecycle_posts_deleted')
                      : studioKey('lifecycle_posts_retained'),
              ]
            : [
                  deletes
                      ? studioKey('lifecycle_media_deleted')
                      : studioKey('lifecycle_media_retained'),
                  counted(media),
              ],
    ]
}

/** Everything the server asks for was answered. */
export function isAnswered(
    { pending, uncertain, name }: Pick<ProjectImpact, 'pending' | 'uncertain' | 'name'>,
    action: 'archive' | 'delete',
    answers: LifecycleAnswers
): boolean {
    if (pending > 0 && !answers.cancelPending) return false
    if (action === 'archive') return true
    return answers.confirmName === name && (uncertain === 0 || answers.acknowledgeUncertain)
}

export const isMoving = (state: LifecycleState): boolean =>
    state === 'archiving' || state === 'deleting'
