import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough'
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough'
import { useState, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import { spoilerPlugin } from 'remark-inline-spoiler'

import * as m from '@/paraglide/messages.js'

interface MessageNode {
    type: string
    value?: string
    children?: MessageNode[]
    position?: { start: { offset?: number }; end: { offset?: number } }
    data?: { hName?: string }
}

/** Split phrasing while retaining its marks; code is an opaque leaf. */
function inlineLines(children: MessageNode[]): MessageNode[][] {
    const lines: MessageNode[][] = [[]]
    for (const child of children) {
        const parts =
            child.type === 'text'
                ? (child.value ?? '').split('\n').map(value => [{ ...child, value }])
                : child.type === 'break'
                  ? [[], []]
                  : child.children
                    ? inlineLines(child.children).map(children => [{ ...child, children }])
                    : [[child]]
        for (const [index, part] of parts.entries()) {
            if (index) lines.push([])
            lines[lines.length - 1]!.push(...part)
        }
    }
    return lines
}

function discordBlocks(tree: MessageNode, source: string) {
    const children = tree.children ?? []
    const quoteIndex = children.findIndex(node => {
        const offset = node.position?.start.offset
        return (
            node.type === 'blockquote' &&
            offset !== undefined &&
            /^>>>(?:[ \t]|\r?\n|$)/.test(source.slice(offset))
        )
    })
    if (quoteIndex >= 0) {
        const quote = children[quoteIndex]!
        let content = quote.children ?? []
        // CommonMark consumed three containers for Discord's single marker.
        for (let depth = 0; depth < 2 && content[0]?.type === 'blockquote'; depth++) {
            content = [...(content[0].children ?? []), ...content.slice(1)]
        }
        quote.children = [...content, ...children.slice(quoteIndex + 1)]
        tree.children = [...children.slice(0, quoteIndex), quote]
    }
    function visit(node: MessageNode) {
        for (const child of node.children ?? []) visit(child)
        const start = node.position?.start.offset
        const end = node.position?.end.offset
        if (node.type !== 'paragraph' || start === undefined || end === undefined) return
        const rawLines = source.slice(start, end).split(/\r?\n/)
        if (!rawLines.some(line => line.startsWith('-# '))) return
        const lines = inlineLines(node.children ?? [])
        // Do not reinterpret a multiline opaque token as separate text lines.
        if (lines.length !== rawLines.length) return
        node.children = lines.flatMap((children, index) => {
            const first = children[0]
            if (rawLines[index]?.startsWith('-# ') && first?.type === 'text') {
                return [
                    {
                        type: 'paragraph',
                        data: { hName: 'small' },
                        children: [
                            { ...first, value: first.value?.slice(3) },
                            ...children.slice(1),
                        ],
                    },
                ]
            }
            return [
                ...children,
                ...(index < lines.length - 1 && !rawLines[index + 1]?.startsWith('-# ')
                    ? [{ type: 'text', value: '\n' }]
                    : []),
            ]
        })
    }
    visit(tree)
}

/** Adapt parsed emphasis without rewriting escaped text or code. */
function discordMessageFormatting(this: { data(): object }) {
    const data = this.data() as {
        micromarkExtensions?: ReturnType<typeof gfmStrikethrough>[]
        fromMarkdownExtensions?: ReturnType<typeof gfmStrikethroughFromMarkdown>[]
    }
    const syntax = data.micromarkExtensions ?? (data.micromarkExtensions = [])
    const nodes = data.fromMarkdownExtensions ?? (data.fromMarkdownExtensions = [])
    syntax.push(gfmStrikethrough({ singleTilde: false }))
    nodes.push(gfmStrikethroughFromMarkdown())
    return (tree: MessageNode, file: { value: unknown }) => {
        const source = String(file.value)
        discordBlocks(tree, source)
        function visit(node: MessageNode) {
            if (node.type === 'spoiler') node.data = { ...node.data, hName: 'mark' }
            if (node.type === 'strong' && node.position !== undefined) {
                const start = node.position.start.offset
                const end = node.position.end.offset
                if (start !== undefined && end !== undefined) {
                    const raw = source.slice(start, end)
                    if (raw.startsWith('__') && raw.endsWith('__')) {
                        node.data = { ...node.data, hName: 'u' }
                    }
                }
            }
            for (const child of node.children ?? []) visit(child)
        }
        visit(tree)
    }
}

function DiscordSpoiler({ children }: { readonly children: ReactNode }) {
    const [revealed, setRevealed] = useState(false)
    return (
        <button
            type="button"
            data-discord-spoiler="true"
            aria-label={revealed ? undefined : m.publication_spoiler_reveal()}
            aria-expanded={revealed}
            onClick={() => setRevealed(value => !value)}
            className={`inline rounded-sm px-1 text-start align-baseline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${revealed ? 'bg-black/10 dark:bg-white/10' : 'bg-zinc-700 dark:bg-zinc-800'}`}>
            <span aria-hidden={!revealed} className={revealed ? undefined : 'invisible'}>
                {children}
            </span>
            {revealed ? <span className="sr-only">{m.publication_spoiler_hide()}</span> : null}
        </button>
    )
}

export function PublicationDiscordBody({ body }: { readonly body: string }) {
    return (
        <div
            data-publication-preview-content="true"
            className="min-w-0 break-words text-sm leading-6 [&_p]:my-0 [&_p]:whitespace-pre-wrap [&_p+p]:mt-3 [&_h1]:my-2 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:my-2 [&_h2]:text-xl [&_h2]:font-bold [&_h3]:my-2 [&_h3]:text-lg [&_h3]:font-bold [&_ul]:list-disc [&_ul]:ps-5 [&_ol]:list-decimal [&_ol]:ps-5 [&_blockquote]:my-1 [&_blockquote]:border-s-2 [&_blockquote]:border-current [&_blockquote]:ps-3 [&_pre]:my-2 [&_pre]:max-w-full [&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:bg-black/5 [&_pre]:p-3 dark:[&_pre]:bg-black/20 [&_code]:font-mono [&_code]:text-xs">
            <Markdown
                key={body}
                remarkPlugins={[spoilerPlugin, discordMessageFormatting]}
                components={{
                    small: ({ children }) => (
                        <small className="block text-xs leading-5 text-muted-foreground">
                            {children}
                        </small>
                    ),
                    mark: ({ children }) => <DiscordSpoiler>{children}</DiscordSpoiler>,
                    a: ({ children }) => <span className="text-primary underline">{children}</span>,
                    img: ({ alt }) => <span>{alt}</span>,
                }}>
                {body}
            </Markdown>
        </div>
    )
}
