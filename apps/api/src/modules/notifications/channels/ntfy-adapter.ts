import { DomainInvariantError } from '@postdot/core'

import { classifyHttpOutcome, type PersonalChannelAdapter } from './adapter'

export const defaultNtfyServerUrl = 'https://ntfy.sh'

/** A refusal that names the ntfy field carrying the mistake, so Studio can put it there. */
function topicRefusal(message: string): DomainInvariantError {
    return new DomainInvariantError('invalid_input', message, { field: 'topic' })
}

function serverUrlRefusal(message: string): DomainInvariantError {
    return new DomainInvariantError('invalid_input', message, { field: 'serverUrl' })
}

export function normalizeNtfyConfiguration(configuration: Readonly<Record<string, string>>): {
    readonly serverUrl: string
    readonly topic: string
} {
    const topic = (configuration.topic ?? '').trim()
    if (topic.length === 0) throw topicRefusal('The ntfy topic is required')
    if (/[\s/\\]/.test(topic) || [...topic].some(char => char.charCodeAt(0) < 0x20)) {
        throw topicRefusal('ntfy topic must not contain spaces, slashes or control characters')
    }
    const serverUrlRaw = (configuration.serverUrl ?? '').trim() || defaultNtfyServerUrl
    let url: URL
    try {
        url = new URL(serverUrlRaw)
    } catch {
        throw serverUrlRefusal('ntfy server URL is not a valid URL')
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw serverUrlRefusal('ntfy server URL must use HTTP or HTTPS')
    }
    if (url.username.length > 0 || url.password.length > 0) {
        throw serverUrlRefusal('ntfy server URL must not contain credentials')
    }
    if (
        (url.pathname !== '/' && url.pathname !== '') ||
        url.search.length > 0 ||
        url.hash.length > 0
    ) {
        throw serverUrlRefusal('ntfy server URL must contain only an origin')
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
