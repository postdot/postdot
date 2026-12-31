import type { ReadPost } from '@postdot/db'
import { parseDocument } from 'htmlparser2'

/**
 * What a network lets anybody read of an account, without a connection. A provider that has such a
 * public door says here how to read it; modules only know this shape (ADR-091).
 */

export interface PublicAccount {
    readonly name: string
    readonly url: string
    readonly posts: readonly ReadPost[]
    /** Where they say they are, to look for them elsewhere. */
    readonly elsewhere: readonly string[]
}
export interface FoundAccount {
    readonly address: string
    readonly name: string
    readonly about: string
    readonly followers: number
}
export type ReadJson = (address: string, signal?: AbortSignal) => Promise<unknown>

export interface PublicAccountReader {
    /** The name of the network, as people write it. */
    readonly name: string
    /** Whether an address or a handle can only be one of its accounts. */
    owns(address: string): boolean
    /** Reads an account; null when nobody answers to this address there. */
    read(address: string, json: ReadJson, signal?: AbortSignal): Promise<PublicAccount | null>
    /** The accounts that carry a name, the most followed first. */
    search?(name: string, json: ReadJson, signal?: AbortSignal): Promise<readonly FoundAccount[]>
}

/** Posts read of one account at most. */
export const publicPostsMax = 300
const textMax = 700

export type Json = Record<string, unknown>
export const isRecord = (value: unknown): value is Json =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
export const list = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : [])
export const text = (value: unknown) => (typeof value === 'string' ? value : '')
export const count = (value: unknown) => (typeof value === 'number' ? value : null)
export const cut = (value: string) => value.trim().slice(0, textMax)
export const time = (value: unknown) => {
    const at = Date.parse(text(value))
    return Number.isNaN(at) ? null : at
}

interface HtmlNode {
    readonly type: string
    readonly name?: string
    readonly data?: string
    readonly attribs?: Readonly<Record<string, string>>
    readonly children?: readonly HtmlNode[]
}
/** The text of a page, and every tag it holds, without recursion. */
export function readHtml(html: string): {
    readonly text: string
    readonly tags: readonly HtmlNode[]
} {
    const waiting = [...(parseDocument(html).children as unknown as HtmlNode[])].reverse()
    const tags: HtmlNode[] = []
    let words = ''
    while (waiting.length > 0) {
        const node = waiting.pop()!
        if (node.type === 'text') words += node.data ?? ''
        if (node.name !== undefined) tags.push(node)
        if (node.name === 'p' || node.name === 'br') words += '\n'
        if (node.type === 'script' || node.type === 'style') continue
        waiting.push(...[...(node.children ?? [])].reverse())
    }
    return { text: words.trim(), tags }
}

export const addresses = (value: string) =>
    [...value.matchAll(/https?:\/\/[^\s<>"')\]]+/g)].map(match => match[0].replace(/[.,;:]+$/, ''))
