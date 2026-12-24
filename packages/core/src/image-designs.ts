export const imageDesignNameMaxLength = 120
export const imageDesignLimit = 500
/** The same bound as the document a picture keeps beside its file. */
export const imageDesignDocumentMaxLength = 512_000
/** A thumbnail, as base64: about 60 kB of picture. */
export const imageDesignPreviewMaxLength = 80_000

/** What the image editor keeps to be continued: never something a post can attach. */
export interface ImageDesign {
    readonly id: string
    readonly projectId: string
    readonly name: string
    /** Opening a template opens a copy of it. */
    readonly isTemplate: boolean
    /** Whether its last change can be undone. */
    readonly hasPrevious: boolean
    readonly revision: number
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly updatedByName: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

/** 1 to 120 characters, trimmed. */
export function checkImageDesignName(value: string) {
    const name = value.trim()
    if (name.length === 0) return { ok: false, problem: 'empty' } as const
    if ([...name].length > imageDesignNameMaxLength)
        return { ok: false, problem: 'too_long' } as const
    return { ok: true, name } as const
}
