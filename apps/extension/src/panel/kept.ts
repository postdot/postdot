import { useEffect, useState } from 'react'

/** What the worker keeps under a name, as it changes. Undefined until it is read. */
export function useKept<Value>(
    key: string,
    area: 'session' | 'local' = 'session'
): Value | null | undefined {
    const [value, setValue] = useState<Value | null>()
    useEffect(() => {
        void chrome.storage[area]
            .get<Record<string, Value>>(key)
            .then(stored => setValue(stored[key] ?? null))
        const follow = (changes: Record<string, chrome.storage.StorageChange>, changed: string) => {
            const change = changes[key]
            if (changed === area && change !== undefined)
                setValue((change.newValue as Value | undefined) ?? null)
        }
        chrome.storage.onChanged.addListener(follow)
        return () => chrome.storage.onChanged.removeListener(follow)
    }, [key, area])
    return value
}
