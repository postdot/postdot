import { router } from 'expo-router'

import type { LibraryAttachment } from './media-library'

/** What the editor opens: media, a picture of the phone, a design, or a blank page to keep. */
export type EditingSource =
    | { readonly kind: 'asset'; readonly assetId: string }
    | {
          readonly kind: 'file'
          readonly uri: string
          readonly fileName: string
          readonly mimeType: string | null
      }
    /** A copy is a new design that begins as this one. */
    | {
          readonly kind: 'design'
          readonly designId: string
          readonly asCopy: boolean
          /** The conversation it was opened from, which goes on beside it. */
          readonly conversationId?: string | null
      }
    | { readonly kind: 'blank' }

/** What the conversation beside a design tells the editor. */
export interface DesignTalk {
    readonly conversationId: string | null
    /** Another value says that the assistant may have saved the design again. */
    readonly changes: string
    readonly working: boolean
}

/** The design open in the editor, for the conversation beside it. */
export interface OpenDesign {
    /** Null until it is saved for the first time. */
    readonly id: string | null
    /** Saves what is on the page and says which design it is, or null when it could not. */
    readonly keep: () => Promise<string | null>
    readonly onTalk: (talk: DesignTalk) => void
}

interface Session {
    readonly source: EditingSource
    readonly finish: (saved: LibraryAttachment | null) => void
}

let session: Session | null = null

/** Opens the editor and answers with the media it saved, or null when it was left. */
export function editImage(source: EditingSource): Promise<LibraryAttachment | null> {
    session?.finish(null)
    return new Promise(resolve => {
        const opened: Session = {
            source,
            finish: saved => {
                if (session === opened) session = null
                resolve(saved)
            },
        }
        session = opened
        router.push('/image-editor')
    })
}

export const currentEditing = (): Session | null => session
