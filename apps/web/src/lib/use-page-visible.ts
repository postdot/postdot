import { useEffect, useState } from 'react'

/** Whether the tab is in sight; optional hideDelayMs lets a quick glance stay connected. */
export function usePageVisible(hideDelayMs = 3_000) {
    const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
    useEffect(() => {
        let leaving: ReturnType<typeof setTimeout> | undefined
        const update = () => {
            clearTimeout(leaving)
            if (document.visibilityState === 'visible') setVisible(true)
            else if (hideDelayMs <= 0) setVisible(false)
            else leaving = setTimeout(() => setVisible(false), hideDelayMs)
        }
        document.addEventListener('visibilitychange', update)
        return () => {
            clearTimeout(leaving)
            document.removeEventListener('visibilitychange', update)
        }
    }, [hideDelayMs])
    return visible
}
