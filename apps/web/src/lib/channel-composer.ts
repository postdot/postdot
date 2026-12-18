import { client, unwrap } from '@/lib/api-transport'

/** One custom emoji a channel's server accepts in post text as `:shortcode:`. */
export interface ComposerEmojiItem {
    readonly shortcode: string
    readonly imageUrl: string
    readonly staticImageUrl: string
    readonly category: string | null
}

export interface ChannelComposerEmoji {
    readonly provider: 'mastodon' | 'misskey' | 'pixelfed'
    /** The server host name, which labels the set in the picker. */
    readonly instance: string
    readonly emojis: readonly ComposerEmojiItem[]
}

export interface ComposerMentionSuggestion {
    readonly id: string
    /** The handle in the provider's mention format, without the leading `@`. */
    readonly handle: string
    readonly displayName: string
    readonly avatarUrl: string | null
}

export interface ChannelComposerMentions {
    readonly provider: 'mastodon' | 'pixelfed' | 'bluesky'
    readonly suggestions: readonly ComposerMentionSuggestion[]
}

export const channelComposerApi = {
    async listEmoji(projectId: string, channelId: string): Promise<ChannelComposerEmoji> {
        return unwrap(
            await client.api.projects({ projectId }).channels({ channelId }).composer.emoji.get()
        )
    },
    async listMentions(
        projectId: string,
        channelId: string,
        query: string,
        limit?: number
    ): Promise<ChannelComposerMentions> {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .composer.mentions.get({
                    query: { q: query, ...(limit === undefined ? {} : { limit }) },
                })
        )
    },
}
