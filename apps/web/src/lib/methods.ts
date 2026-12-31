import type { LibraryMethodKey, MethodPortrait, ProjectMethod } from '@postdot/core'
import { queryOptions } from '@tanstack/react-query'

import { ApiError, client, unwrap } from '@/lib/api-transport'
import { formatList } from '@/lib/format'
import { useLive } from '@/lib/post-versions'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

/** The methods of a project: ways of going about posts, ours or made for it (ADR-122). */

const root = (projectId: string) => client.api.projects({ projectId }).methods

export interface MethodWords {
    readonly name: string
    readonly lines: readonly string[]
}

export const methodsQuery = (projectId: string, language: string) =>
    queryOptions({
        queryKey: [...projectQueryKeys.methods(projectId), language],
        queryFn: async () => unwrap(await root(projectId).get({ query: { language } })),
    })

export const methodChanges = (projectId: string, language: string) => ({
    add: async (key: LibraryMethodKey) =>
        unwrap(await root(projectId).post({ key }, { query: { language } })),
    remove: async (id: string) => unwrap(await root(projectId)({ methodId: id }).delete()),
    correct: async (method: ProjectMethod, words: MethodWords) =>
        unwrap(
            await root(projectId)({ methodId: method.id }).patch(
                { name: words.name, lines: [...words.lines], revision: method.revision },
                { query: { language } }
            )
        ),
    preview: async (method: string) => unwrap(await root(projectId).preview.post({ method })),
})

/** A method a conversation shows, read again when the conversation moves. */
export function useMethod(projectId: string, id: string, language: string, moved: unknown) {
    const route = root(projectId)({ methodId: id })
    const live = useLive<ProjectMethod>(
        ['project-method', projectId, id, language],
        async () => unwrap(await route.get({ query: { language } })),
        moved
    )
    return {
        ...live,
        answer: (keep: boolean, words?: MethodWords) =>
            live.change(async () =>
                unwrap(
                    await route.answer.post(
                        {
                            keep,
                            revision: live.value!.revision,
                            ...(words === undefined
                                ? {}
                                : { text: { name: words.name, lines: [...words.lines] } }),
                        },
                        { query: { language } }
                    )
                )
            ),
        remove: () =>
            live.change(async () => {
                unwrap(await route.delete())
                return unwrap(await route.get({ query: { language } }))
            }),
    }
}

const networks: Readonly<Record<MethodPortrait['network'], () => string>> = {
    bluesky: () => 'Bluesky',
    mastodon: () => 'Mastodon',
    github: () => 'GitHub',
    site: m.source_site_label,
    pasted: m.method_network_pasted_label,
    project: m.method_network_project_label,
}
export const networkName = (portrait: MethodPortrait) => networks[portrait.network]()

/** Where a method comes from, in a few words. */
export function methodOrigin(method: ProjectMethod, locale: string): string {
    switch (method.origin) {
        case 'postdot':
            return m.method_origin_postdot()
        case 'accounts':
            return m.method_origin_accounts({
                accounts: formatList(
                    method.portraits.map(portrait => portrait.name),
                    locale
                ),
            })
        case 'project':
            return m.method_origin_project()
        case 'person':
            return m.method_origin_person()
    }
}

/** What went wrong, for a person. */
export function methodProblem(error: unknown): string {
    const code = typeof error === 'string' ? error : error instanceof ApiError ? error.code : ''
    if (code === 'methods_full') return m.method_full_message()
    if (code === 'no_post') return m.method_no_post_message()
    if (code === 'no_model' || code === 'model_silent') return m.method_try_failed_message()
    return m.dot_save_failed_label()
}
