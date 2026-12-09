import { CopyIcon } from '@solar-icons/react/linear/copy'
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text'
import { useEffect, useState } from 'react'
import ClaudeIcon from '~icons/logos/claude-icon'
import OpenAIIcon from '~icons/logos/openai-icon'

import './docs-page-actions.css'

type CopyState = 'idle' | 'copied' | 'failed'

/** A new chat reads the page's Markdown first, so the reader repeats nothing. */
function agentPrompt(markdownUrl: string) {
    return `Read ${markdownUrl} and help me with Postdot`
}

/**
 * The actions under a page title. Copy and View read the Markdown resource the
 * site already exports; the two chats receive its absolute URL in the prompt.
 * Every control is a native button or link, so keyboard and touch match.
 */
export function DocsPageActions({
    markdownUrl,
    absoluteMarkdownUrl,
}: {
    markdownUrl: string
    absoluteMarkdownUrl: string
}) {
    const [copyState, setCopyState] = useState<CopyState>('idle')

    useEffect(() => {
        if (copyState === 'idle') return
        const timer = setTimeout(() => setCopyState('idle'), 3000)
        return () => clearTimeout(timer)
    }, [copyState])

    async function copy() {
        try {
            const response = await fetch(markdownUrl)
            if (!response.ok) throw new Error(`Markdown answered ${response.status}`)
            await navigator.clipboard.writeText(await response.text())
            setCopyState('copied')
        } catch {
            setCopyState('failed')
        }
    }

    const prompt = agentPrompt(absoluteMarkdownUrl)
    return (
        <div className="docs-page-actions" role="group" aria-label="Page actions">
            <button type="button" className="docs-page-action" onClick={copy}>
                <CopyIcon size={15} aria-hidden="true" />
                {copyState === 'copied' ? 'Copied' : 'Copy Markdown'}
            </button>
            <a className="docs-page-action" href={markdownUrl} target="_blank" rel="noreferrer">
                <DocumentTextIcon size={15} aria-hidden="true" />
                View Markdown
            </a>
            <a
                className="docs-page-action"
                href={`https://claude.ai/new?q=${encodeURIComponent(prompt)}`}
                target="_blank"
                rel="noreferrer"
                aria-label="Open in Claude. Starts a new chat with a prompt that reads this page's Markdown.">
                <ClaudeIcon width={15} height={15} aria-hidden="true" />
                Open in Claude
            </a>
            <a
                className="docs-page-action"
                href={`https://chatgpt.com/?q=${encodeURIComponent(prompt)}`}
                target="_blank"
                rel="noreferrer"
                aria-label="Open in ChatGPT. Starts a new chat with a prompt that reads this page's Markdown.">
                <OpenAIIcon width={15} height={15} aria-hidden="true" />
                Open in ChatGPT
            </a>
            <span className="sr-only" role="status">
                {copyState === 'copied'
                    ? 'Markdown copied to the clipboard.'
                    : copyState === 'failed'
                      ? 'Copy failed. Use View Markdown instead.'
                      : ''}
            </span>
        </div>
    )
}
