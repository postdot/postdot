import type { PostdotClient } from '@postdot/client'

import { MobileApiError, unwrap } from './api'
import { refusalWord } from './refusals'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** What carries a picture and a website of its own. */
export type IdentityTarget =
    | { readonly kind: 'project'; readonly projectId: string }
    | { readonly kind: 'workspace'; readonly workspaceId: string }
    | {
          readonly kind: 'channel'
          readonly projectId: string
          readonly channelId: string
          readonly revision: number
      }

export interface Identity {
    readonly websiteUrl?: string | null
    readonly imageUrl?: string | null
}

export type ImageChange =
    | { readonly kind: 'upload'; readonly base64: string }
    | { readonly kind: 'url'; readonly url: string }
    | { readonly kind: 'favicon' | 'remove' }

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

interface Changed {
    readonly project?: Identity
    readonly channel?: Identity
    readonly workspace?: Identity
}

interface Revision {
    readonly query: { readonly expectedRevision: number }
}

/** The routes the shared client type leaves out, as the server declares them. */
interface IdentityRoutes {
    readonly website: {
        put(body: {
            readonly websiteUrl: string | null
            readonly expectedRevision?: number
        }): Promise<Answer<Changed>>
    }
    readonly image: {
        post(body: { readonly base64: string }, options?: Revision): Promise<Answer<Changed>>
        delete(body?: undefined, options?: Revision): Promise<Answer<Changed>>
        readonly url: {
            post(body: {
                readonly url: string
                readonly expectedRevision?: number
            }): Promise<Answer<Changed>>
        }
        readonly favicon: {
            post(body?: undefined, options?: Revision): Promise<Answer<Changed>>
        }
    }
}

function routes(client: PostdotClient, target: IdentityTarget): IdentityRoutes {
    if (target.kind === 'workspace')
        return client.api.workspaces({
            workspaceId: target.workspaceId,
        }) as unknown as IdentityRoutes
    const project = client.api.projects({ projectId: target.projectId })
    return (target.kind === 'project'
        ? project
        : project.channels({ channelId: target.channelId })) as unknown as IdentityRoutes
}

const changed = (answer: Answer<Changed>): Identity => {
    const { project, channel, workspace } = unwrap(answer)
    return channel ?? project ?? workspace ?? {}
}

export async function setWebsite(
    client: PostdotClient,
    target: IdentityTarget,
    websiteUrl: string | null
): Promise<Identity> {
    return changed(
        await routes(client, target).website.put({
            websiteUrl,
            ...(target.kind === 'channel' ? { expectedRevision: target.revision } : {}),
        })
    )
}

export async function changeImage(
    client: PostdotClient,
    target: IdentityTarget,
    change: ImageChange
): Promise<Identity> {
    const { image } = routes(client, target)
    const revision = target.kind === 'channel' ? { expectedRevision: target.revision } : null
    const options = revision === null ? undefined : { query: revision }
    switch (change.kind) {
        case 'upload':
            return changed(await image.post({ base64: change.base64 }, options))
        case 'url':
            return changed(await image.url.post({ url: change.url, ...revision }))
        case 'favicon':
            return changed(await image.favicon.post(undefined, options))
        case 'remove':
            return changed(await image.delete(undefined, options))
    }
}

/** Why a picture or a website was refused, as Studio says it. */
export function identityRefusal(error: unknown, change?: ImageChange['kind']): StudioMessageKey {
    if (!(error instanceof MobileApiError) || !error.code.startsWith('identity_'))
        return refusalWord(error)
    const { code } = error
    const unreadable = code === 'identity_image_format' || code === 'identity_image_empty'
    if (
        change === 'favicon' &&
        (unreadable ||
            code === 'identity_favicon_not_found' ||
            code === 'identity_image_size' ||
            code.startsWith('identity_remote_'))
    )
        return studioKey('identity_error_icon')
    if (code === 'identity_image_size') return studioKey('identity_error_size')
    if (unreadable) return studioKey('identity_error_format')
    if (code === 'identity_network_policy_denied') return studioKey('identity_error_network')
    if (code === 'identity_website_invalid' || code === 'identity_image_url_invalid')
        return studioKey('identity_error_url')
    return studioKey('identity_error_remote')
}

export const isWebAddress = (typed: string): boolean => /^https?:\/\/\S+$/iu.test(typed.trim())

/** "example.com" is what people type for a website: the address is completed for them. */
export function typedWebsite(typed: string): string | null {
    const text = typed.trim()
    if (text === '') return null
    return /^[a-z][a-z\d+.-]*:\/\//iu.test(text) ? text : `https://${text}`
}
