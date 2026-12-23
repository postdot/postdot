import { router } from 'expo-router'

import type { LibraryAttachment } from './media-library'

/** What the editor opens: media of the project, a picture of the phone, or a blank page. */
export type EditingSource =
    | { readonly kind: 'asset'; readonly assetId: string }
    | {
          readonly kind: 'file'
          readonly uri: string
          readonly fileName: string
          readonly mimeType: string | null
      }
    | { readonly kind: 'blank' }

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
