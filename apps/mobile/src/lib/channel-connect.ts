import type { Channel, PostdotClient } from '@postdot/client'
import type { CustomHttpAuthentication } from '@postdot/core'

import { parseApiError, unwrap } from './api'
import { rulesRefusal, type Rules } from './channel-rules'
import { studioKey, type StudioMessageKey } from './studio-messages'

export interface ConnectionField {
    readonly name: string
    readonly required: boolean
    readonly secret: boolean
    readonly kind: 'text' | 'number' | 'list'
}

/** How the server says an account is connected: through the network's page, or with a key. */
export interface ConnectionForm {
    readonly method: 'link' | 'token'
    readonly ready: boolean
    readonly fields: readonly ConnectionField[]
}

export interface Network {
    readonly id: string
    readonly connection: ConnectionForm | null
}

export interface ConnectionLink {
    readonly id: string
    readonly state: 'waiting' | 'connected' | 'expired'
    readonly lastOutcome: string | null
}

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

/** The routes the shared client type leaves out, as the server declares them. */
interface ConnectRoutes {
    readonly 'channel-profile-presets': {
        get(): Promise<
            Answer<{
                readonly presets: readonly {
                    readonly id: string
                    readonly connection?: ConnectionForm
                }[]
            }>
        >
    }
    projects(args: { readonly projectId: string }): {
        readonly channels: ((args: { readonly channelId: string }) => {
            readonly 'connection-links': {
                post(
                    body: Values
                ): Promise<Answer<{ readonly link: ConnectionLink; readonly url: string }>>
            } & ((args: { readonly linkId: string }) => {
                get(): Promise<Answer<{ readonly link: ConnectionLink }>>
            })
            readonly publisher: Readonly<
                Record<
                    string,
                    {
                        readonly connect: {
                            post(body: Values | HttpConnection): Promise<Answer<unknown>>
                        }
                    }
                >
            >
        }) & {
            post(body: {
                readonly name: string
                readonly profile: string | Rules
                readonly executionMode?: 'manual'
            }): Promise<Answer<{ readonly channel: Channel }>>
        }
    }
}

export type Values = Readonly<Record<string, string | number | readonly string[]>>

/** An endpoint of somebody's own that takes the posts of a channel. */
export interface HttpConnection {
    readonly endpointUrl: string
    readonly authentication: CustomHttpAuthentication
    readonly externalAccountName: string | null
    readonly secret: string
}

/** What the server says of a channel and the shared client type leaves out. */
type AddedChannel = Channel & {
    readonly execution?: { readonly kind: string; readonly contractId?: string }
}

const routes = (client: PostdotClient) => client.api as unknown as ConnectRoutes

/** Every network this server knows, and how each one is connected. */
export async function listNetworks(client: PostdotClient): Promise<readonly Network[]> {
    const { presets } = unwrap(await routes(client)['channel-profile-presets'].get())
    return presets.map(({ id, connection }) => ({ id, connection: connection ?? null }))
}

export async function addChannel(
    client: PostdotClient,
    projectId: string,
    channel: {
        readonly name: string
        /** A network of the server, or rules of its own. */
        readonly profile: string | Rules
        readonly byHand: boolean
    }
): Promise<AddedChannel> {
    const answer = await routes(client)
        .projects({ projectId })
        .channels.post({
            name: channel.name,
            profile: channel.profile,
            ...(channel.byHand ? { executionMode: 'manual' as const } : {}),
        })
    if (answer.error !== null)
        throw (
            rulesRefusal(answer.status, answer.error) ?? parseApiError(answer.status, answer.error)
        )
    return {
        ...unwrap(answer).channel,
        // Said of a listed channel, and not of one that was just made.
        ...(typeof channel.profile === 'string'
            ? {}
            : { execution: channel.profile.execution as NonNullable<AddedChannel['execution']> }),
        ...(channel.byHand ? { executionMode: 'manual' as const } : {}),
    }
}

/** What an account of this channel is on. Rules of its own may still be those of a network. */
export type AccountKind =
    | { readonly kind: 'http' }
    | { readonly kind: 'network'; readonly network: string }

/** Null for a channel published by hand: it has no account. */
export function accountKind({
    executionMode,
    execution,
    profileId,
}: Pick<AddedChannel, 'executionMode' | 'execution' | 'profileId'>): AccountKind | null {
    if (executionMode === 'manual' || execution?.kind === 'manual') return null
    return execution?.kind === 'declarative_http'
        ? { kind: 'http' }
        : { kind: 'network', network: execution?.contractId ?? profileId }
}

export async function connectHttp(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    connection: HttpConnection
): Promise<void> {
    const { publisher } = routes(client).projects({ projectId }).channels({ channelId })
    const answer = await publisher['custom-http']!.connect.post(connection)
    if (answer.error !== null) throw parseApiError(answer.status, answer.error)
}

export type HttpAuthenticationKind = CustomHttpAuthentication['kind']

export interface TypedHttpConnection {
    readonly endpointUrl: string
    readonly kind: HttpAuthenticationKind
    readonly headerName: string
    readonly externalAccountName: string
    readonly secret: string
}

const shortestSecret = 32

/** What is missing from a connection to an endpoint, by field, or the connection itself. */
export function httpConnection(
    typed: TypedHttpConnection
):
    | { readonly connection: HttpConnection }
    | { readonly missing: Partial<Record<'endpointUrl' | 'headerName' | 'secret', true>> } {
    const endpointUrl = typed.endpointUrl.trim()
    const headerName = typed.headerName.trim()
    const missing = {
        ...(endpointUrl === '' ? { endpointUrl: true as const } : {}),
        ...(typed.kind === 'header' && headerName === '' ? { headerName: true as const } : {}),
        // Kept as it is: a space may belong to it.
        ...(typed.secret.length < shortestSecret ? { secret: true as const } : {}),
    }
    if (Object.keys(missing).length > 0) return { missing }
    return {
        connection: {
            endpointUrl,
            authentication:
                typed.kind === 'header' ? { kind: 'header', headerName } : { kind: typed.kind },
            externalAccountName: typed.externalAccountName.trim() || null,
            secret: typed.secret,
        },
    }
}

export async function connectWithToken(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    network: string,
    values: Values
): Promise<void> {
    const publisher = routes(client).projects({ projectId }).channels({ channelId }).publisher
    const answer = await publisher[network]!.connect.post(values)
    if (answer.error !== null) throw parseApiError(answer.status, answer.error)
}

export async function askConnectionLink(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    values: Values
): Promise<{ readonly link: ConnectionLink; readonly url: string }> {
    return unwrap(
        await routes(client)
            .projects({ projectId })
            .channels({ channelId })
            ['connection-links'].post(values)
    )
}

export async function readConnectionLink(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    linkId: string
): Promise<ConnectionLink> {
    return unwrap(
        await routes(client)
            .projects({ projectId })
            .channels({ channelId })
            ['connection-links']({ linkId })
            .get()
    ).link
}

/** What somebody typed, as the server takes it; null while something required is missing. */
export function connectionValues(
    fields: readonly ConnectionField[],
    typed: Readonly<Record<string, string>>
): Values | null {
    const values: Record<string, string | number | readonly string[]> = {}
    for (const { name, kind, required } of fields) {
        const text = (typed[name] ?? '').trim()
        if (text === '') {
            if (required) return null
            continue
        }
        if (kind === 'list') values[name] = text.split(/[\s,]+/u).filter(Boolean)
        else if (kind === 'number') {
            const number = Number(text)
            if (!Number.isInteger(number)) return null
            values[name] = number
        } else values[name] = text
    }
    return values
}

/** The words Studio uses for each field, by network. */
const fieldWords: Readonly<Record<string, Readonly<Record<string, StudioMessageKey>>>> = {
    bluesky: {
        handle: studioKey('provider_handle'),
    },
    mastodon: {
        instanceUrl: studioKey('provider_instance'),
    },
    dailydev: {
        apiKey: studioKey('provider_dailydev_api_key'),
        squadId: studioKey('provider_dailydev_squad_label'),
    },
    devto: {
        apiKey: studioKey('provider_devto_api_key'),
    },
    telegram: {
        botToken: studioKey('provider_bot_token'),
        chatReference: studioKey('provider_telegram_channel_id'),
    },
    discord: {
        botToken: studioKey('provider_bot_token'),
        channelId: studioKey('provider_discord_channel_id'),
    },
    ghost: {
        siteUrl: studioKey('provider_ghost_site_url'),
        adminApiKey: studioKey('provider_ghost_admin_api_key'),
    },
    slack: {
        botToken: studioKey('provider_slack_bot_token'),
        channelId: studioKey('provider_slack_channel_id'),
    },
    matrix: {
        homeserverUrl: studioKey('provider_matrix_homeserver_url'),
        roomId: studioKey('provider_matrix_room_id'),
        accessToken: studioKey('provider_matrix_access_token'),
    },
    misskey: {
        siteUrl: studioKey('provider_misskey_site_url'),
        accessToken: studioKey('provider_misskey_access_token'),
    },
    pixelfed: {
        instanceUrl: studioKey('provider_pixelfed_instance_url'),
        accessToken: studioKey('provider_pixelfed_access_token'),
    },
    reddit: {
        accessToken: studioKey('provider_reddit_access_token'),
        subreddit: studioKey('provider_reddit_subreddit_label'),
    },
    medium: {
        accessToken: studioKey('provider_medium_access_token'),
        publicationId: studioKey('provider_medium_publication_id_label'),
    },
    hashnode: {
        publicationHost: studioKey('provider_hashnode_publication_host'),
        accessToken: studioKey('provider_hashnode_access_token'),
    },
    wordpress: {
        siteUrl: studioKey('provider_wordpress_site_url'),
        username: studioKey('provider_wordpress_username'),
        applicationPassword: studioKey('provider_wordpress_application_password'),
    },
    discourse: {
        siteUrl: studioKey('provider_discourse_site_url'),
        apiUsername: studioKey('provider_discourse_api_username'),
        apiKey: studioKey('provider_discourse_api_key'),
        categoryId: studioKey('provider_discourse_category_id'),
    },
    lemmy: {
        instanceUrl: studioKey('provider_lemmy_installation_url'),
        accessToken: studioKey('provider_lemmy_access_token'),
        communityName: studioKey('provider_lemmy_community_name'),
    },
    nostr: {
        privateKey: studioKey('provider_nostr_private_key'),
        relays: studioKey('provider_nostr_relays_label'),
    },
    pinterest: {
        accessToken: studioKey('provider_pinterest_access_token'),
        boardId: studioKey('provider_pinterest_board_id'),
    },
    micropub: {
        endpointUrl: studioKey('provider_micropub_endpoint_url'),
        accessToken: studioKey('provider_micropub_access_token'),
    },
    threads: {
        accessToken: studioKey('provider_threads_access_token'),
    },
    tiktok: {
        accessToken: studioKey('provider_tiktok_access_token'),
        refreshToken: studioKey('provider_tiktok_refresh_token'),
        clientKey: studioKey('provider_tiktok_client_key'),
        clientSecret: studioKey('provider_tiktok_client_secret'),
    },
}

/** How to get each of them, in the words of Studio. */
const fieldHelp: Readonly<Record<string, Readonly<Record<string, StudioMessageKey>>>> = {
    dailydev: {
        apiKey: studioKey('provider_dailydev_api_key_help'),
    },
    devto: {
        apiKey: studioKey('provider_devto_api_key_help'),
    },
    telegram: {
        botToken: studioKey('provider_telegram_token_help'),
    },
    discord: {
        botToken: studioKey('provider_discord_token_help'),
        channelId: studioKey('provider_discord_channel_help'),
    },
    ghost: {
        siteUrl: studioKey('provider_ghost_site_url_help'),
        adminApiKey: studioKey('provider_ghost_admin_api_key_help'),
    },
    slack: {
        botToken: studioKey('provider_slack_bot_token_help'),
        channelId: studioKey('provider_slack_channel_help'),
    },
    matrix: {
        homeserverUrl: studioKey('provider_matrix_homeserver_url_help'),
        roomId: studioKey('provider_matrix_room_help'),
        accessToken: studioKey('provider_matrix_access_token_help'),
    },
    misskey: {
        siteUrl: studioKey('provider_misskey_site_url_help'),
        accessToken: studioKey('provider_misskey_access_token_help'),
    },
    pixelfed: {
        instanceUrl: studioKey('provider_pixelfed_instance_url_help'),
        accessToken: studioKey('provider_pixelfed_access_token_help'),
    },
    reddit: {
        accessToken: studioKey('provider_reddit_access_token_help'),
        subreddit: studioKey('provider_reddit_subreddit_help'),
    },
    medium: {
        accessToken: studioKey('provider_medium_access_token_help'),
        publicationId: studioKey('provider_medium_publication_id_help'),
    },
    hashnode: {
        publicationHost: studioKey('provider_hashnode_publication_host_help'),
        accessToken: studioKey('provider_hashnode_access_token_help'),
    },
    wordpress: {
        siteUrl: studioKey('provider_wordpress_site_url_help'),
        username: studioKey('provider_wordpress_username_help'),
        applicationPassword: studioKey('provider_wordpress_application_password_help'),
    },
    discourse: {
        siteUrl: studioKey('provider_discourse_site_url_help'),
        apiUsername: studioKey('provider_discourse_api_username_help'),
        apiKey: studioKey('provider_discourse_api_key_help'),
        categoryId: studioKey('provider_discourse_category_id_help'),
    },
    lemmy: {
        instanceUrl: studioKey('provider_lemmy_installation_url_help'),
        accessToken: studioKey('provider_lemmy_access_token_help'),
        communityName: studioKey('provider_lemmy_community_name_help'),
    },
    nostr: {
        privateKey: studioKey('provider_nostr_private_key_help'),
        relays: studioKey('provider_nostr_relays_help'),
    },
    pinterest: {
        accessToken: studioKey('provider_pinterest_access_token_help'),
        boardId: studioKey('provider_pinterest_board_id_help'),
    },
    micropub: {
        endpointUrl: studioKey('provider_micropub_endpoint_url_help'),
        accessToken: studioKey('provider_micropub_access_token_help'),
    },
    threads: {
        accessToken: studioKey('provider_threads_access_token_help'),
    },
    tiktok: {
        accessToken: studioKey('provider_tiktok_access_token_help'),
    },
}
export const helpOf = (network: string, field: string): StudioMessageKey | undefined =>
    fieldHelp[network]?.[field]

/** Null for a field a newer server asks for: its own name is shown then. */
export function fieldWord(network: string, field: string): StudioMessageKey | null {
    return fieldWords[network]?.[field] ?? null
}

/** Asked for nowhere: no screen can explain it to a person holding a phone. */
export function asksFor(network: string, field: ConnectionField): boolean {
    return field.required || fieldWord(network, field.name) !== null
}
