export interface ComposerHandoffPromptInput {
    /** Localized opening line, already naming the selected channels when there are any. */
    readonly intro: string
    readonly titleLabel?: string
    readonly title?: string
    readonly draftLabel?: string
    readonly body?: string
    readonly proposalLabel?: string
    readonly proposalText?: string
}

/**
 * The structured starting prompt a composer hands to the Assistant: the intro, then the
 * title, the current draft and any writing-help suggestion the person chose to carry
 * over. Sections with no text are omitted, so the prefill never contains empty headings.
 * The result only prefills the Assistant input; the person reviews and sends it.
 */
export function buildComposerAssistantHandoffPrompt(input: ComposerHandoffPromptInput): string {
    const sections = [input.intro.trim()]
    const labelled = (label: string | undefined, value: string | undefined) => {
        if (value === undefined || value.trim() === '') return
        sections.push(label ? `${label}:\n${value.trim()}` : value.trim())
    }
    labelled(input.titleLabel, input.title)
    labelled(input.draftLabel, input.body)
    labelled(input.proposalLabel, input.proposalText)
    return sections.filter(section => section !== '').join('\n\n')
}
