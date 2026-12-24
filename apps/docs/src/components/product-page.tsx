import { useEffect, useRef, type ReactNode } from 'react'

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
                        <PublicMaterial blendBottom />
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

export const productComponents = { Chapter, Designs, PosterLayers, Shot, Show }
