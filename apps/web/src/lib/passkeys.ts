// Kept apart from the passkey settings component so the sign-in page loads no settings UI.

export function passkeysSupported(): boolean {
    return typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function'
}

/**
 * The ceremony found no credential at all: the device has no fingerprint,
 * face, screen lock or security key the browser can use. Named so the person
 * is told to connect one instead of a generic failure. Only the absence
 * wording counts: a bare NotSupportedError also covers RP-ID and algorithm
 * mismatches, which keep the generic message. The ceremony library wraps the
 * browser's own error as its cause, so the whole chain is checked.
 */
export function isPasskeyUnavailable(error: unknown): boolean {
    let current: unknown = error
    for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
        if (
            /no (available )?authenticator|authenticator (was )?not (found|available)|could not find (an )?authenticator/iu.test(
                current.message
            )
        ) {
            return true
        }
        current = (current as { cause?: unknown }).cause
    }
    return false
}

/** The browser closed its passkey prompt: the person cancelled or it timed out. */
export function isPasskeyPromptDismissed(error: unknown): boolean {
    return (
        error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError')
    )
}
