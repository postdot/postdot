import { RestartIcon } from '@solar-icons/react/linear/restart'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import Mcp from '~icons/logos/model-context-protocol-icon'

import { type DocsLanguage, localizePath } from '../lib/i18n'
import type { SiteCopy } from '../lib/site-copy/types'
import { useReducedMotion } from '../lib/use-reduced-motion'
import { PostdotLogo } from './brand'
import { ProductImage } from './product-image'

import './public-home.css'
import './usage-study.css'
import { Link } from './site-link'
import { WorkflowIllustration } from './workflow-illustration'

type RevealState = 'rest' | 'open' | 'hovered'

/**
 * rest before the block is mostly visible, open once it is, hovered while the
 * pointer is over it. The state drives CSS transforms in usage-study.css; the
 * reduced-motion query pins the rest pose there.
 */
function useRevealState(threshold: number) {
    const ref = useRef<HTMLElement>(null)
    const [state, setState] = useState<RevealState>('rest')
    useEffect(() => {
        const node = ref.current
        if (node === null) return
        const observer = new IntersectionObserver(
            entries => {
                if (entries.some(entry => entry.isIntersecting)) {
                    setState(current => (current === 'rest' ? 'open' : current))
                    observer.disconnect()
                }
            },
            { threshold }
        )
        observer.observe(node)
        return () => observer.disconnect()
    }, [threshold])
    function onPointerEnter(_event: PointerEvent<HTMLElement>) {
        setState(current => (current === 'open' ? 'hovered' : current))
    }
    function onPointerLeave(_event: PointerEvent<HTMLElement>) {
        setState(current => (current === 'hovered' ? 'open' : current))
    }
    return [ref, state, { onPointerEnter, onPointerLeave }] as const
}

export function UsageGallery({
    embedded = false,
    copy,
    locale = 'en',
}: {
    embedded?: boolean
    copy: SiteCopy['usage']
    locale?: DocsLanguage
}) {
    const [terminalRun, setTerminalRun] = useState(0)
    const terminal = useRef<HTMLDivElement>(null)
    const [terminalVisible, setTerminalVisible] = useState(false)
    const stage = useRef<HTMLDivElement>(null)
    const reduced = useReducedMotion()
    const [protocolRotate, setProtocolRotate] = useState(0)
    useEffect(() => {
        const node = terminal.current
        if (node === null) return
        const observer = new IntersectionObserver(
            entries => {
                if (entries.some(entry => entry.isIntersecting)) {
                    setTerminalVisible(true)
                    observer.disconnect()
                }
            },
            { threshold: 0.5 }
        )
        observer.observe(node)
        return () => observer.disconnect()
    }, [])
    useEffect(() => {
        if (reduced) return
        const node = stage.current
        if (node === null) return
        let frame = 0
        const update = () => {
            frame = 0
            const rect = node.getBoundingClientRect()
            const span = window.innerHeight + rect.height
            const progress =
                span > 0 ? Math.min(1, Math.max(0, (window.innerHeight - rect.top) / span)) : 0
            setProtocolRotate(-12 + 24 * progress)
        }
        const schedule = () => {
            if (frame === 0) frame = window.requestAnimationFrame(update)
        }
        update()
        window.addEventListener('scroll', schedule, { passive: true })
        window.addEventListener('resize', schedule)
        return () => {
            if (frame !== 0) window.cancelAnimationFrame(frame)
            window.removeEventListener('scroll', schedule)
            window.removeEventListener('resize', schedule)
        }
    }, [reduced])
    return (
        <section
            id={embedded ? 'automation' : undefined}
            className={`usage-section ${embedded ? 'usage-embedded' : ''}`}
            aria-labelledby="usage-title">
            <div className="usage-heading">
                <h2 id="usage-title">{copy.heading}</h2>
                <p>{copy.intro}</p>
            </div>
            <div className="usage-gallery" ref={stage}>
                <article className="usage-studio">
                    <div className="usage-caption">
                        <span className="usage-status" data-status="available">
                            {copy.available}
                        </span>
                        <h3>Studio</h3>
                        <p>{copy.studio.description}</p>
                    </div>
                    <div className="usage-browser">
                        <div className="usage-browser-bar">
                            <PostdotLogo />
                            <span>postdot / studio</span>
                            <i />
                            <i />
                            <i />
                        </div>
                        <div className="usage-studio-images">
                            <ProductImage
                                className="usage-image-light"
                                name="compose-light"
                                alt={copy.studio.alt}
                                width="1440"
                                height="1000"
                            />
                            <ProductImage
                                className="usage-image-dark"
                                name="compose-dark"
                                alt={copy.studio.alt}
                                width="1440"
                                height="1000"
                            />
                        </div>
                    </div>
                    <span className="usage-studio-index" aria-hidden="true">
                        {copy.studio.indexLabel}
                    </span>
                </article>
                <article className="usage-mcp">
                    <div className="usage-caption">
                        <span className="usage-status" data-status="available">
                            {copy.available}
                        </span>
                        <h3>MCP</h3>
                        <p>{copy.mcp.description}</p>
                    </div>
                    <div
                        className="usage-mcp-mark"
                        style={{ transform: `rotate(${reduced ? 0 : protocolRotate}deg)` }}>
                        <Mcp aria-hidden="true" />
                    </div>
                    <div className="usage-agent-prompt">
                        <span aria-hidden="true">“</span>
                        {copy.mcp.prompt}
                        <span aria-hidden="true">”</span>
                    </div>
                    <span className="usage-medium">Model Context Protocol</span>
                </article>
                <article className="usage-n8n">
                    <div className="usage-caption">
                        <span className="usage-status" data-status="available">
                            {copy.available}
                        </span>
                        <h3>n8n</h3>
                        <p>{copy.n8n.description}</p>
                    </div>
                    <WorkflowIllustration />
                    <span className="usage-medium">{copy.n8n.medium}</span>
                </article>
                <article
                    className="usage-cli usage-small"
                    onPointerEnter={() => setTerminalRun(value => value + 1)}>
                    <div className="usage-small-heading">
                        <span className="usage-status" data-status="available">
                            {copy.available}
                        </span>
                        <h3>CLI & API</h3>
                        <p>{copy.cli.description}</p>
                    </div>
                    <div
                        ref={terminal}
                        className="usage-terminal"
                        data-playing={terminalVisible && !reduced}>
                        <div className="usage-terminal-head">
                            <span className="usage-window-controls" aria-hidden="true">
                                <i />
                                <i />
                                <i />
                            </span>
                            <span>{copy.cli.terminalTitle}</span>
                            <button
                                aria-label={copy.cli.replayLabel}
                                title="Replay terminal animation"
                                className="usage-terminal-replay"
                                onClick={() => setTerminalRun(value => value + 1)}>
                                <RestartIcon size={13} />
                            </button>
                        </div>
                        <div key={terminalRun} className="usage-terminal-body">
                            <div className="usage-command-line">
                                <span aria-hidden="true">$</span>
                                <code>postdot --help</code>
                                <span className="usage-terminal-cursor" aria-hidden="true" />
                            </div>
                            <div className="usage-help-output" aria-label={copy.cli.terminalAria}>
                                <strong>Postdot CLI</strong>
                                <span>Resources:</span>
                                <div>
                                    <code>projects list</code>
                                    <span>List projects</span>
                                </div>
                                <div>
                                    <code>media list</code>
                                    <span>List media</span>
                                </div>
                                <div>
                                    <code>posts create</code>
                                    <span>Create a draft</span>
                                </div>
                            </div>
                            <div className="usage-terminal-ready" aria-hidden="true">
                                <span>$</span>
                                <i />
                            </div>
                        </div>
                    </div>
                </article>
                <SkillsCard copy={copy} />
                <MobileCard copy={copy} />
            </div>
            <p className="usage-study-note">
                <Link href={localizePath('/docs/cli-reference', locale)}>CLI</Link> ·{' '}
                <Link href={localizePath('/docs/reference', locale)}>HTTP API</Link> ·{' '}
                <Link href={localizePath('/docs/mcp', locale)}>MCP</Link> ·{' '}
                <Link href={localizePath('/docs/n8n', locale)}>n8n</Link> ·{' '}
                <a href="https://github.com/postdot/postdot/tree/main/skills">Agent skills</a>
                <br />
                {copy.note.mobilePlanned}
            </p>
        </section>
    )
}

function SkillsCard({ copy }: { copy: SiteCopy['usage'] }) {
    const [ref, state, hover] = useRevealState(0.7)
    return (
        <article ref={ref} className="usage-skills usage-small" data-state={state} {...hover}>
            <div className="usage-small-heading">
                <span className="usage-status" data-status="available">
                    {copy.available}
                </span>
                <h3>{copy.skills.title}</h3>
                <p>{copy.skills.description}</p>
            </div>
            <div className="usage-skill-deck" aria-hidden="true">
                <div className="usage-skill-sheet usage-skill-sheet-back">
                    <span>{copy.skills.review}</span>
                    <i />
                    <i />
                    <i />
                </div>
                <div className="usage-skill-sheet usage-skill-sheet-middle">
                    <span>{copy.skills.schedule}</span>
                    <i />
                    <i />
                    <i />
                </div>
                <div className="usage-skill-sheet usage-skill-sheet-front">
                    <span>SKILL.md</span>
                    <strong>
                        {copy.skills.publishFirst}
                        <br />
                        {copy.skills.publishSecond}
                    </strong>
                    <div>
                        <i />
                        <i />
                    </div>
                </div>
            </div>
        </article>
    )
}

function MobileCard({ copy }: { copy: SiteCopy['usage'] }) {
    const [ref, state, hover] = useRevealState(0.7)
    return (
        <article ref={ref} className="usage-mobile usage-small" data-state={state} {...hover}>
            <div className="usage-small-heading">
                <span className="usage-status" data-status="future">
                    {copy.future}
                </span>
                <h3>{copy.mobile.title}</h3>
                <p>{copy.mobile.description}</p>
            </div>
            <div className="usage-phone" aria-hidden="true">
                <span className="usage-phone-camera" />
                <PostdotLogo />
                <span className="usage-phone-home" />
            </div>
        </article>
    )
}
