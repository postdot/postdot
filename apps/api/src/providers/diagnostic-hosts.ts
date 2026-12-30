import { HASHNODE_API_URL } from '@postdot/hashnode'

import type { PlatformHostTarget } from '../modules/diagnostics/checks'

const hashnodeHost = new URL(HASHNODE_API_URL).hostname

interface PlatformDefinition {
    readonly label: string
    readonly hosts: readonly PlatformHostTarget[]
}

export const fixedPlatformHosts: Readonly<Record<string, PlatformDefinition>> = {
    bluesky: {
        label: 'Bluesky',
        hosts: [
            { host: 'bsky.social', port: 443 },
            { host: 'public.api.bsky.app', port: 443 },
        ],
    },
    dailydev: {
        label: 'daily.dev',
        hosts: [{ host: 'api.daily.dev', port: 443 }],
    },
    devto: {
        label: 'DEV.to',
        hosts: [{ host: 'dev.to', port: 443 }],
    },
    discord: {
        label: 'Discord',
        hosts: [{ host: 'discord.com', port: 443 }],
    },
    facebook: {
        label: 'Facebook',
        hosts: [{ host: 'graph.facebook.com', port: 443 }],
    },
    instagram: {
        label: 'Instagram',
        hosts: [
            { host: 'graph.instagram.com', port: 443 },
            { host: 'graph.facebook.com', port: 443 },
        ],
    },
    hashnode: {
        label: 'Hashnode',
        hosts: [{ host: hashnodeHost, port: 443 }],
    },
    linkedin: {
        label: 'LinkedIn',
        hosts: [{ host: 'api.linkedin.com', port: 443 }],
    },
    reddit: {
        label: 'Reddit',
        hosts: [{ host: 'oauth.reddit.com', port: 443 }],
    },
    medium: {
        label: 'Medium',
        hosts: [{ host: 'api.medium.com', port: 443 }],
    },
    telegram: {
        label: 'Telegram',
        hosts: [{ host: 'api.telegram.org', port: 443 }],
    },
    slack: {
        label: 'Slack',
        hosts: [{ host: 'slack.com', port: 443 }],
    },
    threads: {
        label: 'Threads',
        hosts: [{ host: 'graph.threads.net', port: 443 }],
    },
    x: {
        label: 'X',
        hosts: [{ host: 'api.x.com', port: 443 }],
    },
    pinterest: {
        label: 'Pinterest',
        hosts: [{ host: 'api.pinterest.com', port: 443 }],
    },
}

/**
 * The platform's own name, for a surface that has no provider definition at hand.
 * The review page renders a destination outside Studio, so it asks here instead of
 * carrying a second table of platform labels.
 */
export function platformLabel(providerId: string): string | null {
    return fixedPlatformHosts[providerId]?.label ?? instancePlatformHosts.get(providerId) ?? null
}

export const instancePlatformHosts = new Map<string, string>([
    ['mastodon', 'Mastodon'],
    ['ghost', 'Ghost'],
    ['wordpress', 'WordPress'],
    ['misskey', 'Misskey'],
    ['pixelfed', 'Pixelfed'],
    ['matrix', 'Matrix'],
    ['discourse', 'Discourse'],
    ['lemmy', 'Lemmy'],
    ['micropub', 'Micropub'],
    ['nostr', 'Nostr'],
])
