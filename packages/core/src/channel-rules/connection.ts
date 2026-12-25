import { isWebhookMode, type CustomHttpAuthentication } from '../channel-transport'
import { builderRecord } from './content'

/** The ways an endpoint can check who calls it, given the request these rules send to it. */
export function customHttpAuthenticationKinds(
    execution: unknown
): readonly CustomHttpAuthentication['kind'][] {
    if (!builderRecord(execution) || execution.kind !== 'declarative_http') return []
    if (typeof execution.mode === 'string' && isWebhookMode(execution.mode))
        return ['none', 'bearer', 'header']
    if (execution.mode !== 'mapped_http' || !builderRecord(execution.request)) return []
    const path = execution.request.path
    if (!Array.isArray(path)) return []
    const secrets = path.filter(
        segment => builderRecord(segment) && segment.kind === 'secret'
    ).length
    return secrets === 1 ? ['path'] : secrets === 0 ? ['none', 'bearer', 'header'] : []
}
