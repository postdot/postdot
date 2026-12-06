import { useLocation } from '@tanstack/react-router'
import { useEffect } from 'react'

const settleTimeout = 10_000
const highlightDuration = 1_800

/**
 * Brings a settings section named by the URL fragment into view once it renders, moves
 * focus to its heading and marks it briefly (`data-arrived`), so a search result or a
 * shared link lands on the exact section. Sections load their data after the page, so
 * the heading may appear later than the navigation; arrival waits for it.
 */
export function useSectionArrival() {
    const hash = useLocation({ select: location => location.hash })
    // A new key per navigation, so choosing the same section again highlights it again.
    const key = useLocation({ select: location => location.state.__TSR_key })

    useEffect(() => {
        if (!hash) return
        let highlight: number | undefined
        let arrived: HTMLElement | null = null
        const arrive = () => {
            const heading = document.getElementById(hash)
            if (heading === null) return false
            const section = heading.closest<HTMLElement>('[data-settings-section]')
            if (section === null) return true
            const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
            section.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' })
            if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1
            heading.focus({ preventScroll: true })
            delete section.dataset.arrived
            // Restart the highlight when the same section is chosen twice in a row.
            void section.offsetWidth
            section.dataset.arrived = 'true'
            arrived = section
            highlight = window.setTimeout(() => delete section.dataset.arrived, highlightDuration)
            return true
        }
        const settle = () => {
            window.clearTimeout(highlight)
            if (arrived !== null) delete arrived.dataset.arrived
        }
        if (arrive()) return settle
        const observer = new MutationObserver(() => {
            if (arrive()) observer.disconnect()
        })
        observer.observe(document.body, { childList: true, subtree: true })
        const giveUp = window.setTimeout(() => observer.disconnect(), settleTimeout)
        return () => {
            observer.disconnect()
            window.clearTimeout(giveUp)
            settle()
        }
    }, [hash, key])
}
