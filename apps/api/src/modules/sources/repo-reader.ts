import {
    readSourceAddress,
    sourceIssuesPath,
    sourceReleasesPath,
    type ProjectSourceLimits,
} from '@postdot/core'
import { sourcePlace, type UpsertSourceDocumentInput } from '@postdot/db'

import {
    decodeHttpText,
    decompressHttpBody,
    normalizePublicSourceUrl,
    SourceHttpError,
    type SourceHttpClient,
} from './source-http'
import { readTarGzArchive } from './tar-stream'

/**
 * Reader for public GitHub and GitLab repositories.
 *
 * Downloads the repository archive (never runs `git`), streams it through the
 * safe tar.gz reader (docs first, then code), and also fetches recent releases
 * and open issue titles as Markdown documents.
 */

export interface ParsedRepository {
    readonly host: 'github' | 'gitlab'
    readonly owner: string
    readonly name: string
    readonly webUrl: string
    readonly archiveUrl: string
    readonly releasesUrl: string
    readonly issuesUrl: string
}

export function parseRepositoryUrl(rawUrl: string): ParsedRepository {
    const url = normalizePublicSourceUrl(rawUrl)
    const found = readSourceAddress(url.href)
    if (found?.kind !== 'repository')
        throw new SourceHttpError(
            'invalid_url',
            'Only public repositories are supported, such as https://github.com/owner/repo or https://gitlab.com/group/project.'
        )
    const parts = found.name.split('/')
    if (found.service === 'github') {
        const owner = parts[0]!
        const name = parts[1]!
        return {
            host: 'github',
            owner,
            name,
            webUrl: `https://github.com/${owner}/${name}`,
            archiveUrl: `https://api.github.com/repos/${owner}/${name}/tarball`,
            releasesUrl: `https://api.github.com/repos/${owner}/${name}/releases`,
            issuesUrl: `https://api.github.com/repos/${owner}/${name}/issues?state=open`,
        }
    }

    const encoded = encodeURIComponent(found.name)
    return {
        host: 'gitlab',
        owner: parts.slice(0, -1).join('/'),
        name: parts.at(-1)!,
        webUrl: found.address,
        archiveUrl: `https://gitlab.com/api/v4/projects/${encoded}/repository/archive.tar.gz`,
        releasesUrl: `https://gitlab.com/api/v4/projects/${encoded}/releases`,
        issuesUrl: `https://gitlab.com/api/v4/projects/${encoded}/issues?state=opened`,
    }
}

/**
 * The repository an archive really came from. GitHub sends the old address of one that was renamed
 * or given away to the new one, and names it in the last address.
 */
function placeOf(repo: ParsedRepository, finalUrl: string): string {
    const url = new URL(finalUrl)
    const [owner, name] = url.pathname.split('/').filter(Boolean)
    return url.hostname === 'codeload.github.com' && owner !== undefined && name !== undefined
        ? sourcePlace('repository', `https://github.com/${owner}/${name}`)
        : sourcePlace('repository', repo.webUrl)
}

export interface RepoReadOutcome {
    readonly readFrom: string
    readonly unchanged: boolean
    readonly etag: string | null
    readonly lastModified: string | null
    readonly documents?: UpsertSourceDocumentInput[]
    readonly partial?: boolean
    readonly partialReason?: string | null
}

export async function readRepositorySource(
    http: SourceHttpClient,
    address: string,
    options: {
        readonly etag?: string | null
        readonly lastModified?: string | null
        readonly limits: ProjectSourceLimits
        readonly newId: () => string
        readonly signal?: AbortSignal
        /** Override parsed endpoints for local test servers without bypassing egress policy. */
        readonly parsedOverride?: ParsedRepository
    }
): Promise<RepoReadOutcome> {
    const repo = options.parsedOverride ?? parseRepositoryUrl(address)

    const archiveResp = await http.request(repo.archiveUrl, {
        accept: 'application/gzip, application/octet-stream, */*',
        etag: options.etag,
        lastModified: options.lastModified,
        mode: 'archive',
        signal: options.signal,
    })

    if (archiveResp.status === 304) {
        return {
            unchanged: true,
            readFrom: placeOf(repo, archiveResp.url),
            etag: archiveResp.headers.etag ?? options.etag ?? null,
            lastModified: archiveResp.headers['last-modified'] ?? options.lastModified ?? null,
        }
    }
    if (archiveResp.status === 404) {
        throw new SourceHttpError(
            'not_found',
            'The repository was not found or is private (only public repositories are supported).'
        )
    }
    if (archiveResp.status === 401 || archiveResp.status === 403 || archiveResp.status === 429) {
        throw new SourceHttpError(
            'refused',
            `The repository host refused the request (${archiveResp.status}).`
        )
    }
    if (archiveResp.status >= 400) {
        throw new SourceHttpError(
            'unavailable',
            `The repository host answered ${archiveResp.status}.`
        )
    }
    const extracted = await readTarGzArchive(
        archiveResp.body,
        {
            ...options.limits,
            maxDocumentsPerSource: Math.max(1, options.limits.maxDocumentsPerSource - 2),
        },
        { truncatedInput: archiveResp.bodyTruncated }
    )
    if (extracted.files.length === 0 && archiveResp.bodyTruncated) {
        throw new SourceHttpError(
            'too_large',
            'The repository archive exceeds the maximum download size.'
        )
    }
    const documents: UpsertSourceDocumentInput[] = extracted.files.map(file => ({
        id: options.newId(),
        path: file.path,
        address: `${repo.webUrl}/blob/HEAD/${file.path}`,
        title: file.path,
        body: file.text,
    }))

    // Best-effort releases & open issues titles (never fails the archive read if rate-limited).
    const releasesDoc = await fetchReleasesMarkdown(http, repo, options.limits, options.signal)
    if (releasesDoc !== null && documents.length < options.limits.maxDocumentsPerSource) {
        documents.push({
            id: options.newId(),
            path: sourceReleasesPath,
            address: `${repo.webUrl}/releases`,
            title: `${repo.owner}/${repo.name} releases`,
            body: releasesDoc,
        })
    }

    const issuesDoc = await fetchOpenIssuesMarkdown(http, repo, options.limits, options.signal)
    if (issuesDoc !== null && documents.length < options.limits.maxDocumentsPerSource) {
        documents.push({
            id: options.newId(),
            path: sourceIssuesPath,
            address: `${repo.webUrl}/issues`,
            title: `${repo.owner}/${repo.name} open issues`,
            body: issuesDoc,
        })
    }

    return {
        unchanged: false,
        readFrom: placeOf(repo, archiveResp.url),
        etag: archiveResp.headers.etag ?? null,
        lastModified: archiveResp.headers['last-modified'] ?? null,
        documents,
        partial: extracted.partial,
        partialReason: extracted.partialReason,
    }
}

async function fetchJsonArray(
    http: SourceHttpClient,
    url: string,
    limits: ProjectSourceLimits,
    signal?: AbortSignal
): Promise<readonly Record<string, unknown>[] | null> {
    try {
        const resp = await http.request(url, {
            accept: 'application/json',
            signal,
        })
        if (resp.status !== 200 || resp.bodyTruncated) return null
        const text = decodeHttpText(
            decompressHttpBody(
                resp.body,
                resp.headers['content-encoding'],
                limits.maxPageResponseBytes
            ),
            resp.headers['content-type']
        )
        const parsed: unknown = JSON.parse(text)
        return Array.isArray(parsed)
            ? parsed.filter(
                  (item): item is Record<string, unknown> =>
                      typeof item === 'object' && item !== null
              )
            : null
    } catch {
        return null
    }
}

async function fetchReleasesMarkdown(
    http: SourceHttpClient,
    repo: ParsedRepository,
    limits: ProjectSourceLimits,
    signal?: AbortSignal
): Promise<string | null> {
    const sep = repo.releasesUrl.includes('?') ? '&' : '?'
    const items = await fetchJsonArray(
        http,
        `${repo.releasesUrl}${sep}per_page=${limits.maxRepoReleases}`,
        limits,
        signal
    )
    if (items === null || items.length === 0) return null
    const lines: string[] = [`# Releases of ${repo.owner}/${repo.name}\n`]
    for (const item of items.slice(0, limits.maxRepoReleases)) {
        const tag = String(item.tag_name ?? '')
        const name = String(item.name ?? tag)
        const date = String(item.published_at ?? item.released_at ?? '').slice(0, 10)
        const body = String(item.body ?? item.description ?? '')
            .trim()
            .slice(0, 1_000)
        lines.push(`## ${name}${tag && name !== tag ? ` (${tag})` : ''}${date ? ` — ${date}` : ''}`)
        if (body !== '') lines.push(body)
        lines.push('')
    }
    return lines.join('\n').slice(0, limits.maxCharsPerDocument)
}

async function fetchOpenIssuesMarkdown(
    http: SourceHttpClient,
    repo: ParsedRepository,
    limits: ProjectSourceLimits,
    signal?: AbortSignal
): Promise<string | null> {
    const sep = repo.issuesUrl.includes('?') ? '&' : '?'
    const items = await fetchJsonArray(
        http,
        `${repo.issuesUrl}${sep}per_page=${limits.maxRepoIssues}`,
        limits,
        signal
    )
    if (items === null || items.length === 0) return null
    const lines: string[] = [`# Open issues of ${repo.owner}/${repo.name}\n`]
    let count = 0
    for (const item of items) {
        // GitHub's /issues endpoint includes pull requests; skip them.
        if ('pull_request' in item && item.pull_request !== undefined) continue
        const number = item.number ?? item.iid ?? ''
        const title = String(item.title ?? '').trim()
        if (title === '') continue
        lines.push(`- #${number}: ${title}`)
        count += 1
        if (count >= limits.maxRepoIssues) break
    }
    return count === 0 ? null : lines.join('\n').slice(0, limits.maxCharsPerDocument)
}
