import { displayAssistantReferences, type AssistantApprovalSnapshot } from '@postdot/core'
import { foldSearchText } from '@postdot/core/settings-search'
import type { DotCardRecord, DotLifeStore, DotLineRecord } from '@postdot/db'

/**
 * Finding words in a conversation that never ends. It reads the way the find bar of a browser
 * does, whatever the case and the accents: a few letters are enough, in any writing system.
 */

export interface FoundLine {
    readonly id: number
    readonly author: DotLineRecord['author']
    readonly saidAt: number
    /** The words around what was found. */
    readonly text: string
}

const linesAtOnce = 1000
const excerpt = 180

/** What the person reads of a message, without its marks and the addresses under its words. */
const readable = (text: string) =>
    displayAssistantReferences(text)
        .replace(/\[([^\]]*)\]\([^)\s]*\)/gu, '$1')
        .replace(/\*\*|`/gu, '')
        .replace(/\s+/gu, ' ')
        .trim()

const folded = (text: string) => foldSearchText(text).replace(/\s+/gu, ' ')

function around(text: string, words: string): string {
    // Folding may change lengths: the place is right for most writing, and near for the rest.
    const at = Math.max(0, folded(text).indexOf(words))
    const start = Math.max(0, at - 48)
    const end = Math.max(start + excerpt, at + words.length)
    return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`
}

/** The posts a card or a drawing shows. */
function publicationsOf(line: DotLineRecord, card: DotCardRecord | undefined): readonly string[] {
    // A card that changes a text shows the new one, among its own words.
    if (card !== undefined)
        return card.tool === 'edit_draft'
            ? []
            : (card.snapshot as unknown as AssistantApprovalSnapshot).targets.map(({ id }) => id)
    if (line.block === null) return []
    const block = JSON.parse(line.block) as {
        publicationId?: string
        publicationIds?: string[]
    }
    return block.publicationIds ?? (block.publicationId === undefined ? [] : [block.publicationId])
}

function cardWords(card: DotCardRecord): readonly string[] {
    const kept =
        card.kept === null
            ? []
            : (
                  JSON.parse(card.kept) as {
                      texts: { text: string; thread: readonly string[] }[]
                  }
              ).texts
    return [
        ...((card.snapshot as unknown as AssistantApprovalSnapshot).summaryLines ?? []),
        ...kept.flatMap(({ text, thread }) => [text, ...thread]),
    ]
}

export async function findLines(
    life: DotLifeStore,
    input: {
        readonly dotId: string
        readonly words: string
        readonly limit: number
        /** What a post says is only read in the projects they can open. */
        readonly open: ReadonlySet<string>
        /** What Postdot says itself, in their language. */
        readonly notice: (line: DotLineRecord) => string
    }
): Promise<{ readonly total: number; readonly lines: readonly FoundLine[] }> {
    const words = folded(input.words).trim()
    const found: FoundLine[] = []
    let total = 0
    if (words === '') return { total, lines: found }
    for (let before = Number.MAX_SAFE_INTEGER; ;) {
        const page = await life.linesBefore(input.dotId, before, linesAtOnce)
        const cards = new Map(
            (
                await life.cards(input.dotId, [
                    ...new Set(
                        page.flatMap(({ cardId, kind }) => (kind === 'card' ? (cardId ?? []) : []))
                    ),
                ])
            )
                .filter(({ projectId }) => input.open.has(projectId))
                .map(card => [card.id, card])
        )
        const shown = new Map(
            page.map(line => [
                line.id,
                line.kind === 'said' || (line.projectId !== null && !input.open.has(line.projectId))
                    ? []
                    : publicationsOf(line, cards.get(line.cardId ?? '')),
            ])
        )
        const posts = await life.postTexts([...new Set([...shown.values()].flat())])
        for (const line of page.toReversed()) {
            const card = line.kind === 'card' ? cards.get(line.cardId ?? '') : undefined
            const texts =
                line.kind === 'said'
                    ? [line.text]
                    : line.kind === 'notice'
                      ? [input.notice(line)]
                      : [
                            ...(card === undefined ? [] : cardWords(card)),
                            ...shown.get(line.id)!.flatMap(id => posts.get(id) ?? []),
                        ]
            const text = texts.map(readable).find(item => folded(item).includes(words))
            if (text === undefined) continue
            total++
            if (found.length < input.limit)
                found.push({
                    id: line.id,
                    author: line.author,
                    saidAt: line.saidAt,
                    text: around(text, words),
                })
        }
        if (page.length < linesAtOnce) return { total, lines: found }
        before = page[0]!.id
    }
}
