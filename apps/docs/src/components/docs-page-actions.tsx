import { CopyIcon } from '@solar-icons/react/linear/copy'
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text'
import { useI18n } from 'fumadocs-ui/contexts/i18n'
import { useEffect, useState } from 'react'
import ClaudeIcon from '~icons/logos/claude-icon'
import OpenAIIcon from '~icons/logos/openai-icon'

import { docsChromeFor } from '@/lib/locale-data'

import './docs-page-actions.css'

type CopyState = 'idle' | 'copied' | 'failed'

/** A new chat reads the page's Markdown first, so the reader repeats nothing. */
function agentPrompt(markdownUrl: string, locale?: string) {
    return (
        docsChromeFor(locale)?.pageActions.prompt(markdownUrl) ??
        `Read ${markdownUrl} and help me with Postdot`
    )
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
    const { locale } = useI18n()
    const labels = docsChromeFor(locale)?.pageActions ?? null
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

    const prompt = agentPrompt(absoluteMarkdownUrl, locale)
    return (
        <div
            className="docs-page-actions"
            role="group"
            aria-label={labels?.groupLabel ?? 'Page actions'}>
            <button type="button" className="docs-page-action" onClick={copy}>
                <CopyIcon size={15} aria-hidden="true" />
                {copyState === 'copied'
                    ? (labels?.copied ?? 'Copied')
                    : (labels?.copyMarkdown ?? 'Copy Markdown')}
            </button>
            <a className="docs-page-action" href={markdownUrl} target="_blank" rel="noreferrer">
                <DocumentTextIcon size={15} aria-hidden="true" />
                {labels?.viewMarkdown ?? 'View Markdown'}
            </a>
            <a
                className="docs-page-action"
                href={`https://claude.ai/new?q=${encodeURIComponent(prompt)}`}
                target="_blank"
                rel="noreferrer"
                aria-label={
                    labels?.claudeLabel ??
                    "Open in Claude. Starts a new chat with a prompt that reads this page's Markdown."
                }>
                <ClaudeIcon width={15} height={15} aria-hidden="true" />
                {labels?.openInClaude ?? 'Open in Claude'}
            </a>
            <a
                className="docs-page-action"
                href={`https://chatgpt.com/?q=${encodeURIComponent(prompt)}`}
                target="_blank"
                rel="noreferrer"
                aria-label={
                    labels?.chatgptLabel ??
                    "Open in ChatGPT. Starts a new chat with a prompt that reads this page's Markdown."
                }>
                <OpenAIIcon width={15} height={15} aria-hidden="true" />
                {labels?.openInChatGPT ?? 'Open in ChatGPT'}
            </a>
            <span className="sr-only" role="status">
                {copyState === 'copied'
                    ? (labels?.copiedStatus ?? 'Markdown copied to the clipboard.')
                    : copyState === 'failed'
                      ? (labels?.copyFailedStatus ?? 'Copy failed. Use View Markdown instead.')
                      : ''}
            </span>
        </div>
    )
}
