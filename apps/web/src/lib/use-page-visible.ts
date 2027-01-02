import { useEffect, useState } from 'react'

/** Whether the tab is in sight; a glance at another tab costs nothing. */
export function usePageVisible() {
    const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
    useEffect(() => {
        let leaving: ReturnType<typeof setTimeout> | undefined
        const update = () => {
            clearTimeout(leaving)
            if (document.visibilityState === 'visible') setVisible(true)
            else leaving = setTimeout(() => setVisible(false), 3_000)
        }
        document.addEventListener('visibilitychange', update)
        return () => {
            clearTimeout(leaving)
            document.removeEventListener('visibilitychange', update)
        }
    }, [])
    return visible
}
