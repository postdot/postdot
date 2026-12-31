// cspell:ignore insta
/** How people name a network, and what it needs from them before the link that connects it. */

export const networkAliases: Readonly<Record<string, string>> = {
    x: 'x',
    twitter: 'x',
    'x.com': 'x',
    'twitter.com': 'x',
    linkedin: 'linkedin',
    li: 'linkedin',
    bluesky: 'bluesky',
    bsky: 'bluesky',
    'bsky.app': 'bluesky',
    mastodon: 'mastodon',
    instagram: 'instagram',
    insta: 'instagram',
    ig: 'instagram',
    facebook: 'facebook',
    fb: 'facebook',
    youtube: 'youtube',
    yt: 'youtube',
    threads: 'threads',
    tiktok: 'tiktok',
    discord: 'discord',
    telegram: 'telegram',
    reddit: 'reddit',
    medium: 'medium',
    slack: 'slack',
    matrix: 'matrix',
    discourse: 'discourse',
    pinterest: 'pinterest',
    micropub: 'micropub',
    misskey: 'misskey',
    pixelfed: 'pixelfed',
    devto: 'devto',
    'dev.to': 'devto',
    dailydev: 'dailydev',
    'daily.dev': 'dailydev',
    ghost: 'ghost',
    hashnode: 'hashnode',
    wordpress: 'wordpress',
    wp: 'wordpress',
    lemmy: 'lemmy',
    nostr: 'nostr',
}

/** Some of them, for whoever chooses one. */
export const networkExamples =
    'x, linkedin, bluesky, mastodon, instagram, facebook, youtube, threads, tiktok, discord, telegram, reddit, devto, ghost, wordpress, medium, slack, pinterest'

/** What to ask for before the link, by network. Never a secret. */
export const connectionQuestions: Readonly<Record<string, string>> = {
    bluesky: 'their Bluesky handle (for example name.bsky.social)',
    mastodon: 'their Mastodon server address (for example https://mastodon.social)',
}
export const connectionInputs = {
    handle: 'Bluesky only: the public account handle (e.g. name.bsky.social). Never a password.',
    instanceUrl:
        'Mastodon only: the server address (e.g. https://mastodon.social). Never a password.',
} as const
