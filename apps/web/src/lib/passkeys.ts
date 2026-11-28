// Kept apart from the passkey settings component so the sign-in page loads no settings UI.

export function passkeysSupported(): boolean {
    return typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function'
}

/** The browser closed its passkey prompt: the person cancelled or it timed out. */
export function isPasskeyPromptDismissed(error: unknown): boolean {
    return (
        error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError')
    )
}
