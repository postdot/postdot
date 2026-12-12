// Kept apart from the passkey settings component so the sign-in page loads no settings UI.

export function passkeysSupported(): boolean {
    return typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function'
}

/**
 * No authenticator answered: the device has no fingerprint, face, screen lock
 * or security key the browser can use. Named so the person is told to connect
 * one instead of a generic failure. The ceremony library wraps the browser's
 * own error as its cause, so the whole chain is checked.
 */
export function isPasskeyUnavailable(error: unknown): boolean {
    let current: unknown = error
    for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
        if (
            current.name === 'NotSupportedError' ||
            /no available authenticator|no authenticator|not supported/iu.test(current.message)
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
