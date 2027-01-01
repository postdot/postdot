import { foundSpans } from '@postdot/core/found-words'
import { useEffect, type RefObject } from 'react'

import type { DotFind } from '@/components/dots/dot-find-bar'

/**
 * Colors the words that were looked for, over the lines that are drawn. The browser paints them
 * without a change in the page, so a message being read or selected is never touched.
 */

const every = 'postdot-found'
const here = 'postdot-found-here'

/** Where some words stand in an element: a word may start in a link and end after it. */
function rangesOf(root: Element, words: string): Range[] {
    const nodes: { readonly node: Text; readonly from: number }[] = []
    let text = ''
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, node =>
        node.parentElement?.closest('.sr-only, [data-line-actions]') == null
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT
    )
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        nodes.push({ node: node as Text, from: text.length })
        text += (node as Text).data
    }
    return foundSpans(text, words).map(([start, end]) => {
        const first = nodes.findLast(({ from }) => from <= start)!
        const last = nodes.findLast(({ from }) => from < end)!
        const range = document.createRange()
        range.setStart(first.node, start - first.from)
        range.setEnd(last.node, end - last.from)
        return range
    })
}

export function useFoundWords(list: RefObject<HTMLElement | null>, { words, line }: DotFind): void {
    useEffect(() => {
        const element = list.current
        if (words === '' || element === null || !('highlights' in CSS)) return
        let asked: number | undefined
        const paint = () => {
            asked = undefined
            const all: Range[] = []
            const current: Range[] = []
            for (const row of element.querySelectorAll<HTMLElement>('[data-line]'))
                (Number(row.dataset.line) === line ? current : all).push(...rangesOf(row, words))
            CSS.highlights.set(every, new Highlight(...all))
            CSS.highlights.set(here, new Highlight(...current))
        }
        paint()
        // Lines come and go as the person scrolls, and a card fills in after it is drawn.
        const observer = new MutationObserver(() => {
            asked ??= requestAnimationFrame(paint)
        })
        observer.observe(element, { childList: true, characterData: true, subtree: true })
        return () => {
            observer.disconnect()
            if (asked !== undefined) cancelAnimationFrame(asked)
            CSS.highlights.delete(every)
            CSS.highlights.delete(here)
        }
    }, [list, words, line])
}
