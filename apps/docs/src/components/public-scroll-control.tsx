import { Button } from '@postdot/ui/components/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@postdot/ui/components/tooltip'
import { ArrowUpIcon } from '@solar-icons/react/linear/arrow-up'
import { useEffect, useRef, useState } from 'react'

import { useReducedMotion } from '../lib/use-reduced-motion'

export function PublicScrollControl() {
    const [visible, setVisible] = useState(false)
    const reduced = useReducedMotion()
    const trackRef = useRef<HTMLSpanElement>(null)
    useEffect(() => {
        const update = () => {
            const max = document.documentElement.scrollHeight - window.innerHeight
            const progress = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0
            if (trackRef.current !== null) trackRef.current.style.height = `${progress * 100}%`
            setVisible(window.scrollY > 480)
        }
        update()
        window.addEventListener('scroll', update, { passive: true })
        window.addEventListener('resize', update)
        return () => {
            window.removeEventListener('scroll', update)
            window.removeEventListener('resize', update)
        }
    }, [])
    if (!visible) return null
    return (
        <div className="home-scroll-control" style={{ pointerEvents: visible ? 'auto' : 'none' }}>
            <Tooltip>
                <TooltipTrigger
                    render={
                        <Button
                            variant="ghost"
                            aria-label="Back to top"
                            tabIndex={visible ? 0 : -1}
                            className="home-scroll-button"
                            onClick={() =>
                                window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
                            }
                        />
                    }>
                    <ArrowUpIcon size={19} aria-hidden="true" />
                    <span className="home-reading-track" aria-hidden="true">
                        <span ref={trackRef} />
                    </span>
                </TooltipTrigger>
                <TooltipContent className="home-theme-tooltip">Back to top</TooltipContent>
            </Tooltip>
        </div>
    )
}
