import claudeIcon from '@iconify-icons/logos/claude-icon'
import cursorIcon from '@iconify-icons/logos/cursor-icon'
import geminiIcon from '@iconify-icons/logos/google-gemini-icon'
import grokIcon from '@iconify-icons/logos/grok-icon'
import mistralIcon from '@iconify-icons/logos/mistral-ai-icon'
import n8nIcon from '@iconify-icons/logos/n8n-icon'
import openaiIcon from '@iconify-icons/logos/openai-icon'
import vscodeIcon from '@iconify-icons/logos/visual-studio-code'
import { Icon } from '@iconify/react'
import { cn } from '@postdot/ui/lib/utils'
import { Widget2Icon } from '@solar-icons/react/linear/widget-2'

import type { AgentId } from '@/lib/agent-connect-prompts'

/**
 * The real brand mark per agent, from the same Iconify logos set Studio uses
 * for channel marks. Claude Code and Claude share the Claude mark; Codex and
 * ChatGPT share the OpenAI mark. "Other" keeps the generic Solar mark.
 */
const agentBrandIcons = {
    'claude-code': claudeIcon,
    claude: claudeIcon,
    codex: openaiIcon,
    chatgpt: openaiIcon,
    cursor: cursorIcon,
    vscode: vscodeIcon,
    'gemini-cli': geminiIcon,
    mistral: mistralIcon,
    grok: grokIcon,
    n8n: n8nIcon,
} as const

/**
 * An agent's mark on the same white ground channel marks use, so dark marks
 * stay readable on dark surfaces. The caller sets the size through
 * `className`; rounding and overlap follow the caller's shape.
 */
export function AgentMark({
    agent,
    className,
}: {
    readonly agent: AgentId
    readonly className?: string
}) {
    if (!Object.hasOwn(agentBrandIcons, agent)) {
        return <Widget2Icon aria-hidden="true" className={className} />
    }
    const brand = agentBrandIcons[agent as keyof typeof agentBrandIcons]
    return (
        <span
            aria-hidden="true"
            className={cn(
                'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-white',
                className
            )}>
            <Icon icon={brand} className="size-3/4" />
        </span>
    )
}
