import { DomainInvariantError, requireNonBlank } from '@postdot/core'

import { classifyHttpOutcome, type PersonalChannelAdapter } from './adapter'

export const defaultNtfyServerUrl = 'https://ntfy.sh'

export function normalizeNtfyConfiguration(configuration: Readonly<Record<string, string>>): {
    readonly serverUrl: string
    readonly topic: string
} {
    const topic = requireNonBlank(configuration.topic ?? '', 'ntfy topic')
    if (/[\s/\\]/.test(topic) || [...topic].some(char => char.charCodeAt(0) < 0x20)) {
        throw new DomainInvariantError(
            'invalid_input',
            'ntfy topic must not contain spaces, slashes or control characters'
        )
    }
    const serverUrlRaw = (configuration.serverUrl ?? '').trim() || defaultNtfyServerUrl
    let url: URL
    try {
        url = new URL(serverUrlRaw)
    } catch {
        throw new DomainInvariantError('invalid_input', 'ntfy server URL is not a valid URL')
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new DomainInvariantError('invalid_input', 'ntfy server URL must use HTTP or HTTPS')
    }
    if (url.username.length > 0 || url.password.length > 0) {
        throw new DomainInvariantError(
            'invalid_input',
            'ntfy server URL must not contain credentials'
        )
    }
    if (
        (url.pathname !== '/' && url.pathname !== '') ||
        url.search.length > 0 ||
        url.hash.length > 0
    ) {
        throw new DomainInvariantError(
            'invalid_input',
            'ntfy server URL must contain only an origin'
        )
    }
    return { serverUrl: url.origin, topic }
}

export function createNtfyChannelAdapter(): PersonalChannelAdapter {
    return {
        id: 'ntfy',
        secretRequired: false,
        testHint: 'Check the server URL, topic and access token.',
        validateConfiguration(configuration) {
            return { ...normalizeNtfyConfiguration(configuration) }
        },
        secretScope(configuration) {
            return normalizeNtfyConfiguration(configuration).serverUrl
        },
        async send({ configuration, secret, message, http }) {
            const { serverUrl, topic } = normalizeNtfyConfiguration(configuration)
            const priority =
                message.severity === 'error' ? '4' : message.severity === 'warning' ? '3' : '2'
            const result = await http.postText({
                url: `${serverUrl}/${encodeURIComponent(topic)}`,
                origin: serverUrl,
                headers: {
                    Title: message.title,
                    Priority: priority,
                    Click: message.url,
                    ...(secret === null ? {} : { Authorization: `Bearer ${secret}` }),
                },
                body: `${message.body}\n${message.url}`,
                sensitivePath: true,
            })
            if (result.status !== null && result.status >= 200 && result.status <= 299) {
                let externalId: string | undefined
                try {
                    const parsed = JSON.parse(result.body) as { readonly id?: unknown }
                    if (typeof parsed.id === 'string') externalId = parsed.id
                } catch {
                    // The server may answer plain text; the status is the receipt.
                }
                return externalId === undefined
                    ? { type: 'published' }
                    : { type: 'published', externalId }
            }
            return classifyHttpOutcome(result)
        },
    }
}
