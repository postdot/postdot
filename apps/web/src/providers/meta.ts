import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from './contract'

/**
 * The identity fields list surfaces need for every built-in provider: its name,
 * its profile label, its editor kind and the composer reads its server offers.
 * Queue, calendar and media rows render channel marks and labels without loading
 * the full provider definitions, which carry connection forms, previews and
 * analytics readers for fewer surfaces. The composer flags mirror the reads the
 * API registry serves for the same provider.
 * `registry.test.ts` asserts this table stays in step with the definitions.
 */
export interface ProviderMeta {
    readonly id: string
    readonly name: string
    readonly suggestedName?: string
    readonly profileLabel: ProviderDefinition['profileLabel']
    readonly editor: ProviderDefinition['editor']
    /** The channel's server accepts custom emoji shortcodes in post text. */
    readonly composerEmoji?: boolean
    /** The channel's server suggests accounts for mention autocomplete. */
    readonly composerMentions?: boolean
}

export const providerMetaTable: readonly ProviderMeta[] = [
    {
        id: 'linkedin',
        name: 'LinkedIn',
        suggestedName: 'LinkedIn',
        profileLabel: () => m.channel_linkedin_profile(),
        editor: 'plain',
    },
    {
        id: 'bluesky',
        name: 'Bluesky',
        suggestedName: 'Bluesky',
        profileLabel: () => m.channel_bluesky_profile(),
        editor: 'plain',
        composerMentions: true,
    },
    {
        id: 'mastodon',
        name: 'Mastodon',
        suggestedName: 'Mastodon',
        profileLabel: () => m.channel_mastodon_profile(),
        editor: 'plain',
        composerEmoji: true,
        composerMentions: true,
    },
    {
        id: 'misskey',
        name: 'Misskey',
        suggestedName: 'Misskey',
        profileLabel: () => m.channel_misskey_profile(),
        editor: 'plain',
        composerEmoji: true,
    },
    {
        id: 'pixelfed',
        name: 'Pixelfed',
        suggestedName: 'Pixelfed',
        profileLabel: () => m.channel_pixelfed_profile(),
        editor: 'plain',
        composerEmoji: true,
        composerMentions: true,
    },
    {
        id: 'reddit',
        name: 'Reddit',
        suggestedName: 'Reddit',
        profileLabel: () => m.channel_reddit_profile(),
        editor: 'article',
    },
    {
        id: 'medium',
        name: 'Medium',
        suggestedName: 'Medium',
        profileLabel: () => m.channel_medium_profile(),
        editor: 'article',
    },
    {
        id: 'slack',
        name: 'Slack',
        suggestedName: 'Slack',
        profileLabel: () => m.channel_slack_profile(),
        editor: 'plain',
    },
    {
        id: 'matrix',
        name: 'Matrix',
        suggestedName: 'Matrix',
        profileLabel: () => m.channel_matrix_profile(),
        editor: 'plain',
    },
    {
        id: 'discourse',
        name: 'Discourse',
        suggestedName: 'Discourse',
        profileLabel: () => m.channel_discourse_profile(),
        editor: 'article',
    },
    {
        id: 'pinterest',
        name: 'Pinterest',
        suggestedName: 'Pinterest',
        profileLabel: () => m.channel_pinterest_profile(),
        editor: 'article',
    },
    {
        id: 'micropub',
        name: 'Micropub',
        suggestedName: 'Micropub',
        profileLabel: () => m.channel_micropub_profile(),
        editor: 'article',
    },
    {
        id: 'x',
        name: 'X',
        suggestedName: 'X.com',
        profileLabel: () => m.channel_x_profile(),
        editor: 'plain',
    },
    {
        id: 'discord',
        name: 'Discord',
        suggestedName: 'Discord',
        profileLabel: () => m.channel_discord_profile(),
        editor: 'discord',
    },
    {
        id: 'telegram',
        name: 'Telegram',
        suggestedName: 'Telegram',
        profileLabel: () => m.channel_telegram_profile(),
        editor: 'plain',
    },
    {
        id: 'facebook',
        name: 'Facebook',
        suggestedName: 'Facebook',
        profileLabel: () => m.provider_apps_provider_facebook(),
        editor: 'plain',
    },
    {
        id: 'instagram',
        name: 'Instagram',
        suggestedName: 'Instagram',
        profileLabel: () => m.channel_instagram_profile(),
        editor: 'plain',
    },
    {
        id: 'dailydev',
        name: 'daily.dev',
        suggestedName: 'daily.dev',
        profileLabel: () => m.channel_dailydev_profile(),
        editor: 'article',
    },
    {
        id: 'devto',
        name: 'DEV.to',
        suggestedName: 'DEV.to',
        profileLabel: () => m.channel_devto_profile(),
        editor: 'article',
    },
    {
        id: 'ghost',
        name: 'Ghost',
        suggestedName: 'Ghost',
        profileLabel: () => m.channel_ghost_profile(),
        editor: 'article',
    },
    {
        id: 'hashnode',
        name: 'Hashnode',
        suggestedName: 'Hashnode',
        profileLabel: () => m.channel_hashnode_profile(),
        editor: 'article',
    },
    {
        id: 'wordpress',
        name: 'WordPress',
        suggestedName: 'WordPress',
        profileLabel: () => m.channel_wordpress_profile(),
        editor: 'article',
    },
    {
        id: 'threads',
        name: 'Threads',
        suggestedName: 'Threads',
        profileLabel: () => m.channel_threads_profile(),
        editor: 'plain',
    },
    {
        id: 'youtube',
        name: 'YouTube',
        suggestedName: 'YouTube',
        profileLabel: () => 'YouTube',
        editor: 'plain',
    },
    {
        id: 'tiktok',
        name: 'TikTok',
        suggestedName: 'TikTok',
        profileLabel: () => m.channel_tiktok_profile(),
        editor: 'plain',
    },
    {
        id: 'lemmy',
        name: 'Lemmy',
        suggestedName: 'Lemmy',
        profileLabel: () => m.channel_lemmy_profile(),
        editor: 'article',
    },
    {
        id: 'nostr',
        name: 'Nostr',
        suggestedName: 'Nostr',
        profileLabel: () => m.channel_nostr_profile(),
        editor: 'plain',
    },
]

const metaById = new Map(providerMetaTable.map(meta => [meta.id, meta]))

export function providerMeta(id: string | undefined): ProviderMeta | undefined {
    return id === undefined ? undefined : metaById.get(id)
}

export function providerMetaForExecution(
    execution: { readonly kind?: string; readonly contractId?: string } | undefined
): ProviderMeta | undefined {
    return execution?.kind === 'built_in' ? metaById.get(execution.contractId ?? '') : undefined
}

/** Whether the channel's server accepts custom emoji shortcodes in post text. */
export function providerComposerEmoji(
    execution: { readonly kind?: string; readonly contractId?: string } | undefined
): boolean {
    return providerMetaForExecution(execution)?.composerEmoji === true
}

/** Whether the channel's server suggests accounts for mention autocomplete. */
export function providerComposerMentions(
    execution: { readonly kind?: string; readonly contractId?: string } | undefined
): boolean {
    return providerMetaForExecution(execution)?.composerMentions === true
}
