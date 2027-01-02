import type { ProjectSourceLimits } from '@postdot/core'
import type { UpsertSourceDocumentInput } from '@postdot/db'

import { ServiceError, type Json, type serviceNetwork } from './service'

export const pagePattern =
    '^(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})$'
const pageId = new RegExp(pagePattern)
export function normalize(value: unknown) {
    return typeof value === 'string' && pageId.test(value)
        ? value.replaceAll('-', '').toLowerCase()
        : ''
}
export const pageAddress = (id: string) => 'https://www.notion.so/' + id
const title = (value: unknown) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, 160) : 'Notion'
const items = (value: unknown) => (Array.isArray(value) ? (value as Json[]) : [])
function rich(value: unknown) {
    return items(value)
        .map(part => (typeof part.plain_text === 'string' ? part.plain_text : ''))
        .join('')
}
function restTitle(page: Json) {
    const property = Object.values((page.properties ?? {}) as Record<string, Json>).find(
        p => p.type === 'title'
    )
    return title(rich(property?.title))
}
function parse(text: string) {
    try {
        return JSON.parse(text) as Json
    } catch {
        throw new ServiceError('unavailable')
    }
}
export function notionReader(
    network: ReturnType<typeof serviceNetwork>,
    access: string,
    internal: boolean,
    signal?: AbortSignal
) {
    async function send(url: string, init: RequestInit) {
        const response = await network.request(url, {
            ...init,
            ...(signal ? { signal } : {}),
            headers: {
                authorization: 'Bearer ' + access,
                'content-type': 'application/json',
                ...init.headers,
            },
        })
        if (response.status === 401) throw new ServiceError('invalid_token')
        if ([403, 404].includes(response.status)) throw new ServiceError('not_found')
        if (!response.ok) throw new ServiceError('unavailable')
        const text = await response.text()
        if (text.includes(access)) throw new ServiceError('unavailable')
        return text
    }
    const rest = async (path: string, body?: Json) =>
        parse(
            await send('https://api.notion.com/v1/' + path, {
                headers: { 'Notion-Version': '2025-09-03' },
                ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
            })
        )
    async function tool(name: 'notion-search' | 'notion-fetch', args: Json) {
        const version = '2026-07-28'
        const text = await send('https://mcp.notion.com/mcp', {
            method: 'POST',
            headers: {
                accept: 'application/json, text/event-stream',
                'MCP-Protocol-Version': version,
                'Mcp-Method': 'tools/call',
                'Mcp-Name': name,
            },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: {
                    name,
                    arguments: args,
                    _meta: {
                        'io.modelcontextprotocol/protocolVersion': version,
                        'io.modelcontextprotocol/clientCapabilities': {},
                        'io.modelcontextprotocol/clientInfo': { name: 'Postdot', version: '1.0' },
                    },
                },
            }),
        })
        const payload = text.trimStart().startsWith('{')
            ? parse(text)
            : text
                  .split(/\r?\n\r?\n/u)
                  .map(event =>
                      event
                          .split(/\r?\n/u)
                          .filter(line => line.startsWith('data:'))
                          .map(line => line.slice(5))
                          .join('\n')
                  )
                  .filter(Boolean)
                  .map(parse)
                  .find(event => event.id === 1)
        const result = payload?.result as Json | undefined
        if (!result || payload?.id !== 1) throw new ServiceError('unavailable')
        if (result.isError)
            throw new ServiceError(
                /object_not_found|page_not_found|restricted_resource/u.test(text)
                    ? 'not_found'
                    : 'unavailable'
            )
        if (result.structuredContent) return result.structuredContent as Json
        const block = items(result.content).find(item => item.type === 'text')
        if (typeof block?.text !== 'string') throw new ServiceError('unavailable')
        return parse(block.text)
    }
    async function page(id: string) {
        if (!normalize(id)) throw new ServiceError('not_found')
        const data = internal ? await rest('pages/' + id) : await tool('notion-fetch', { id })
        if (internal) {
            if (
                data.object !== 'page' ||
                normalize(data.id) !== id ||
                data.in_trash ||
                data.archived
            )
                throw new ServiceError('not_found')
            return { title: restTitle(data), body: '', parent: '', partial: false }
        }
        if (
            (data.metadata as Json)?.type !== 'page' ||
            typeof data.text !== 'string' ||
            (data.id && normalize(data.id) !== id)
        )
            throw new ServiceError('not_found')
        // Only copy page content. Ancestor titles and properties may describe other pages.
        const content = data.text.match(/<content>\s*([\s\S]*)<\/content>/u)
        if (
            !content &&
            !data.text.includes('<blank-page/>') &&
            !data.text.includes('<empty-page/>')
        )
            throw new ServiceError('unavailable')
        const parent = data.text
            .split('<content>', 1)[0]
            ?.match(
                /<ancestor-path>\s*<parent-page url="(?:\{\{)?https:\/\/www\.notion\.so\/([a-fA-F0-9-]+)(?:\}\})?"/u
            )
        return {
            title: title(data.title),
            body: content?.[1] ?? '',
            parent: normalize(parent?.[1]),
            partial: data.truncated === true,
        }
    }
    return {
        async identity() {
            const data = await rest('users/me')
            if (data.type !== 'bot') throw new ServiceError('invalid_token')
            return title((data.bot as Json)?.workspace_name ?? data.name)
        },
        page,
        async search(query: string, cursor?: string) {
            const data = internal
                ? await rest('search', {
                      query,
                      filter: { property: 'object', value: 'page' },
                      ...(cursor ? { start_cursor: cursor } : {}),
                  })
                : await tool('notion-search', { query, query_type: 'internal' })
            const pages = items(data.results).flatMap(item => {
                const id = normalize(item.id)
                return id && (internal ? item.object : item.type) === 'page'
                    ? [
                          {
                              id,
                              title: internal ? restTitle(item) : title(item.title),
                              address: pageAddress(id),
                          },
                      ]
                    : []
            })
            return {
                pages,
                nextCursor:
                    internal && typeof data.next_cursor === 'string' ? data.next_cursor : null,
            }
        },
        async read(root: string, limits: ProjectSourceLimits, newId: () => string) {
            const queue = [{ id: root, parent: '', depth: 0 }]
            const seen = new Set([root])
            const documents: UpsertSourceDocumentInput[] = []
            let remaining = limits.maxCharsPerSource
            let partial = false
            for (const { id, parent, depth } of queue) {
                if (!remaining) {
                    partial = true
                    break
                }
                const current = await page(id).catch((error: unknown) => {
                    if (parent && error instanceof ServiceError && error.code === 'not_found')
                        return null
                    throw error
                })
                if (!current || (!internal && parent && current.parent !== parent)) {
                    partial = true
                    continue
                }
                const child = (value: unknown) => {
                    const next = normalize(value)
                    if (!next || seen.has(next)) return
                    if (
                        depth >= limits.maxCrawlDepth ||
                        queue.length >= limits.maxDocumentsPerSource
                    ) {
                        partial = true
                        return
                    }
                    seen.add(next)
                    queue.push({ id: next, parent: id, depth: depth + 1 })
                }
                const cap = Math.min(remaining, limits.maxCharsPerDocument)
                let body = current.body
                if (internal) {
                    const blocks = new Set([id])
                    for (const block of blocks) {
                        let cursor = ''
                        const cursors = new Set<string>()
                        do {
                            if (cursors.has(cursor)) throw new ServiceError('unavailable')
                            cursors.add(cursor)
                            const data = await rest(
                                'blocks/' +
                                    block +
                                    '/children?page_size=100' +
                                    (cursor ? '&start_cursor=' + encodeURIComponent(cursor) : '')
                            )
                            if (!Array.isArray(data.results)) throw new ServiceError('unavailable')
                            for (const part of items(data.results)) {
                                if (part.type === 'child_page') child(part.id)
                                else if (typeof part.type === 'string') {
                                    const words = rich((part[part.type] as Json)?.rich_text)
                                    if (words) body += words + '\n'
                                    if (
                                        part.has_children &&
                                        normalize(part.id) &&
                                        part.type !== 'child_database' &&
                                        part.type !== 'synced_block'
                                    )
                                        blocks.add(normalize(part.id))
                                }
                                if (body.length >= cap) break
                            }
                            cursor = typeof data.next_cursor === 'string' ? data.next_cursor : ''
                        } while (cursor && body.length < cap)
                        if (body.length >= cap) {
                            partial = true
                            break
                        }
                    }
                } else {
                    for (const match of body.matchAll(
                        /^[ \t]*<page url="(?:\{\{)?https:\/\/www\.notion\.so\/([a-fA-F0-9-]+)(?:\}\})?"/gmu
                    ))
                        child(match[1])
                }
                partial ||= current.partial || body.length > cap
                body = body.slice(0, cap)
                remaining -= body.length
                documents.push({
                    id: newId(),
                    path: id + '.md',
                    address: pageAddress(id),
                    title: current.title,
                    body,
                })
            }
            return { documents, partial }
        },
    }
}
