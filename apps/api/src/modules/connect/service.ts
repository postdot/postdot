import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

import {
    channelConnectionLinkTtlMs,
    createConnectionLinkSecret,
    type ChannelConnectionLink,
    type ChannelConnectionLinkStore,
} from '@postdot/db'
import { digestAuthorizationState } from '@postdot/oauth'

import { pageChoiceParameter, pageChoiceProviderId } from '../../providers/connection-links'

const markerHeader = 'x-postdot-connection-link'
const cookiePrefix = 'postdot_connect_'
/** A browser holds a few links at once at most; more is somebody filling its cookies. */
const cookieLimit = 8

/**
 * What a connection link may do, and nothing else.
 *
 * It stands in for the person who asked for it on exactly three doors of its own channel: the
 * start of the provider's authorization and the choice of a Page, both reached only from this
 * process, and the provider's callback, reached from the browser that pressed the button.
 */
export function createConnectionLinkService(options: {
    readonly store: ChannelConnectionLinkStore
    readonly publicOrigin: string
    readonly onConnected?: (link: ChannelConnectionLink) => void
}) {
    const { store, onConnected } = options
    const origin = new URL(options.publicOrigin).origin
    // Only this process can sign, so no caller outside it can send the header.
    const key = randomBytes(32)
    const sign = (id: string) => createHmac('sha256', key).update(id).digest('hex')
    const callbacks = new WeakMap<Request, ChannelConnectionLink>()

    function signedLinkId(request: Request): string | null {
        const [id, signature] = request.headers.get(markerHeader)?.split('.') ?? []
        if (!id || !signature) return null
        const expected = Buffer.from(sign(id))
        const given = Buffer.from(signature)
        return given.length === expected.length && timingSafeEqual(given, expected) ? id : null
    }

    function browserSecrets(request: Request): ReadonlyMap<string, string> {
        const found = new Map<string, string>()
        for (const part of request.headers.get('cookie')?.split(';') ?? []) {
            const [name, value] = part.trim().split('=')
            if (name?.startsWith(cookiePrefix) && value && found.size < cookieLimit)
                found.set(name.slice(cookiePrefix.length), value)
        }
        return found
    }

    const publisherPath = (link: ChannelConnectionLink) =>
        `/api/projects/${encodeURIComponent(link.projectId)}/channels/${encodeURIComponent(link.channelId)}/publisher/${link.providerId}`

    return {
        store,
        origin,
        address: (token: string) => `${origin}/connect/${token}`,

        /** The link acting on this request, when it is one of its own doors. */
        async pass(request: Request): Promise<ChannelConnectionLink | null> {
            const url = new URL(request.url)
            const signed = signedLinkId(request)
            if (signed !== null) {
                const link = await store.findOpen(signed)
                if (link === null) return null
                const doors = [`POST ${publisherPath(link)}/connect`]
                if (link.providerId === pageChoiceProviderId)
                    doors.push(
                        `GET ${publisherPath(link)}/pages`,
                        `POST ${publisherPath(link)}/select`
                    )
                return doors.includes(`${request.method} ${url.pathname}`) ? link : null
            }
            const provider = /^\/api\/oauth\/([a-z0-9-]+)\/callback$/.exec(url.pathname)?.[1]
            const states = url.searchParams.getAll('state')
            if (request.method !== 'GET' || provider === undefined || states.length !== 1)
                return null
            const secrets = browserSecrets(request)
            if (secrets.size === 0 || !states[0]) return null
            const digest = await digestAuthorizationState(states[0]).catch(() => null)
            if (digest === null) return null
            for (const [id, secret] of secrets) {
                const link = await store.findForCallback(id, secret, digest)
                if (link?.providerId === provider) {
                    callbacks.set(request, link)
                    return link
                }
            }
            return null
        },

        /** Where the owner's live rights on the channel are checked for a link. */
        accessPath: (link: ChannelConnectionLink) => `${publisherPath(link)}/connect`,

        /**
         * The callback answers with a way back into the web app. Somebody without a session has
         * nothing to do there: the outcome is kept and they return to the page they came from.
         */
        async settleCallback(request: Request, response: unknown): Promise<Response | undefined> {
            const link = callbacks.get(request)
            const location = response instanceof Response ? response.headers.get('location') : null
            if (link === undefined || location === null) return undefined
            callbacks.delete(request)
            const target = new URL(location, origin)
            const choice = target.searchParams.get(pageChoiceParameter)
            const next = new URL(`/connect/result/${link.id}`, origin)
            if (choice !== null) next.searchParams.set('selection', choice)
            else {
                const outcome = target.searchParams.get('publisher') ?? 'failed'
                await store.settle(link.id, outcome)
                if (outcome === 'connected') onConnected?.(link)
            }
            return new Response(null, {
                status: 303,
                headers: {
                    location: next.toString(),
                    'cache-control': 'no-store',
                    'referrer-policy': 'no-referrer',
                },
            })
        },

        /** Ties the connection to the browser that pressed the button. */
        async bindBrowser(link: ChannelConnectionLink): Promise<string> {
            const secret = createConnectionLinkSecret()
            await store.bindBrowser(link.id, secret)
            const secure = origin.startsWith('https:') ? '; Secure' : ''
            // Lax, because the provider's answer is a navigation from its own site.
            return `${cookiePrefix}${link.id}=${secret}; Path=/; Max-Age=${channelConnectionLinkTtlMs / 1000}; HttpOnly; SameSite=Lax${secure}`
        },

        async forBrowser(request: Request, id: string): Promise<ChannelConnectionLink | null> {
            const secret = browserSecrets(request).get(id)
            return secret === undefined ? null : await store.findForBrowser(id, secret)
        },

        notifyConnected(link: ChannelConnectionLink) {
            onConnected?.(link)
        },

        /** A request of this process to one of the link's doors. */
        request(link: ChannelConnectionLink, path: string, body?: unknown): Request {
            return new Request(`${origin}${publisherPath(link)}${path}`, {
                method: body === undefined ? 'GET' : 'POST',
                headers: {
                    [markerHeader]: `${link.id}.${sign(link.id)}`,
                    ...(body === undefined ? {} : { 'content-type': 'application/json', origin }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        },
    }
}

export type ConnectionLinkService = ReturnType<typeof createConnectionLinkService>
