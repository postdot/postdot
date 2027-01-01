import { foundSpans } from '@postdot/core/found-words'
import { createContext, use } from 'react'
import { Text } from 'react-native'

import { useApp } from '../../lib/state'

/** What is looked for in the conversation: its words are marked where they are read. */
export const FoundWords = createContext('')

/** A text inside another one, with the words that were looked for on a bright ground. */
export function FoundText({ text }: { readonly text: string }) {
    const words = use(FoundWords)
    const { theme } = useApp()
    const spans = words === '' ? [] : foundSpans(text, words)
    if (spans.length === 0) return text
    return (
        <>
            {spans.map(([start, end], index) => (
                <Text key={start}>
                    {text.slice(spans[index - 1]?.[1] ?? 0, start)}
                    <Text style={{ color: theme.highlightInk, backgroundColor: theme.highlight }}>
                        {text.slice(start, end)}
                    </Text>
                </Text>
            ))}
            {text.slice(spans.at(-1)![1])}
        </>
    )
}
