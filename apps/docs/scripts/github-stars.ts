/**
 * Reads the repository's star count from the public GitHub API while the site
 * builds, so readers' browsers never contact GitHub for it. A missing network,
 * a rate limit or an unexpected answer returns null: the build continues and the
 * star button renders without a count. `GITHUB_TOKEN`, when present (CI), only
 * raises the rate limit; it is sent to api.github.com and never reaches the output.
 */
export async function fetchGitHubStars(repository: string): Promise<number | null> {
    if (process.env.POSTDOT_GITHUB_STARS === 'off') return null
    const token = process.env.GITHUB_TOKEN
    try {
        const response = await fetch(`https://api.github.com/repos/${repository}`, {
            headers: {
                accept: 'application/vnd.github+json',
                'user-agent': 'postdot-docs-build',
                ...(token ? { authorization: `Bearer ${token}` } : {}),
            },
            signal: AbortSignal.timeout(5000),
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const { stargazers_count: stars } = (await response.json()) as {
            stargazers_count?: unknown
        }
        if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 0) {
            throw new Error('no star count in the response')
        }
        return stars
    } catch (error) {
        console.warn(`GitHub star count unavailable (${String(error)}); the button shows none.`)
        return null
    }
}
