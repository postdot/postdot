/**
 * The project's public profiles, one entry each. Leave a URL empty to hide its
 * link everywhere on the site: no placeholder or disabled link is rendered.
 */
export const projectLinks = {
    github: 'https://github.com/postdot/postdot',
    x: 'https://x.com/postdotapp',
    youtube: 'https://www.youtube.com/@postdotapp',
    linkedin: '',
} as const

export type SocialNetwork = 'x' | 'youtube' | 'linkedin'

const socialLabels: Record<SocialNetwork, string> = {
    x: 'X',
    youtube: 'YouTube',
    linkedin: 'LinkedIn',
}

/** Social profiles with a configured URL, in display order. */
export const socialProfiles = (['x', 'youtube', 'linkedin'] as const)
    .filter(network => projectLinks[network] !== '')
    .map(network => ({
        network,
        label: socialLabels[network],
        url: projectLinks[network],
    }))

/** `owner/name` of the GitHub repository, read from its URL. */
export const githubRepository = new URL(projectLinks.github).pathname.replace(/^\/|\/$/g, '')

/** `@handle` for `twitter:site`, or null when no X profile is configured. */
export const xHandle = projectLinks.x
    ? `@${new URL(projectLinks.x).pathname.replace(/^\/|\/$/g, '')}`
    : null

/** Official profiles for structured data (`sameAs`). */
export const officialProfiles = [projectLinks.github, ...socialProfiles.map(profile => profile.url)]
