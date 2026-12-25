import { CheckIcon } from '@solar-icons/react/linear/check'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { useEffect, useRef, useState, type CSSProperties } from 'react'

import { type DocsLanguage, isRtlLocale, localizePath } from '@/lib/i18n'
import type { SiteCopy } from '@/lib/site-copy/types'
import { useReducedMotion } from '@/lib/use-reduced-motion'

import { runLogoScene } from './logo-scene'
import { Link } from './site-link'

import './public-closing.css'

/** Said in English on purpose: it is an instruction for an agent, and it works as it stands. */
const agentPrompt = 'Install Postdot on this server. Follow https://postdot.app/docs/installation'

/** The room a line takes, in Latin letters: marks take none, other scripts are wider. */
function roomOf(line: string): number {
    return [...line].reduce((room, letter) => {
        if (/\p{M}/u.test(letter)) return room
        if (/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/u.test(letter)) return room + 2
        return room + (/[\u0600-\u0eff]/u.test(letter) ? 1.2 : 1)
    }, 0)
}

/** The logo in volume. The still picture is there first, and stays where nothing may move. */
function LogoScene({ rightToLeft }: { readonly rightToLeft: boolean }) {
    const view = useRef<HTMLDivElement>(null)
    const canvas = useRef<HTMLCanvasElement>(null)
    const [alive, setAlive] = useState(false)
    const still = useReducedMotion()
    const side = rightToLeft ? '-rtl' : ''
    useEffect(() => {
        if (still || !view.current || !canvas.current) return
        const end = runLogoScene({
            panel: view.current,
            canvas: canvas.current,
            onStart: () => setAlive(true),
            onStop: () => setAlive(false),
        })
        return () => {
            end()
            setAlive(false)
        }
    }, [still])
    return (
        <div ref={view} className="closing-view" aria-hidden="true">
            {['wide', 'tall'].map(shape => (
                <picture key={shape} className={`closing-still closing-still-${shape}`}>
                    <source srcSet={`/closing/${shape}${side}.avif`} type="image/avif" />
                    <img
                        src={`/closing/${shape}${side}.webp`}
                        alt=""
                        loading="lazy"
                        decoding="async"
                    />
                </picture>
            ))}
            {still ? null : <canvas ref={canvas} data-alive={alive} />}
        </div>
    )
}

/** The end of the page says one thing: what you write stays with you, on a server of your own. */
export function PublicClosing({
    copy,
    locale,
}: {
    readonly copy: SiteCopy
    readonly locale: DocsLanguage
}) {
    const [copied, setCopied] = useState(false)
    useEffect(() => {
        if (!copied) return
        const timer = setTimeout(() => setCopied(false), 2_000)
        return () => clearTimeout(timer)
    }, [copied])
    const [first, second] = copy.closing.heading
    const room = Math.max(12, roomOf(first), roomOf(second))
    return (
        <section className="closing" aria-labelledby="closing-title">
            <div className="closing-panel">
                <LogoScene rightToLeft={isRtlLocale(locale)} />
                <div className="closing-copy" style={{ '--room': room } as CSSProperties}>
                    <h2 id="closing-title">
                        <span>{first}</span> <span>{second}</span>
                    </h2>
                    <div className="closing-actions">
                        <Link
                            href={localizePath('/docs/installation', locale)}
                            className="closing-primary">
                            {copy.closing.cta}
                        </Link>
                        <button
                            type="button"
                            title={agentPrompt}
                            onClick={() => {
                                void navigator.clipboard?.writeText(agentPrompt).then(
                                    () => setCopied(true),
                                    () => {}
                                )
                            }}>
                            {copied ? (
                                <CheckIcon size={18} aria-hidden="true" />
                            ) : (
                                <CopyIcon size={18} aria-hidden="true" />
                            )}
                            <span aria-live="polite">
                                {copied ? copy.closing.copied : copy.closing.agentLabel}
                            </span>
                        </button>
                    </div>
                </div>
            </div>
        </section>
    )
}
