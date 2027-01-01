import * as m from '@/paraglide/messages.js'

interface FieldWords {
    readonly label: () => string
    readonly help?: () => string
}

/**
 * What each network asks for, in the words of its own dialog. The server says which fields there
 * are (`connection` of a preset); this says how to call them, where an account is connected in a
 * conversation.
 */
const fields: Readonly<Record<string, Readonly<Record<string, FieldWords>>>> = {
    bluesky: { handle: { label: m.provider_handle } },
    mastodon: { instanceUrl: { label: m.provider_instance } },
    dailydev: {
        apiKey: { label: m.provider_dailydev_api_key, help: m.provider_dailydev_api_key_help },
    },
    devto: { apiKey: { label: m.provider_devto_api_key, help: m.provider_devto_api_key_help } },
    telegram: {
        botToken: { label: m.provider_bot_token, help: m.provider_telegram_token_help },
        chatReference: { label: m.provider_telegram_channel_id },
    },
    discord: {
        botToken: { label: m.provider_bot_token, help: m.provider_discord_token_help },
        channelId: { label: m.provider_discord_channel_id, help: m.provider_discord_channel_help },
    },
    ghost: {
        siteUrl: { label: m.provider_ghost_site_url, help: m.provider_ghost_site_url_help },
        adminApiKey: {
            label: m.provider_ghost_admin_api_key,
            help: m.provider_ghost_admin_api_key_help,
        },
    },
    slack: {
        botToken: { label: m.provider_slack_bot_token, help: m.provider_slack_bot_token_help },
        channelId: { label: m.provider_slack_channel_id, help: m.provider_slack_channel_help },
    },
    matrix: {
        homeserverUrl: {
            label: m.provider_matrix_homeserver_url,
            help: m.provider_matrix_homeserver_url_help,
        },
        roomId: { label: m.provider_matrix_room_id, help: m.provider_matrix_room_help },
        accessToken: {
            label: m.provider_matrix_access_token,
            help: m.provider_matrix_access_token_help,
        },
    },
    misskey: {
        siteUrl: { label: m.provider_misskey_site_url, help: m.provider_misskey_site_url_help },
        accessToken: {
            label: m.provider_misskey_access_token,
            help: m.provider_misskey_access_token_help,
        },
    },
    pixelfed: {
        instanceUrl: {
            label: m.provider_pixelfed_instance_url,
            help: m.provider_pixelfed_instance_url_help,
        },
        accessToken: {
            label: m.provider_pixelfed_access_token,
            help: m.provider_pixelfed_access_token_help,
        },
    },
    reddit: {
        accessToken: {
            label: m.provider_reddit_access_token,
            help: m.provider_reddit_access_token_help,
        },
        subreddit: {
            label: m.provider_reddit_subreddit_label,
            help: m.provider_reddit_subreddit_help,
        },
    },
    medium: {
        accessToken: {
            label: m.provider_medium_access_token,
            help: m.provider_medium_access_token_help,
        },
        publicationId: {
            label: m.provider_medium_publication_id_label,
            help: m.provider_medium_publication_id_help,
        },
    },
    hashnode: {
        publicationHost: {
            label: m.provider_hashnode_publication_host,
            help: m.provider_hashnode_publication_host_help,
        },
        accessToken: {
            label: m.provider_hashnode_access_token,
            help: m.provider_hashnode_access_token_help,
        },
    },
    wordpress: {
        siteUrl: { label: m.provider_wordpress_site_url, help: m.provider_wordpress_site_url_help },
        username: {
            label: m.provider_wordpress_username,
            help: m.provider_wordpress_username_help,
        },
        applicationPassword: {
            label: m.provider_wordpress_application_password,
            help: m.provider_wordpress_application_password_help,
        },
    },
    discourse: {
        siteUrl: { label: m.provider_discourse_site_url, help: m.provider_discourse_site_url_help },
        apiUsername: {
            label: m.provider_discourse_api_username,
            help: m.provider_discourse_api_username_help,
        },
        apiKey: { label: m.provider_discourse_api_key, help: m.provider_discourse_api_key_help },
        categoryId: {
            label: m.provider_discourse_category_id,
            help: m.provider_discourse_category_id_help,
        },
    },
    lemmy: {
        instanceUrl: {
            label: m.provider_lemmy_installation_url,
            help: m.provider_lemmy_installation_url_help,
        },
        accessToken: {
            label: m.provider_lemmy_access_token,
            help: m.provider_lemmy_access_token_help,
        },
        communityName: {
            label: m.provider_lemmy_community_name,
            help: m.provider_lemmy_community_name_help,
        },
    },
    nostr: {
        privateKey: {
            label: m.provider_nostr_private_key,
            help: m.provider_nostr_private_key_help,
        },
        relays: { label: m.provider_nostr_relays_label, help: m.provider_nostr_relays_help },
    },
    pinterest: {
        accessToken: {
            label: m.provider_pinterest_access_token,
            help: m.provider_pinterest_access_token_help,
        },
        boardId: {
            label: m.provider_pinterest_board_id,
            help: m.provider_pinterest_board_id_help,
        },
    },
    micropub: {
        endpointUrl: {
            label: m.provider_micropub_endpoint_url,
            help: m.provider_micropub_endpoint_url_help,
        },
        accessToken: {
            label: m.provider_micropub_access_token,
            help: m.provider_micropub_access_token_help,
        },
    },
    threads: {
        accessToken: {
            label: m.provider_threads_access_token,
            help: m.provider_threads_access_token_help,
        },
    },
    tiktok: {
        accessToken: {
            label: m.provider_tiktok_access_token,
            help: m.provider_tiktok_access_token_help,
        },
    },
}

export interface ConnectionField {
    readonly name: string
    readonly required: boolean
    readonly secret: boolean
    readonly kind: 'text' | 'number' | 'list'
}

/** A field without words is asked for only when the connection needs it. */
export const connectionFields = (network: string, asked: readonly ConnectionField[]) =>
    asked.flatMap(field => {
        const words = fields[network]?.[field.name]
        return words === undefined && !field.required
            ? []
            : [{ ...field, label: words?.label() ?? field.name, help: words?.help?.() }]
    })

/** What was typed, as the server takes it; null while something required is missing. */
export function connectionValues(
    asked: readonly ConnectionField[],
    typed: Readonly<Record<string, string>>
): Record<string, string | number | readonly string[]> | null {
    const values: Record<string, string | number | readonly string[]> = {}
    for (const { name, kind, required } of asked) {
        const text = (typed[name] ?? '').trim()
        if (text === '') {
            if (required) return null
        } else if (kind === 'list') values[name] = text.split(/[\s,]+/u).filter(Boolean)
        else if (kind === 'text') values[name] = text
        else if (Number.isInteger(Number(text))) values[name] = Number(text)
        else return null
    }
    return values
}
