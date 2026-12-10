/* cspell:ignore baprs */
/**
 * Turns the redacted diagnostics report into a prompt someone can hand to an agent. The report is
 * already safe on the server; this pass removes anything a person may have pasted into it, so the
 * promise in the dialog ("no password, key, e-mail address, project name or post content") holds
 * for the prompt too.
 */

const patterns: readonly { readonly pattern: RegExp; readonly replacement: string }[] = [
    // Secrets first: a key is never part of a useful report.
    {
        pattern: /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/giu,
        replacement: '<credential removed>',
    },
    {
        pattern:
            /\b(?:whsec|pdk|pd|sk|pk|ghp|gho|ghu|ghs|ghr|xox[baprs]|postdot_pat|postbot_pat)_[A-Za-z0-9_-]{6,}/giu,
        replacement: '<key removed>',
    },
    {
        pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}[A-Za-z0-9_.-]*/gu,
        replacement: '<token removed>',
    },
    {
        pattern:
            /\b(?:password|passwd|secret|token|api[_-]?key|authorization|client[_-]?secret)\s*[:=]\s*\S+/giu,
        replacement: '<credential removed>',
    },
    {
        pattern: /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/gu,
        replacement: '<key removed>',
    },
    // People: addresses and account names appear in messages and hostnames.
    { pattern: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu, replacement: '<address removed>' },
    // Places: links can carry query tokens, and local paths name people and hosts.
    { pattern: /https?:\/\/[^\s]+/giu, replacement: '<link removed>' },
    { pattern: /\bfile:\/\/[^\s]+/giu, replacement: '<path removed>' },
    {
        pattern: /(?:\/(?:home|Users|var|usr|etc|tmp|app|opt|srv|root)\/\S+)/gu,
        replacement: '<path removed>',
    },
    { pattern: /\b[A-Za-z]:\\[^\s]+/gu, replacement: '<path removed>' },
    { pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/gu, replacement: '<address removed>' },
    // Long opaque strings are almost always a credential or a session identifier. A lowercase
    // hexadecimal value of that length is a build digest or revision, which the report exists to
    // share, so it stays.
    {
        pattern: /\b(?![0-9a-f]{32,}\b)[A-Za-z0-9+/_-]{32,}\b/gu,
        replacement: '<value removed>',
    },
]

/** Redacts secrets and personal data that may have reached the report text. */
export function redactDiagnosticsReport(report: string): string {
    let redacted = report
    for (const { pattern, replacement } of patterns) {
        redacted = redacted.replace(pattern, replacement)
    }
    return redacted
}

/**
 * A short prompt for an agent, then the redacted report. The instructions ask before acting in
 * public and name the Postdot skill that explains how to read the report.
 */
export function buildAgentReportPrompt(report: string): string {
    return [
        'Here is my Postdot diagnostics report. Help me fix what it shows.',
        '',
        'How to work with me:',
        '- Read the report, say in one or two sentences what looks wrong, and name the fix that matters first.',
        '- Draft any GitHub issue for my review and ask before you post or send anything.',
        '- Never add post content, project or channel names, e-mail addresses, keys or host addresses to what you write.',
        '- The postdot-troubleshoot skill in the Postdot repository explains how to read these checks.',
        '- Ask me for the output of a command you need; do not guess.',
        '',
        'Report:',
        redactDiagnosticsReport(report).trim(),
        '',
    ].join('\n')
}
