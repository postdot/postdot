import type { ReactNode } from 'react'
import { View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { isTimeoutError } from '../lib/api'
import { useApp } from '../lib/state'
import type { CachedQuery } from '../lib/use-query'
import { ScreenHeader } from './ScreenHeader'
import { ErrorBanner, LoadingRow } from './ui'

/** A page opened from another one: its title, then what it reads, or why it could not. */
export function Page<T>({
    title,
    onClose,
    action,
    query,
    above,
    children,
}: {
    readonly title: string
    readonly onClose: () => void
    readonly action?: Parameters<typeof ScreenHeader>[0]['action']
    readonly query: Pick<CachedQuery<T>, 'data' | 'error' | 'refresh'>
    /** What stays in place while the page reads, such as a filter. */
    readonly above?: ReactNode
    readonly children: (data: NonNullable<T>) => ReactNode
}) {
    const { t, theme } = useApp()
    const { data, error } = query
    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'left', 'right']}>
            <ScreenHeader
                title={title}
                onBack={onClose}
                {...(action === undefined ? {} : { action })}
            />
            {above}
            {data != null ? (
                children(data)
            ) : (
                <View style={{ padding: 20 }}>
                    {error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <ErrorBanner
                            message={
                                isTimeoutError(error)
                                    ? t('request_timeout')
                                    : t('api_request_failed')
                            }
                            onRetry={() => void query.refresh()}
                        />
                    )}
                </View>
            )}
        </SafeAreaView>
    )
}
