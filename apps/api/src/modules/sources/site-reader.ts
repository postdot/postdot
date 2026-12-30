import type { ProjectSourceLimits } from '@postdot/core'
import type { UpsertSourceDocumentInput } from '@postdot/db'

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

export interface ExistingDocumentValidator {
    readonly id: string
    readonly path: string
    readonly address: string
    readonly etag: string | null
    readonly lastModified: string | null
    readonly title: string
    readonly body: string
}

export interface PageReadOutcome {
    readonly unchanged: boolean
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
            etag: response.headers.etag ?? options.etag ?? null,
            lastModified: response.headers['last-modified'] ?? options.lastModified ?? null,
        }
    }
    if (response.status === 404 || response.status === 410) {
        throw new SourceHttpError('not_found', `The page does not exist (${response.status}).`)
    }
    if (response.status >= 400) {
        throw new SourceHttpError('refused', `The site answered ${response.status}.`)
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
              title: finalUrl.pathname.split('/').filter(Boolean).at(-1) ?? finalUrl.hostname,
              markdown: text.slice(0, options.limits.maxCharsPerDocument),
              truncated: text.length > options.limits.maxCharsPerDocument,
          }
    return {
        unchanged: false,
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
): Promise<{ readonly documents: UpsertSourceDocumentInput[] }> {
    const rootUrl = normalizePublicSourceUrl(address)
    const origin = rootUrl.origin

    // 1. Fetch robots.txt (best-effort; missing robots.txt means allow all).
    let robots: RobotsRules = { allow: [], disallow: [], sitemaps: [] }
    try {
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
    } catch (error) {
        if (error instanceof SourceHttpError && error.code === 'blocked') throw error
    }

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

    // Always ensure the entry URL itself is included if allowed by robots.txt
    if (isAllowedByRobots(rootUrl.pathname, robots)) {
        enqueue(rootUrl.href, 0)
    }

    const documents: UpsertSourceDocumentInput[] = []
    const seenFinalPaths = new Set<string>()
    let totalChars = 0
    let firstFatalError: SourceHttpError | null = null

    for (let idx = 0; idx < queue.length; idx += 1) {
        if (options.signal?.aborted) break
        if (documents.length >= options.limits.maxDocumentsPerSource) break
        if (totalChars >= options.limits.maxCharsPerSource) break

        const item = queue[idx]!
        const existing = options.existingByAddress.get(item.url)
        let response
        try {
            response = await http.request(item.url, {
                etag: existing?.etag,
                lastModified: existing?.lastModified,
                signal: options.signal,
            })
        } catch (error) {
            if (error instanceof SourceHttpError && error.code === 'blocked') throw error
            if (idx === 0 && error instanceof SourceHttpError) firstFatalError = error
            continue
        }

        if (response.status === 304 && existing !== undefined) {
            if (!seenFinalPaths.has(existing.path)) {
                seenFinalPaths.add(existing.path)
                documents.push({
                    id: existing.id,
                    path: existing.path,
                    address: existing.address,
                    title: existing.title,
                    body: existing.body,
                    etag: response.headers.etag ?? existing.etag,
                    lastModified: response.headers['last-modified'] ?? existing.lastModified,
                })
                totalChars += existing.body.length
            }
            continue
        }

        // Disappeared page: omit from new document list so store deletes it.
        if (response.status === 404 || response.status === 410) continue
        if (response.status >= 400) {
            if (idx === 0) {
                firstFatalError = new SourceHttpError(
                    'refused',
                    `The site answered ${response.status}.`
                )
            }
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
        if (remainingChars < 100) break

        const parsed = isHtml
            ? htmlToMarkdown(text, finalUrl.href, remainingChars)
            : {
                  title: finalUrl.pathname.split('/').filter(Boolean).at(-1) ?? finalUrl.hostname,
                  markdown: text.slice(0, remainingChars),
                  truncated: text.length > remainingChars,
              }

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

    if (documents.length === 0 && firstFatalError !== null) {
        throw firstFatalError
    }
    return { documents }
}
