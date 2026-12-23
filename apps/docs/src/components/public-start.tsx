import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right'
import { CheckIcon } from '@solar-icons/react/linear/check'
import type { ReactNode } from 'react'
import Bluesky from '~icons/logos/bluesky'
import ClaudeIcon from '~icons/logos/claude-icon'
import CodexIcon from '~icons/logos/codex'
import CodexDarkIcon from '~icons/logos/codex-dark'
import CursorIcon from '~icons/logos/cursor-icon'
import LinkedIn from '~icons/logos/linkedin-icon'
import Mastodon from '~icons/logos/mastodon-icon'
import OpenAIIcon from '~icons/logos/openai-icon'

import { type DocsLanguage, localizePath } from '@/lib/i18n'
import type { SiteCopy } from '@/lib/site-copy/types'

import { Link } from './site-link'

import './public-start.css'

const networks = [
    { name: 'Bluesky', Icon: Bluesky, time: '09:00' },
    { name: 'LinkedIn', Icon: LinkedIn, time: '09:30' },
    { name: 'Mastodon', Icon: Mastodon, time: '12:00' },
] as const

/** The post every product screenshot of this page shows, so the page tells one story. */
const examplePost = 'Tide tables, read slowly'

/**
 * From an empty server to a draft written by an agent, as one path. Each step shows what a person
 * sees at that moment, in Postdot's own words; the last one opens into the exchange itself.
 */
export function PublicStart({
    copy,
    locale,
}: {
    readonly copy: SiteCopy
    readonly locale: DocsLanguage
}) {
    const figures: ReactNode[] = [
        <Terminal key="install" />,
        <Channels key="channels" />,
        <Schedule key="schedule" />,
    ]
    return (
        <section className="home-start" aria-labelledby="start-title">
            <h2 id="start-title">{copy.steps.heading}</h2>
            <ol className="start-path" role="list">
                {figures.map((figure, index) => {
                    const step = copy.steps.items[index]
                    return step === undefined ? null : (
                        <li key={step.title} className="start-step">
                            <StepNumber value={index + 1} />
                            <div className="start-figure" aria-hidden="true" dir="ltr">
                                {figure}
                            </div>
                            <h3>{step.title}</h3>
                            <p>{step.summary}</p>
                        </li>
                    )
                })}
                <li className="start-step start-agent">
                    <StepNumber value={4} />
                    <div className="start-agent-panel">
                        <div className="start-agent-copy">
                            <h3>{copy.agent.heading}</h3>
                            <p>{copy.agent.description}</p>
                            <AgentLogos aria={copy.agent.logosAria} more={copy.agent.more} />
                            <Link href={localizePath('/docs/mcp', locale)} className="start-link">
                                {copy.agent.linkLabel}
                                <ArrowRightIcon size={16} aria-hidden="true" />
                            </Link>
                        </div>
                        <div className="start-exchange" aria-hidden="true">
                            <p className="start-ask">{copy.agent.ask}</p>
                            <code dir="ltr">create_draft</code>
                            <div className="start-draft">
                                <span className="start-draft-marks">
                                    {networks.map(({ name, Icon }) => (
                                        <Icon key={name} width={16} height={16} />
                                    ))}
                                </span>
                                <strong dir="ltr">{examplePost}</strong>
                            </div>
                            <p className="start-answer">{copy.agent.answer}</p>
                        </div>
                    </div>
                </li>
            </ol>
        </section>
    )
}

function StepNumber({ value }: { readonly value: number }) {
    return (
        <span className="start-number" aria-hidden="true">
            {value}
        </span>
    )
}

function Terminal() {
    return (
        <div className="start-terminal">
            <p>
                <span>$</span> docker compose up -d --wait
            </p>
            <p className="start-terminal-done">
                <span>✔</span> Container postdot <b>Healthy</b>
            </p>
            <p>
                <span>$</span> <i />
            </p>
        </div>
    )
}

function Channels() {
    return (
        <ul className="start-rows">
            {networks.map(({ name, Icon }) => (
                <li key={name}>
                    <Icon width={18} height={18} />
                    <span>{name}</span>
                    <CheckIcon className="start-check" size={16} />
                </li>
            ))}
        </ul>
    )
}

function Schedule() {
    return (
        <div className="start-schedule">
            <strong>{examplePost}</strong>
            <ul className="start-rows">
                {networks.map(({ name, Icon, time }) => (
                    <li key={name}>
                        <Icon width={16} height={16} />
                        <time>{time}</time>
                    </li>
                ))}
            </ul>
        </div>
    )
}

function AgentLogos({ aria, more }: { readonly aria: string; readonly more: string }) {
    return (
        <ul className="start-logos" role="list" aria-label={aria}>
            <li>
                <ClaudeIcon width={20} height={20} aria-hidden="true" />
                Claude
            </li>
            <li className="start-openai">
                <OpenAIIcon width={19} height={19} aria-hidden="true" />
                ChatGPT
            </li>
            <li>
                <span className="start-light" aria-hidden="true">
                    <CodexIcon width={19} height={19} />
                </span>
                <span className="start-dark" aria-hidden="true">
                    <CodexDarkIcon width={19} height={19} />
                </span>
                Codex
            </li>
            <li className="start-cursor">
                <CursorIcon width={19} height={19} aria-hidden="true" />
                Cursor
            </li>
            <li className="start-more">{more}</li>
        </ul>
    )
}
