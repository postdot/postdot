import { useEffect, useRef, useState } from 'react'

import { useReducedMotion } from '../lib/use-reduced-motion'

import './public-product.css'
import { ProductImage } from './product-image'

const views = [
    {
        name: 'compose',
        label: 'Prepare your next publication.',
        description: 'Prepare one post. Adapt each destination.',
        alt: 'Postdot Studio composing a post with destination previews',
    },
    {
        name: 'queue',
        label: 'Know what is going out.',
        description: 'Follow what is ready, scheduled or needs attention.',
        alt: 'Postdot publication queue with destination states and scheduled times',
    },
    {
        name: 'calendar',
        label: 'Make room for what comes next.',
        description: 'See your publications across the week ahead.',
        alt: 'Postdot publication calendar showing the publishing schedule',
    },
] as const

export function PublicProduct() {
    const scene = useRef<HTMLDivElement>(null)
    const [active, setActive] = useState(0)
    const [revealed, setRevealed] = useState(false)
    const [manual, setManual] = useState(false)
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
            aria-label="Explore three views of Postdot Studio">
            <div className="home-tour-sticky" data-revealed={revealed}>
                <div className="home-tour-slides">
                    {views.map((view, index) => (
                        <figure
                            id={`studio-view-${view.name}`}
                            key={view.name}
                            className="home-tour-slide"
                            data-active={active === index}
                            data-position={index < active ? 'before' : 'after'}
                            aria-hidden={manual || reduced ? undefined : active !== index}>
                            <figcaption className="home-tour-caption">
                                <h2>{view.label}</h2>
                                <p>{view.description}</p>
                            </figcaption>
                            <div className="home-tour-images home-product-window">
                                <ProductImage
                                    className="home-shot home-shot-light"
                                    name={`${view.name}-light`}
                                    alt={`${view.alt}, using an example project`}
                                    width="1440"
                                    height="1000"
                                    loading={index === 0 ? 'eager' : 'lazy'}
                                    fetchPriority={index === 0 ? 'high' : 'low'}
                                    decoding="async"
                                    draggable={false}
                                />
                                <ProductImage
                                    className="home-shot home-shot-dark"
                                    name={`${view.name}-dark`}
                                    alt={`${view.alt} in dark mode, using an example project`}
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
