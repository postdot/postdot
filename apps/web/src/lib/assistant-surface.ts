import { createContext, useContext } from 'react'

/** The design open beside the conversation, in the image editor. */
export interface OpenDesign {
    /** Null until it is saved for the first time. */
    readonly id: string | null
    /** Saves what is on the page and says which design it is, or null when it could not. */
    readonly keep: () => Promise<string | null>
}

const InsideAssistant = createContext<{ readonly openDesign: OpenDesign | undefined } | null>(null)

/** Around the conversation, for what it shows and for what can also be opened from inside it. */
export const InsideAssistantProvider = InsideAssistant.Provider
export const useInsideAssistant = () => useContext(InsideAssistant)
