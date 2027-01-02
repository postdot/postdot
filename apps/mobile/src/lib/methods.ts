import type { LibraryMethod, LibraryMethodKey, MethodPortrait, ProjectMethod } from '@postdot/core'

import { MobileApiError, sharedJson, type SharedConnection } from './api'
import type { MobileLocale } from './i18n'
import { formatList } from './list-format'
import { studioKey, type Say, type StudioMessageKey } from './studio-messages'

/** The methods of a project: ways of going about posts, ours or made for it (ADR-122). */

export interface ProjectMethods {
    readonly methods: readonly ProjectMethod[]
    readonly library: readonly LibraryMethod[]
    readonly canManage: boolean
    readonly canTry: boolean
}
export interface MethodWords {
    readonly name: string
    readonly lines: readonly string[]
}

const at = (projectId: string, path = '', language?: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/methods${path}${language === undefined ? '' : `?language=${language}`}`
const one = (id: string) => `/${encodeURIComponent(id)}`

/** Null where this server knows no method, or shows none to this person. */
export async function readMethods(
    connection: SharedConnection,
    projectId: string,
    language: string,
    signal?: AbortSignal
): Promise<ProjectMethods | null> {
    try {
        return (await sharedJson(connection, at(projectId, '', language), {
            method: 'GET',
            ...(signal === undefined ? {} : { signal }),
        })) as ProjectMethods
    } catch (caught) {
        if (caught instanceof MobileApiError && [403, 404].includes(caught.status)) return null
        throw caught
    }
}

export const readMethod = (
    connection: SharedConnection,
    projectId: string,
    id: string,
    language: string
) =>
    sharedJson(connection, at(projectId, one(id), language), {
        method: 'GET',
    }) as Promise<ProjectMethod>

export const addMethod = (
    connection: SharedConnection,
    projectId: string,
    key: LibraryMethodKey,
    language: string
) =>
    sharedJson(connection, at(projectId, '', language), {
        method: 'POST',
        withOrigin: true,
        body: { key },
    }) as Promise<ProjectMethod>

export const restoreMethod = (
    connection: SharedConnection,
    projectId: string,
    restore: string,
    language: string
) =>
    sharedJson(connection, at(projectId, '', language), {
        method: 'POST',
        withOrigin: true,
        body: { restore },
    }) as Promise<ProjectMethod>

export const removeMethod = async (
    connection: SharedConnection,
    projectId: string,
    id: string
): Promise<void> => {
    await sharedJson(connection, at(projectId, one(id)), { method: 'DELETE', withOrigin: true })
}

export const correctMethod = (
    connection: SharedConnection,
    method: Pick<ProjectMethod, 'id' | 'projectId' | 'revision'>,
    words: MethodWords,
    language: string
) =>
    sharedJson(connection, at(method.projectId, one(method.id), language), {
        method: 'PATCH',
        withOrigin: true,
        body: { ...words, revision: method.revision },
    }) as Promise<ProjectMethod>

export const answerMethod = (
    connection: SharedConnection,
    method: Pick<ProjectMethod, 'id' | 'projectId' | 'revision'>,
    answer: { readonly keep: boolean; readonly text?: MethodWords },
    language: string
) =>
    sharedJson(connection, at(method.projectId, `${one(method.id)}/answer`, language), {
        method: 'POST',
        withOrigin: true,
        body: { ...answer, revision: method.revision },
    }) as Promise<ProjectMethod>

export const previewMethod = (connection: SharedConnection, projectId: string, method: string) =>
    sharedJson(connection, at(projectId, '/preview'), {
        method: 'POST',
        withOrigin: true,
        body: { method },
    }) as Promise<{ readonly without: string; readonly with: string }>

/** Where it was read, as people name it. */
export const networkName = ({ network, place }: MethodPortrait, say: Say): string =>
    place ??
    say(
        network === 'pasted'
            ? studioKey('method_network_pasted_label')
            : network === 'project'
              ? studioKey('method_network_project_label')
              : studioKey('source_site_label')
    )

/** Where a method comes from, in a few words. */
export const methodOrigin = (method: ProjectMethod, say: Say, locale: MobileLocale): string =>
    method.origin === 'postdot'
        ? say('method_origin_postdot_label')
        : method.origin === 'accounts'
          ? say('method_origin_accounts_label', {
                accounts: formatList(
                    locale,
                    method.portraits.map(portrait => portrait.name)
                ),
            })
          : method.origin === 'project'
            ? say('method_origin_project_label')
            : say('method_origin_person_label')

const problems: Readonly<Record<string, StudioMessageKey>> = {
    methods_full: studioKey('method_full_message'),
    no_post: studioKey('method_no_post_message'),
    no_model: studioKey('method_try_failed_message'),
    model_silent: studioKey('method_try_failed_message'),
}
export const methodProblem = (code: string | null): StudioMessageKey =>
    problems[code ?? ''] ?? studioKey('dot_save_failed_label')
