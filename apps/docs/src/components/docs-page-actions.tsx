import { CopyIcon } from '@solar-icons/react/linear/copy'
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text'
import { useI18n } from 'fumadocs-ui/contexts/i18n'
import { useEffect, useState } from 'react'
import ClaudeIcon from '~icons/logos/claude-icon'
import OpenAIIcon from '~icons/logos/openai-icon'

import { deDocsChrome } from '@/lib/de-catalog'
import { esDocsChrome } from '@/lib/es-catalog'
import { frDocsChrome } from '@/lib/fr-catalog'
import { itDocsChrome } from '@/lib/it-catalog'
import { nlDocsChrome } from '@/lib/nl-catalog'
import { plDocsChrome } from '@/lib/pl-catalog'
import { ptDocsChrome } from '@/lib/pt-catalog'

import './docs-page-actions.css'

type CopyState = 'idle' | 'copied' | 'failed'

/** A new chat reads the page's Markdown first, so the reader repeats nothing. */
function agentPrompt(markdownUrl: string, locale?: string) {
    if (locale === 'fr') return frDocsChrome.pageActions.prompt(markdownUrl)
    if (locale === 'es') return esDocsChrome.pageActions.prompt(markdownUrl)
    if (locale === 'de') return deDocsChrome.pageActions.prompt(markdownUrl)
    if (locale === 'it') return itDocsChrome.pageActions.prompt(markdownUrl)
    if (locale === 'pt') return ptDocsChrome.pageActions.prompt(markdownUrl)
    if (locale === 'nl') return nlDocsChrome.pageActions.prompt(markdownUrl)
    if (locale === 'pl') return plDocsChrome.pageActions.prompt(markdownUrl)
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
    const { locale } = useI18n()
    const fr =
        locale === 'fr'
            ? frDocsChrome.pageActions
            : locale === 'es'
              ? esDocsChrome.pageActions
              : locale === 'de'
                ? deDocsChrome.pageActions
                : locale === 'it'
                  ? itDocsChrome.pageActions
                  : locale === 'pt'
                    ? ptDocsChrome.pageActions
                    : locale === 'nl'
                      ? nlDocsChrome.pageActions
                      : locale === 'pl'
                        ? plDocsChrome.pageActions
                        : null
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
            aria-label={fr?.groupLabel ?? 'Page actions'}>
            <button type="button" className="docs-page-action" onClick={copy}>
                <CopyIcon size={15} aria-hidden="true" />
                {copyState === 'copied'
                    ? (fr?.copied ?? 'Copied')
                    : (fr?.copyMarkdown ?? 'Copy Markdown')}
            </button>
            <a className="docs-page-action" href={markdownUrl} target="_blank" rel="noreferrer">
                <DocumentTextIcon size={15} aria-hidden="true" />
                {fr?.viewMarkdown ?? 'View Markdown'}
            </a>
            <a
                className="docs-page-action"
                href={`https://claude.ai/new?q=${encodeURIComponent(prompt)}`}
                target="_blank"
                rel="noreferrer"
                aria-label={
                    fr?.claudeLabel ??
                    "Open in Claude. Starts a new chat with a prompt that reads this page's Markdown."
                }>
                <ClaudeIcon width={15} height={15} aria-hidden="true" />
                {fr?.openInClaude ?? 'Open in Claude'}
            </a>
            <a
                className="docs-page-action"
                href={`https://chatgpt.com/?q=${encodeURIComponent(prompt)}`}
                target="_blank"
                rel="noreferrer"
                aria-label={
                    fr?.chatgptLabel ??
                    "Open in ChatGPT. Starts a new chat with a prompt that reads this page's Markdown."
                }>
                <OpenAIIcon width={15} height={15} aria-hidden="true" />
                {fr?.openInChatGPT ?? 'Open in ChatGPT'}
            </a>
            <span className="sr-only" role="status">
                {copyState === 'copied'
                    ? (fr?.copiedStatus ?? 'Markdown copied to the clipboard.')
                    : copyState === 'failed'
                      ? (fr?.copyFailedStatus ?? 'Copy failed. Use View Markdown instead.')
                      : ''}
            </span>
        </div>
    )
}
