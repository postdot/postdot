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
