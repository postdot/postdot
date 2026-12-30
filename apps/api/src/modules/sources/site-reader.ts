import type { ProjectSourceLimits } from '@postdot/core'
import { sourcePlace, type UpsertSourceDocumentInput } from '@postdot/db'

import { htmlToMarkdown } from '../assistant/html-markdown'
import {
    decodeHttpText,
    decompressHttpBody,
    normalizePublicSourceUrl,
    SourceHttpError,
    type SourceHttpClient,
} from './source-http'

/**
 * Readers for `page` and `site` project sources.
 *
 * - Respects `robots.txt` (`User-agent: Postdot` / `*`) for sites.
 * - Discovers site pages via `llms.txt`, then `sitemap.xml` (and any `Sitemap:`
 *   from `robots.txt`), else same-origin links within depth and document caps.
 * - Reuses `htmlToMarkdown` so no browser runs and no page code executes.
 * - Sends conditional requests (`If-None-Match` / `If-Modified-Since`) per page
 *   on refresh and drops pages that return 404/410.
 */

export interface RobotsRules {
    readonly allow: readonly string[]
    readonly disallow: readonly string[]
    readonly sitemaps: readonly string[]
}

export function parseRobotsTxt(text: string): RobotsRules {
    const sitemaps: string[] = []
    const groups: { agents: string[]; allow: string[]; disallow: string[] }[] = []
    let current: { agents: string[]; allow: string[]; disallow: string[] } | null = null
    let seenRule = false

    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.replace(/#.*$/, '').trim()
        if (line === '') continue
        const colon = line.indexOf(':')
        if (colon === -1) continue
        const key = line.slice(0, colon).trim().toLowerCase()
        const value = line.slice(colon + 1).trim()
        if (key === 'sitemap' && value !== '') {
            sitemaps.push(value)
        } else if (key === 'user-agent') {
            if (current === null || seenRule) {
                current = { agents: [], allow: [], disallow: [] }
                groups.push(current)
                seenRule = false
            }
            current.agents.push(value.toLowerCase())
        } else if (key === 'disallow' && current !== null) {
            seenRule = true
            if (value !== '') current.disallow.push(value)
        } else if (key === 'allow' && current !== null) {
            seenRule = true
            if (value !== '') current.allow.push(value)
        }
    }

    const specific = groups.filter(g => g.agents.some(a => a.includes('postdot')))
    const wildcard = groups.filter(g => g.agents.includes('*'))
    const chosen = specific.length > 0 ? specific : wildcard
    return {
        allow: chosen.flatMap(g => g.allow),
        disallow: chosen.flatMap(g => g.disallow),
        sitemaps,
    }
}

export function isAllowedByRobots(pathname: string, rules: RobotsRules): boolean {
    let bestAllow = -1
    let bestDisallow = -1
    for (const pattern of rules.allow) {
        if (pathname.startsWith(pattern) && pattern.length > bestAllow) bestAllow = pattern.length
    }
    for (const pattern of rules.disallow) {
        if (pathname.startsWith(pattern) && pattern.length > bestDisallow)
            bestDisallow = pattern.length
    }
    if (bestDisallow === -1) return true
    return bestAllow >= bestDisallow
}

export function extractUrlsFromSitemap(xml: string): {
    readonly urls: string[]
    readonly childSitemaps: string[]
} {
    const urls: string[] = []
    const childSitemaps: string[] = []
    const isIndex = /<sitemapindex\b/i.test(xml)
    const pattern = /<loc>\s*([^<\s]+)\s*<\/loc>/gi
    for (const match of xml.matchAll(pattern)) {
        const loc = match[1]?.trim()
        if (loc === undefined || loc === '') continue
        const decoded = loc.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
        if (isIndex) childSitemaps.push(decoded)
        else urls.push(decoded)
    }
    return { urls, childSitemaps }
}

export function extractLinksFromLlmsTxt(text: string, base: URL): string[] {
    const links: string[] = []
    // Match Markdown links [label](url) and bare https:// URLs
    const mdLinks = /\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\)/g
    for (const match of text.matchAll(mdLinks)) {
        const href = match[1]
        if (href !== undefined) links.push(href)
    }
    const bare = /(?:^|[\s(])(https?:\/\/[^\s)>]+)/g
    for (const match of text.matchAll(bare)) {
        const href = match[1]
        if (href !== undefined) links.push(href)
    }
    return normalizeSameOriginUrls(links, base)
}

export function extractSameOriginHtmlLinks(html: string, base: URL): string[] {
    const hrefs: string[] = []
    const pattern = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
    for (const match of html.matchAll(pattern)) {
        const href = match[1] ?? match[2] ?? match[3]
        if (href !== undefined && !href.startsWith('#') && !href.startsWith('mailto:')) {
            hrefs.push(href)
        }
    }
    return normalizeSameOriginUrls(hrefs, base)
}

function normalizeSameOriginUrls(rawUrls: readonly string[], base: URL): string[] {
    const seen = new Set<string>()
    const out: string[] = []
    for (const raw of rawUrls) {
        try {
            const parsed = normalizePublicSourceUrl(raw, base)
            if (parsed.origin !== base.origin) continue
            const href = parsed.href
            if (!seen.has(href)) {
                seen.add(href)
                out.push(href)
            }
        } catch {
            // Ignore malformed or non-HTTPS links
        }
    }
    return out
}

function pathForUrl(url: URL): string {
    const clean = url.pathname.replace(/^\/+/, '').replace(/\/+$/, '')
    const base = clean === '' ? 'index' : clean
    const query =
        url.search === '' ? '' : `_${Buffer.from(url.search).toString('base64url').slice(0, 12)}`
    return `${base}${query}.md`
}

const htmlTypes = new Set(['text/html', 'application/xhtml+xml'])
const textTypes = new Set(['text/plain', 'text/markdown', 'text/x-markdown'])

function mediaTypeOf(contentType: string | undefined): string {
    return (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
}

/** The title of a page written in Markdown or plain text: its first heading, or its file. */
function textTitle(text: string, url: URL): string {
    const heading = /^#\s+(.+)$/mu.exec(text.slice(0, 4_000))?.[1]
    const plain = heading
        ?.replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
        .replace(/[*_`#]/gu, '')
        .trim()
    if (plain !== undefined && plain !== '') return plain.slice(0, 200)
    return url.pathname.split('/').filter(Boolean).at(-1) ?? url.hostname
}

/** What an answer that holds nothing means: the server is ill, or it says no. */
const statusError = (status: number) =>
    new SourceHttpError(
        status >= 500 ? 'unavailable' : status === 404 || status === 410 ? 'not_found' : 'refused',
        `The site answered ${status}.`
    )

export interface ExistingDocumentValidator {
    readonly id: string
    readonly path: string
    readonly address: string
    readonly etag: string | null
    readonly lastModified: string | null
    readonly title: string
    readonly body: string
}

/** What a site calls itself, in its own page. */
function siteNameOf(html: string): string | null {
    for (const [tag] of html.slice(0, 200_000).matchAll(/<meta\b[^>]*>/gi)) {
        if (!/\b(?:property|name)\s*=\s*["']?(?:og:site_name|application-name)\b/i.test(tag))
            continue
        const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
        const name = htmlToMarkdown(
            `<title>${content?.[1] ?? content?.[2] ?? ''}</title>`,
            'https://site.invalid/',
            100
        ).title
        if (name.trim() !== '') return name.trim()
    }
    return null
}

const nameMax = 80
/** A title without what surrounds it: "Install | Rainfall" is "Install" for a page. */
export function readableName(
    title: string,
    whole: boolean,
    siteName: string | null
): string | null {
    const clean = (text: string) => text.replace(/\s+/gu, ' ').trim().slice(0, nameMax).trim()
    if (whole && siteName !== null) return clean(siteName) || null
    const parts = title
        .split(/\s+[|\u00b7\u2022\u2013\u2014-]\s+|\s*::\s*/u)
        .map(clean)
        .filter(Boolean)
    return parts[0] ?? null
}

export interface PageReadOutcome {
    readonly unchanged: boolean
    /** Where the page was really read. */
    readonly readFrom: string
    readonly suggestedName?: string | null
    readonly etag: string | null
    readonly lastModified: string | null
    readonly document?: UpsertSourceDocumentInput
}

export async function readPageSource(
    http: SourceHttpClient,
    address: string,
    options: {
        readonly etag?: string | null
        readonly lastModified?: string | null
        readonly limits: ProjectSourceLimits
        readonly newId: () => string
        readonly signal?: AbortSignal
    }
): Promise<PageReadOutcome> {
    const response = await http.request(address, {
        etag: options.etag,
        lastModified: options.lastModified,
        signal: options.signal,
    })
    if (response.status === 304) {
        return {
            unchanged: true,
            readFrom: sourcePlace('page', response.url),
            etag: response.headers.etag ?? options.etag ?? null,
            lastModified: response.headers['last-modified'] ?? options.lastModified ?? null,
        }
    }
    if (response.status === 404 || response.status === 410) {
        throw new SourceHttpError('not_found', `The page does not exist (${response.status}).`)
    }
    if (response.status >= 400) {
        throw statusError(response.status)
    }
    const mediaType = mediaTypeOf(response.headers['content-type'])
    const isHtml = htmlTypes.has(mediaType)
    if (!isHtml && !textTypes.has(mediaType)) {
        throw new SourceHttpError(
            'unsupported',
            `This address is not a readable page (${mediaType || 'unknown type'}).`
        )
    }
    const encoding = response.headers['content-encoding']
    if (response.bodyTruncated && encoding !== undefined && encoding !== 'identity') {
        throw new SourceHttpError('too_large', 'The page is too large to read.')
    }
    const text = decodeHttpText(
        decompressHttpBody(response.body, encoding, options.limits.maxPageResponseBytes * 2),
        response.headers['content-type']
    )
    const finalUrl = new URL(response.url)
    const parsed = isHtml
        ? htmlToMarkdown(text, finalUrl.href, options.limits.maxCharsPerDocument)
        : {
              title: textTitle(text, finalUrl),
              markdown: text.slice(0, options.limits.maxCharsPerDocument),
              truncated: text.length > options.limits.maxCharsPerDocument,
          }
    return {
        unchanged: false,
        readFrom: sourcePlace('page', response.url),
        suggestedName: isHtml ? readableName(parsed.title, false, null) : null,
        etag: response.headers.etag ?? null,
        lastModified: response.headers['last-modified'] ?? null,
        document: {
            id: options.newId(),
            path: pathForUrl(finalUrl),
            address: finalUrl.href,
            title: parsed.title || finalUrl.hostname,
            body: parsed.markdown,
            etag: response.headers.etag ?? null,
            lastModified: response.headers['last-modified'] ?? null,
        },
    }
}

export async function readSiteSource(
    http: SourceHttpClient,
    address: string,
    options: {
        readonly existingByAddress: ReadonlyMap<string, ExistingDocumentValidator>
        readonly limits: ProjectSourceLimits
        readonly newId: () => string
        readonly signal?: AbortSignal
    }
): Promise<{
    readonly documents: UpsertSourceDocumentInput[]
    /** Some pages are left out. */
    readonly partial: boolean
    readonly readFrom: string
    readonly suggestedName: string | null
}> {
    let rootUrl = normalizePublicSourceUrl(address)
    let origin = rootUrl.origin

    // 1. Fetch robots.txt (best-effort; missing robots.txt means allow all).
    let robots: RobotsRules = { allow: [], disallow: [], sitemaps: [] }
    const readRobots = async () => {
        robots = { allow: [], disallow: [], sitemaps: [] }
        const robotsResp = await http.request(`${origin}/robots.txt`, {
            accept: 'text/plain',
            signal: options.signal,
        })
        if (robotsResp.status === 200) {
            const robotsText = decodeHttpText(
                decompressHttpBody(
                    robotsResp.body,
                    robotsResp.headers['content-encoding'],
                    options.limits.maxPageResponseBytes
                ),
                robotsResp.headers['content-type']
            )
            robots = parseRobotsTxt(robotsText)
        }
    }
    const unlessBlocked = (error: unknown) => {
        if (error instanceof SourceHttpError && error.code === 'blocked') throw error
    }
    await readRobots().catch(unlessBlocked)
    if (!isAllowedByRobots(rootUrl.pathname, robots))
        throw new SourceHttpError('refused', 'The site asks not to be read.')

    // The entry page first: it says whether anybody answers, and whether the site moved.
    const knownEntry = options.existingByAddress.get(rootUrl.href)
    const entry = await http.request(rootUrl.href, {
        etag: knownEntry?.etag,
        lastModified: knownEntry?.lastModified,
        signal: options.signal,
    })
    // A site that is ill, or says no, keeps the copy it has. Without a home page, others may be there.
    if (entry.status >= 400 && entry.status !== 404 && entry.status !== 410)
        throw statusError(entry.status)
    const landed = new URL(entry.url)
    if (landed.origin !== origin) {
        rootUrl = landed
        origin = landed.origin
        await readRobots().catch(unlessBlocked)
        if (!isAllowedByRobots(rootUrl.pathname, robots))
            throw new SourceHttpError('refused', 'The site asks not to be read.')
    }
    const readFrom = sourcePlace('site', rootUrl.href)
    let suggestedName: string | null = null

    // 2. Discover candidate URLs: llms.txt -> sitemap.xml -> BFS link crawl.
    const queue: { readonly url: string; readonly depth: number }[] = []
    const queued = new Set<string>()
    const enqueue = (rawUrl: string, depth: number) => {
        try {
            const parsed = normalizePublicSourceUrl(rawUrl, rootUrl)
            if (parsed.origin !== origin) return
            if (!isAllowedByRobots(parsed.pathname, robots)) return
            if (queued.has(parsed.href)) return
            queued.add(parsed.href)
            queue.push({ url: parsed.href, depth })
        } catch {
            // Skip invalid URLs
        }
    }

    enqueue(rootUrl.href, 0)

    // Try /llms.txt
    let discoveredFromIndex = false
    try {
        const llmsResp = await http.request(`${origin}/llms.txt`, {
            accept: 'text/plain, text/markdown',
            signal: options.signal,
        })
        if (
            llmsResp.status === 200 &&
            textTypes.has(mediaTypeOf(llmsResp.headers['content-type']))
        ) {
            const llmsText = decodeHttpText(
                decompressHttpBody(
                    llmsResp.body,
                    llmsResp.headers['content-encoding'],
                    options.limits.maxPageResponseBytes
                ),
                llmsResp.headers['content-type']
            )
            const links = extractLinksFromLlmsTxt(llmsText, rootUrl)
            for (const link of links) enqueue(link, 1)
            if (links.length > 0) discoveredFromIndex = true
        }
    } catch (error) {
        if (error instanceof SourceHttpError && error.code === 'blocked') throw error
    }

    // Try sitemap.xml (plus any Sitemap: declared in robots.txt)
    if (!discoveredFromIndex) {
        const sitemapCandidates = [...new Set([...robots.sitemaps, `${origin}/sitemap.xml`])].slice(
            0,
            5
        )
        const visitedSitemaps = new Set<string>()
        const pendingSitemaps = [...sitemapCandidates]
        while (pendingSitemaps.length > 0 && visitedSitemaps.size < 8) {
            const smUrl = pendingSitemaps.shift()!
            if (visitedSitemaps.has(smUrl)) continue
            visitedSitemaps.add(smUrl)
            try {
                const smResp = await http.request(smUrl, {
                    accept: 'application/xml, text/xml, text/plain',
                    signal: options.signal,
                })
                if (smResp.status !== 200) continue
                const xml = decodeHttpText(
                    decompressHttpBody(
                        smResp.body,
                        smResp.headers['content-encoding'],
                        options.limits.maxPageResponseBytes * 2
                    ),
                    smResp.headers['content-type']
                )
                const extracted = extractUrlsFromSitemap(xml)
                for (const child of extracted.childSitemaps) {
                    if (!visitedSitemaps.has(child)) pendingSitemaps.push(child)
                }
                for (const pageUrl of extracted.urls) {
                    enqueue(pageUrl, 1)
                    if (queue.length >= options.limits.maxDocumentsPerSource * 2) break
                }
                if (extracted.urls.length > 0) discoveredFromIndex = true
            } catch (error) {
                if (error instanceof SourceHttpError && error.code === 'blocked') throw error
            }
        }
    }

    const documents: UpsertSourceDocumentInput[] = []
    const seenFinalPaths = new Set<string>()
    let totalChars = 0
    let firstFatalError: SourceHttpError | null = null
    let partial = false
    /** What was read before stays when a page cannot be looked at this time. */
    const keep = (
        known: ExistingDocumentValidator | undefined,
        headers: Readonly<Record<string, string>> = {}
    ) => {
        if (known === undefined || seenFinalPaths.has(known.path)) return
        seenFinalPaths.add(known.path)
        documents.push({
            id: known.id,
            path: known.path,
            address: known.address,
            title: known.title,
            body: known.body,
            etag: headers.etag ?? known.etag,
            lastModified: headers['last-modified'] ?? known.lastModified,
        })
        totalChars += known.body.length
    }

    for (let idx = 0; idx < queue.length; idx += 1) {
        if (
            documents.length >= options.limits.maxDocumentsPerSource ||
            totalChars >= options.limits.maxCharsPerSource
        ) {
            partial = true
            break
        }

        const item = queue[idx]!
        const existing = options.existingByAddress.get(item.url)
        if (options.signal?.aborted) {
            partial = true
            keep(existing)
            continue
        }
        let response = idx === 0 ? entry : null
        if (response === null)
            try {
                response = await http.request(item.url, {
                    etag: existing?.etag,
                    lastModified: existing?.lastModified,
                    signal: options.signal,
                })
            } catch (error) {
                if (error instanceof SourceHttpError && error.code === 'blocked') throw error
                if (existing === undefined) partial = true
                else keep(existing)
                continue
            }

        if (response.status === 304 && existing !== undefined) {
            keep(existing, response.headers)
            // Its links are not sent again: the home page leads to everything that was known.
            if (!discoveredFromIndex)
                for (const link of idx === 0
                    ? options.existingByAddress.keys()
                    : extractLinksFromLlmsTxt(existing.body, new URL(existing.address)))
                    enqueue(link, item.depth + 1)
            continue
        }

        // Disappeared page: omit from new document list so store deletes it.
        if (response.status === 404 || response.status === 410) {
            if (idx === 0) firstFatalError = statusError(response.status)
            continue
        }
        if (response.status >= 400) {
            if (idx === 0) firstFatalError = statusError(response.status)
            if (response.status >= 500 || response.status === 429) keep(existing)
            continue
        }

        const finalUrl = new URL(response.url)
        if (finalUrl.origin !== origin) continue
        if (!isAllowedByRobots(finalUrl.pathname, robots)) continue

        const mediaType = mediaTypeOf(response.headers['content-type'])
        const isHtml = htmlTypes.has(mediaType)
        if (!isHtml && !textTypes.has(mediaType)) continue

        const encoding = response.headers['content-encoding']
        if (response.bodyTruncated && encoding !== undefined && encoding !== 'identity') continue

        let text: string
        try {
            text = decodeHttpText(
                decompressHttpBody(
                    response.body,
                    encoding,
                    options.limits.maxPageResponseBytes * 2
                ),
                response.headers['content-type']
            )
        } catch {
            continue
        }

        // If we didn't have llms.txt or sitemap.xml, discover same-origin links via BFS.
        if (!discoveredFromIndex && isHtml && item.depth < options.limits.maxCrawlDepth) {
            for (const link of extractSameOriginHtmlLinks(text, finalUrl)) {
                if (queue.length >= options.limits.maxDocumentsPerSource * 2) break
                enqueue(link, item.depth + 1)
            }
        }

        const remainingChars = Math.min(
            options.limits.maxCharsPerDocument,
            options.limits.maxCharsPerSource - totalChars
        )
        if (remainingChars < 100) {
            partial = true
            break
        }

        const parsed = isHtml
            ? htmlToMarkdown(text, finalUrl.href, remainingChars)
            : {
                  title: textTitle(text, finalUrl),
                  markdown: text.slice(0, remainingChars),
                  truncated: text.length > remainingChars,
              }

        if (idx === 0 && isHtml) suggestedName = readableName(parsed.title, true, siteNameOf(text))

        const docPath = pathForUrl(finalUrl)
        if (seenFinalPaths.has(docPath)) continue
        seenFinalPaths.add(docPath)

        const prevByFinal = options.existingByAddress.get(finalUrl.href)
        documents.push({
            id: prevByFinal?.id ?? options.newId(),
            path: docPath,
            address: finalUrl.href,
            title: parsed.title || finalUrl.hostname,
            body: parsed.markdown,
            etag: response.headers.etag ?? null,
            lastModified: response.headers['last-modified'] ?? null,
        })
        totalChars += parsed.markdown.length
    }

    if (documents.length === 0)
        throw firstFatalError ?? new SourceHttpError('empty', 'There is nothing to read there.')
    return { documents, partial, readFrom, suggestedName }
}
