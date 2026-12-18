export const signatureMaxLength = 280
export const projectSignatureLimit = 10

/** A short reusable text block, such as hashtags or a sign-off. */
export interface ProjectSignature {
    readonly id: string
    readonly projectId: string
    readonly text: string
    /** At most one signature per project carries the default. */
    readonly isDefault: boolean
    readonly createdBy: string | null
    readonly createdByName: string | null
    readonly updatedBy: string | null
    readonly updatedByName: string | null
    readonly revision: number
    readonly createdAt: number
    readonly updatedAt: number
}

/** 1 to 280 characters, kept as written; only a blank text is refused. */
export function checkSignatureText(value: string) {
    if (value.trim().length === 0) return { ok: false, problem: 'empty' } as const
    if ([...value].length > signatureMaxLength) return { ok: false, problem: 'too_long' } as const
    return { ok: true, text: value } as const
}
