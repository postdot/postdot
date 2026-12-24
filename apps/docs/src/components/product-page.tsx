import { CheckCircleIcon } from '@solar-icons/react/bold/check-circle'
import { MicrophoneIcon } from '@solar-icons/react/bold/microphone'
import { useEffect, useRef, type ReactNode } from 'react'
import Bluesky from '~icons/logos/bluesky'
import LinkedIn from '~icons/logos/linkedin-icon'
import Mastodon from '~icons/logos/mastodon-icon'

import { type DocsLanguage, localizePath } from '@/lib/i18n'
import { useSiteCopy } from '@/lib/site-copy'
import { useReducedMotion } from '@/lib/use-reduced-motion'

import { ThemedProductImage } from './product-image'
import { PublicClosing } from './public-closing'
import { PublicEntrance } from './public-entrance'
import { PublicFooter } from './public-footer'
import { PublicHeader } from './public-header'
import { PublicMaterial } from './public-material'
import { Link } from './site-link'

import './public-home.css'
import './product-page.css'

/**
 * A page that shows one part of the product. The words are the MDX of the page, so that its
 * Markdown twin, the search and the feeds read them like any other; the pictures are real
 * captures and designs drawn by Postdot.
 */
export function ProductPage({
    title,
    intro,
    guide,
    locale,
    children,
}: {
    readonly title: string
    readonly intro: string
    /** The page of the documentation that explains how. */
    readonly guide: string
    readonly locale: DocsLanguage
    readonly children: ReactNode
}) {
    const copy = useSiteCopy(locale)
    return (
        <div className="public-home">
            <PublicHeader />
            <main id="main-content" tabIndex={-1}>
                <article className="product-page">
                    <header className="home-hero product-hero">
                        <PublicMaterial blendBottom edge={0.22} />
                        <div className="home-intro">
                            <h1>{title}</h1>
                            <p className="home-intro-copy">{intro}</p>
                            <div className="home-actions">
                                <Link
                                    href={localizePath('/docs/installation', locale)}
                                    className="home-action">
                                    {copy.hero.primaryCta}
                                </Link>
                                <Link
                                    href={localizePath(guide, locale)}
                                    className="home-action home-action-secondary">
                                    {copy.hero.secondaryCta}
                                </Link>
                            </div>
                        </div>
                    </header>
                    <div className="product-body">{children}</div>
                </article>
                <PublicClosing copy={copy} locale={locale} />
            </main>
            <PublicFooter />
        </div>
    )
}

/** One idea: its words, then what shows it. `beside` puts them side by side. */
export function Chapter({
    beside = false,
    children,
}: {
    readonly beside?: boolean
    readonly children: ReactNode
}) {
    return (
        <section className={beside ? 'product-chapter product-beside' : 'product-chapter'}>
            {children}
        </section>
    )
}

/** What a chapter shows. */
export function Show({ children }: { readonly children: ReactNode }) {
    return <PublicEntrance className="product-show">{children}</PublicEntrance>
}

/** A capture of Studio, in the theme of the reader. */
export function Shot({ name, alt }: { readonly name: string; readonly alt: string }) {
    return (
        <Show>
            <div className="home-product-window product-shot">
                <ThemedProductImage name={name} alt={alt} />
            </div>
        </Show>
    )
}

/** The designs of the demo, as Postdot draws them. */
export function Designs({ alt }: { readonly alt: string }) {
    return (
        <Show>
            <div className="product-designs" role="img" aria-label={alt}>
                {['design-quote-of-the-week', 'design-reading-evening'].map(name => (
                    <img key={name} src={`/product/${name}.webp`} alt="" loading="lazy" />
                ))}
            </div>
        </Show>
    )
}

/**
 * The poster of the demo, taken apart into its layers and put together again as the reader
 * scrolls. Without motion it stays apart, which is the point of the picture.
 */
export function PosterLayers({ alt }: { readonly alt: string }) {
    const stage = useRef<HTMLDivElement>(null)
    const reduced = useReducedMotion()
    useEffect(() => {
        const node = stage.current
        if (node === null || reduced) return
        let frame = 0
        const update = () => {
            frame = 0
            const { top, height } = node.getBoundingClientRect()
            // Apart while it enters, whole once its middle passes the middle of the window.
            const middle = (top + height / 2) / window.innerHeight
            const apart = Math.min(1, Math.max(0, (middle - 0.42) / 0.38))
            node.style.setProperty('--apart', apart.toFixed(3))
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
            node.style.removeProperty('--apart')
        }
    }, [reduced])
    return (
        <div className="product-poster" ref={stage} role="img" aria-label={alt}>
            <div className="product-poster-stack">
                {[1, 2, 3, 4, 5].map(layer => (
                    <img
                        key={layer}
                        src={`/product/design-tide-tables-read-slowly-${layer}.webp`}
                        alt=""
                        width="800"
                        height="1000"
                        style={{ '--layer': layer - 1 } as React.CSSProperties}
                    />
                ))}
            </div>
        </div>
    )
}

const drawn = (name: string, width: number, height: number) => (
    <img
        src={`/product/feature-${name}.webp`}
        alt=""
        width={width}
        height={height}
        loading="lazy"
    />
)

/** Seven days, what was planned on them, and where the Assistant would move it. */
function Week() {
    return (
        <div className="feature-week">
            {[12, 13, 14, 15, 16, 17, 18].map((day, at) => (
                <span key={day} className={at === 1 ? 'was' : at === 4 ? 'now' : undefined}>
                    {day}
                    {at === 4 ? <CheckCircleIcon size={30} /> : null}
                </span>
            ))}
        </div>
    )
}

/** One announcement in three lengths, in the language of the demo as every capture is. */
function Drafts() {
    return (
        <div className="feature-drafts" lang="en" dir="ltr">
            <div>
                <Bluesky width={24} height={24} />
                <p>Reading evening, Thursday at 19:00. Bring your own tide table.</p>
            </div>
            <div>
                <LinkedIn width={24} height={24} />
                <p>
                    Forty years of one gauge, read aloud. Join us on Thursday 15 March for an
                    evening with the keepers who wrote it all down.
                </p>
                <img src="/product/design-reading-evening.webp" alt="" loading="lazy" />
            </div>
            <div>
                <Mastodon width={24} height={24} />
                <p>
                    Thursday, 19:00: we read the tide tables out loud. Slowly, of course.{' '}
                    <b>#tides #reading</b>
                </p>
            </div>
        </div>
    )
}

/** The pictures of the capabilities. They carry no words: those are in the page. */
const FEATURE_ART: Readonly<Record<string, () => ReactNode>> = {
    filters: () => drawn('filters', 1000, 600),
    fonts: () => drawn('fonts', 1000, 833),
    drawing: () => drawn('drawing', 1000, 1000),
    effects: () => drawn('effects', 1000, 833),
    crop: () => (
        <div className="feature-crop">
            <img src="/photos/heron.webp" alt="" width="720" height="480" loading="lazy" />
            <span />
        </div>
    ),
    colors: () => (
        <div className="feature-colors">
            <img src="/photos/low-tide.webp" alt="" width="960" height="640" loading="lazy" />
            <span className="feature-loupe" />
            <div>
                {['#f0a03c', '#d4553a', '#6d5a78', '#b9a58c', '#2e3440'].map(color => (
                    <i key={color} style={{ background: color }} />
                ))}
            </div>
        </div>
    ),
    formats: () => (
        <div className="feature-formats">
            {drawn('story', 563, 1000)}
            {drawn('square', 1000, 1000)}
            {drawn('wide', 1000, 563)}
        </div>
    ),
    drafts: () => <Drafts />,
    planning: () => <Week />,
    results: () => (
        <div className="feature-bars">
            {[38, 52, 44, 96, 61, 30, 47].map((height, at) => (
                <span key={at} style={{ height: `${height}%` }} />
            ))}
        </div>
    ),
    redesign: () => (
        <div className="feature-redesign">
            <img src="/product/design-reading-evening.webp" alt="" loading="lazy" />
            {drawn('evening-green', 800, 1000)}
        </div>
    ),
    dictation: () => (
        <div className="feature-voice">
            <MicrophoneIcon size={30} />
            {[
                22, 46, 78, 40, 64, 100, 58, 84, 36, 70, 48, 88, 30, 54, 72, 42, 94, 60, 34, 50, 18,
            ].map((height, at) => (
                <span key={at} style={{ height: `${height}%` }} />
            ))}
        </div>
    ),
    memory: () => (
        <div className="feature-note" lang="en" dir="ltr">
            <p>The gauge does not care what we hoped the water would do.</p>
            <b>Field Notes</b>
        </div>
    ),
    // Five weeks of a month, a mark on every Monday.
    automation: () => (
        <div className="feature-month">
            {Array.from({ length: 35 }, (_, at) => (
                <span key={at} />
            ))}
        </div>
    ),
}

/** What this part of the product can do, a picture for each. */
export function Features({ children }: { readonly children: ReactNode }) {
    return <div className="product-features">{children}</div>
}

/** One capability. A quote in it is what one would ask the Assistant. */
export function Feature({
    art,
    size = 'third',
    children,
}: {
    readonly art: string
    readonly size?: 'wide' | 'narrow' | 'third'
    readonly children: ReactNode
}) {
    return (
        <article className={`product-feature product-feature-${size}`}>
            <div className={`feature-art feature-art-${art}`} aria-hidden="true">
                {FEATURE_ART[art]?.()}
            </div>
            {children}
        </article>
    )
}

export const productComponents = {
    Chapter,
    Designs,
    Feature,
    Features,
    PosterLayers,
    Shot,
    Show,
}
