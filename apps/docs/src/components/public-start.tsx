import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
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

import { networkMarks } from './network-marks'
import { Photo } from './photo'
import { ProductImage } from './product-image'
import { Link } from './site-link'

import './public-start.css'

const destinations = [
    {
        name: 'Bluesky',
        Icon: Bluesky,
        time: '09:00',
        text: 'The tide table is not a schedule. It is a promise the moon keeps.',
    },
    {
        name: 'LinkedIn',
        Icon: LinkedIn,
        time: '09:30',
        text: 'What a harbour pilot taught us about planning: read the table slowly, then trust it.',
    },
    {
        name: 'Mastodon',
        Icon: Mastodon,
        time: '12:00',
        text: 'New long read: tide tables, read slowly. Tea recommended.',
    },
] as const

/** The post every product screenshot of this page shows, so the page tells one story. */
const examplePost = 'Tide tables, read slowly'

const wallCenter = networkMarks.findIndex(network => network.name === 'LinkedIn')

/**
 * From an empty server to a draft written by an agent, on one stage. The steps scroll past while
 * the stage stays and changes with them, so each step is a scene and not a thumbnail.
 */
export function PublicStart({
    copy,
    locale,
}: {
    readonly copy: SiteCopy
    readonly locale: DocsLanguage
}) {
    const steps = useRef<HTMLOListElement>(null)
    const [active, setActive] = useState(0)
    useEffect(() => {
        const list = steps.current
        if (list === null) return
        const observer = new IntersectionObserver(
            entries => {
                for (const entry of entries)
                    if (entry.isIntersecting)
                        setActive([...list.children].indexOf(entry.target as HTMLElement))
            },
            // The step on stage crosses the middle of the window, or the lower part of a phone, where
            // the stage covers the middle.
            {
                rootMargin: window.matchMedia('(max-width: 900px)').matches
                    ? '-76% 0px -24% 0px'
                    : '-50% 0px -50% 0px',
            }
        )
        for (const step of list.children) observer.observe(step)
        return () => observer.disconnect()
    }, [])
    return (
        <section className="home-start" aria-labelledby="start-title">
            <h2 id="start-title">{copy.steps.heading}</h2>
            <div className="start-layout">
                <div className="start-stage" data-step={active} aria-hidden="true" dir="ltr">
                    <Photo name="bay" className="start-backdrop" />
                    <InstallScene />
                    <NetworkScene />
                    <PostScene />
                    <AgentScene copy={copy.agent} />
                </div>
                <ol className="start-steps" ref={steps} role="list">
                    {copy.steps.items.slice(0, 3).map((step, index) => (
                        <li key={step.title} data-active={active === index}>
                            <h3>{step.title}</h3>
                            <p>{step.summary}</p>
                        </li>
                    ))}
                    <li data-active={active === 3}>
                        <h3>{copy.agent.heading}</h3>
                        <p>{copy.agent.description}</p>
                        <AgentLogos aria={copy.agent.logosAria} more={copy.agent.more} />
                        <Link href={localizePath('/docs/mcp', locale)} className="start-link">
                            {copy.agent.linkLabel}
                            <ArrowRightIcon size={16} aria-hidden="true" />
                        </Link>
                    </li>
                </ol>
            </div>
        </section>
    )
}

/** The command runs, then Studio rises behind the terminal. */
function InstallScene() {
    return (
        <div className="start-scene start-install">
            <div className="start-studio">
                <ProductImage
                    className="start-studio-light"
                    name="calendar-light"
                    alt=""
                    width="1440"
                    height="1000"
                />
                <ProductImage
                    className="start-studio-dark"
                    name="calendar-dark"
                    alt=""
                    width="1440"
                    height="1000"
                />
            </div>
            <div className="start-terminal">
                <p>
                    <span>$</span> <b className="start-typed">docker compose up -d --wait</b>
                </p>
                <p>
                    <em>✔</em> Volume postdot-data <em>Created</em>
                </p>
                <p>
                    <em>✔</em> Container postdot <em>Healthy</em>
                </p>
                <p>
                    <span>→</span> http://127.0.0.1:3000
                </p>
            </div>
        </div>
    )
}

/** Every network, arriving from the middle outwards; three of them connect. */
function NetworkScene() {
    const connected: readonly string[] = destinations.map(item => item.name)
    return (
        <div className="start-scene start-wall">
            <ul role="list">
                {networkMarks.map(({ name, Icon }, index) => (
                    <li
                        key={name}
                        data-connected={connected.includes(name)}
                        style={{ '--away': Math.abs(index - wallCenter) } as CSSProperties}>
                        <Icon width={34} height={34} />
                        {connected.includes(name) ? (
                            <i>
                                <CheckIcon size={12} strokeWidth={2.5} />
                            </i>
                        ) : null}
                    </li>
                ))}
            </ul>
        </div>
    )
}

function PostImage() {
    return (
        <div className="start-image">
            <Photo name="low-tide" />
            <small>FIELD NOTES</small>
            <strong>{examplePost}</strong>
        </div>
    )
}

/** One post leaves its editor and becomes three, each with its own words and time. */
function PostScene() {
    return (
        <div className="start-scene start-post">
            <div className="start-source">
                <PostImage />
                <p>Twelve dispatches from the salt marshes, and a long read on tide tables.</p>
            </div>
            <svg className="start-routes" viewBox="0 0 100 300" preserveAspectRatio="none">
                <path d="M0 150 C50 150 50 50 100 50" />
                <path d="M0 150 L100 150" />
                <path d="M0 150 C50 150 50 250 100 250" />
            </svg>
            <ul role="list">
                {destinations.map(({ name, Icon, time, text }, index) => (
                    <li key={name} style={{ '--i': index } as CSSProperties}>
                        <p>
                            <Icon width={18} height={18} />
                            <b>{name}</b>
                            <time>{time}</time>
                        </p>
                        <p>{text}</p>
                    </li>
                ))}
            </ul>
        </div>
    )
}

/** A request, the call the agent makes, and the draft it leaves for a person. */
function AgentScene({ copy }: { readonly copy: SiteCopy['agent'] }) {
    return (
        <div className="start-scene start-agent">
            <p className="start-ask" dir="auto">
                {copy.ask}
            </p>
            <code>
                <CheckIcon size={14} strokeWidth={2} /> create_draft
            </code>
            <div className="start-draft">
                <PostImage />
                <span>
                    {destinations.map(({ name, Icon }) => (
                        <Icon key={name} width={18} height={18} />
                    ))}
                </span>
            </div>
            <p className="start-answer" dir="auto">
                {copy.answer}
            </p>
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
