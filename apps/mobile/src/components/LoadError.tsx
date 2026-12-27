import { isTimeoutError } from '../lib/api'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import type { CachedQuery } from '../lib/use-query'
import { ErrorBanner } from './ui'

/** Why something could not be read: nobody answered, or the server did and said no. */
export function LoadError({
    query,
}: {
    readonly query: Pick<CachedQuery<unknown>, 'error' | 'refresh'>
}) {
    const { say, t } = useApp()
    return (
        <ErrorBanner
            message={
                isTimeoutError(query.error) ? t('request_timeout') : say(refusalWord(query.error))
            }
            onRetry={() => void query.refresh()}
        />
    )
}
