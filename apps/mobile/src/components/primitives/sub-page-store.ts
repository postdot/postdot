import { useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'

import type { ScreenHeader } from '../ScreenHeader'

export interface SubPageContent {
    readonly title: string
    readonly onClose: () => void
    readonly held: boolean
    readonly onBack: (() => void) | null
    /** At the end of the header. */
    readonly action?: ComponentProps<typeof ScreenHeader>['action']
    /** Stays at the bottom while the rest scrolls. */
    readonly footer?: ReactNode
    readonly children: ReactNode
}

/** What each open page shows, from the component that opened it to the route that draws it. */
class SubPages {
    private readonly pages = new Map<string, SubPageContent>()
    private readonly listeners = new Set<() => void>()

    show(id: string, content: SubPageContent): void {
        this.pages.set(id, content)
        this.tell()
    }
    hide(id: string): void {
        if (this.pages.delete(id)) this.tell()
    }
    get(id: string): SubPageContent | undefined {
        return this.pages.get(id)
    }
    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
    }
    private tell(): void {
        for (const listener of this.listeners) listener()
    }
}

export const subPages = new SubPages()

export const useSubPage = (id: string): SubPageContent | undefined =>
    useSyncExternalStore(subPages.subscribe, () => subPages.get(id))
