import { useEffect, useRef, useState } from 'react'

import type { SiteCopy } from '@/lib/site-copy/types'

import { useReducedMotion } from '../lib/use-reduced-motion'

import './public-product.css'
import { ThemedPictureImage } from './product-image'

const views = ['compose', 'queue', 'calendar'] as const

type PictureTheme = 'media' | 'dark' | 'light'

export function PublicProduct({ copy }: { copy: SiteCopy['product'] }) {
    const scene = useRef<HTMLDivElement>(null)
    const [active, setActive] = useState(0)
    const [revealed, setRevealed] = useState(false)
    const [manual, setManual] = useState(false)
    const [theme, setTheme] = useState<PictureTheme>('media')
    const reduced = useReducedMotion()
    useEffect(() => {
        const query = window.matchMedia(
            '(max-width: 900px), (max-height: 699px), (prefers-reduced-motion: reduce)'
        )
        const update = () => setManual(query.matches)
        update()
        query.addEventListener('change', update)
        return () => query.removeEventListener('change', update)
    }, [])
    useEffect(() => {
        // The picture follows the system scheme; a stored theme choice that
        // disagrees with it forces the matching capture instead.
        const scheme = window.matchMedia('(prefers-color-scheme: dark)')
        const sync = () => {
            const dark = document.documentElement.classList.contains('dark')
            setTheme(dark === scheme.matches ? 'media' : dark ? 'dark' : 'light')
        }
        sync()
        const observer = new MutationObserver(sync)
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
        scheme.addEventListener('change', sync)
        return () => {
            observer.disconnect()
            scheme.removeEventListener('change', sync)
        }
    }, [])
    useEffect(() => {
        if (manual || reduced) return
        const node = scene.current
        if (node === null) return
        let frame = 0
        const update = () => {
            frame = 0
            const rect = node.getBoundingClientRect()
            const span = rect.height - window.innerHeight
            const progress =
                span > 0 ? Math.min(1, Math.max(0, -rect.top / span)) : rect.top <= 0 ? 1 : 0
            setRevealed(progress > 0.06)
            setActive(progress < 0.38 ? 0 : progress < 0.7 ? 1 : 2)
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
    }, [manual, reduced])

    return (
        <div
            ref={scene}
            id="studio-tour"
            role="region"
            className="home-product-scene home-studio-tour"
            aria-label={copy.ariaLabel}>
            <div className="home-tour-sticky" data-revealed={revealed}>
                <div className="home-tour-slides">
                    {views.map((view, index) => (
                        <figure
                            id={`studio-view-${view}`}
                            key={view}
                            className="home-tour-slide"
                            data-active={active === index}
                            data-position={index < active ? 'before' : 'after'}
                            aria-hidden={manual || reduced ? undefined : active !== index}>
                            <figcaption className="home-tour-caption">
                                <h2>{copy.views[view].label}</h2>
                                <p>{copy.views[view].description}</p>
                            </figcaption>
                            <div className="home-tour-images home-product-window">
                                <ThemedPictureImage
                                    className="home-shot"
                                    name={view}
                                    theme={theme}
                                    alt={`${copy.views[view].alt}${copy.exampleSuffix}`}
                                    width="1440"
                                    height="1000"
                                    loading={index === 0 ? 'eager' : 'lazy'}
                                    fetchPriority={index === 0 ? 'high' : 'low'}
                                    decoding="async"
                                    draggable={false}
                                />
                            </div>
                        </figure>
                    ))}
                </div>
            </div>
        </div>
    )
}
