import { customHttpAuthenticationKinds } from '@postdot/core/channel-rules'
import { useState } from 'react'
import { View } from 'react-native'

import {
    connectHttp,
    httpConnection,
    type HttpAuthenticationKind,
    type TypedHttpConnection,
} from '../../lib/channel-connect'
import { readRules } from '../../lib/channel-rules'
import { invalidateProjectQueries, queryKeys } from '../../lib/query-cache'
import { refusalWord } from '../../lib/refusals'
import { useApp } from '../../lib/state'
import { studioKey } from '../../lib/studio-messages'
import { useCachedQuery } from '../../lib/use-query'
import { PasswordField } from '../account/PasswordField'
import { useSending } from '../FormBody'
import { ActionButton } from '../primitives/ActionButton'
import { GroupedSection } from '../primitives/GroupedSection'
import { MenuRow } from '../primitives/MenuRow'
import { TextField } from '../primitives/TextField'
import { ErrorBanner, LoadingRow, MutedText } from '../ui'

const kindWords = {
    none: studioKey('provider_no_authentication'),
    bearer: studioKey('provider_bearer_token'),
    header: studioKey('provider_custom_header'),
    path: studioKey('provider_path_authentication'),
} as const

/** Connects a channel to an endpoint of one's own: its address, and how it knows Postdot. */
export function HttpConnectPanel({
    channelId,
    onConnected,
}: {
    readonly channelId: string
    readonly onConnected: () => void
}) {
    const { say, client, projectId } = useApp()
    const rules = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.channelRules(projectId, channelId),
        () => readRules(client!, projectId!, channelId)
    )
    const [typed, setTyped] = useState<TypedHttpConnection>({
        endpointUrl: '',
        kind: 'none',
        headerName: '',
        externalAccountName: '',
        secret: '',
    })
    const [checked, setChecked] = useState(false)
    const { busy, error, setError, send } = useSending(caught => say(refusalWord(caught)))

    if (rules.data === undefined)
        return rules.error === null ? (
            <LoadingRow label={say('common_loading')} />
        ) : (
            <ErrorBanner
                message={say(refusalWord(rules.error))}
                onRetry={() => void rules.refresh()}
            />
        )
    const kinds = customHttpAuthenticationKinds(rules.data.active.execution)
    const kind = kinds.includes(typed.kind) ? typed.kind : kinds[0]
    if (kind === undefined) return <ErrorBanner message={say('profile_definition_invalid')} />

    const answer = httpConnection({ ...typed, kind })
    const missing = checked && 'missing' in answer ? answer.missing : {}
    const change = (part: Partial<TypedHttpConnection>) => {
        setError(null)
        setTyped(current => ({ ...current, ...part }))
    }

    async function connect() {
        setChecked(true)
        if (client === null || projectId === null || !('connection' in answer)) return
        const connected = await send(() =>
            connectHttp(client, projectId, channelId, answer.connection)
        )
        // Refused because it changed elsewhere, the lists say what it is now.
        invalidateProjectQueries(projectId)
        if (connected) onConnected()
    }

    return (
        <View style={{ gap: 20 }}>
            <MutedText>{say('provider_http_connect_description')}</MutedText>
            <TextField
                label={say('provider_endpoint_url')}
                value={typed.endpointUrl}
                onChangeText={endpointUrl => change({ endpointUrl })}
                placeholder={say('provider_endpoint_placeholder')}
                {...(missing.endpointUrl ? { error: say('provider_endpoint_required') } : {})}
                keyboardType="url"
                autoComplete="off"
                editable={!busy}
                ltr
            />
            <View style={{ gap: 8 }}>
                <GroupedSection>
                    <MenuRow
                        label={say('provider_authentication')}
                        value={say(kindWords[kind])}
                        disabled={busy}
                        groups={[
                            kinds.map((id: HttpAuthenticationKind) => ({
                                id,
                                label: say(kindWords[id]),
                                selected: id === kind,
                                onPress: () => change({ kind: id }),
                            })),
                        ]}
                    />
                </GroupedSection>
                {kind === 'path' ? <MutedText>{say('provider_path_auth_help')}</MutedText> : null}
            </View>
            {kind === 'header' ? (
                <TextField
                    label={say('provider_header_name')}
                    value={typed.headerName}
                    onChangeText={headerName => change({ headerName })}
                    placeholder={say('provider_header_name_placeholder')}
                    {...(missing.headerName ? { error: say('provider_header_auth_required') } : {})}
                    maxLength={128}
                    autoComplete="off"
                    editable={!busy}
                    ltr
                />
            ) : null}
            <PasswordField
                label={say('provider_connection_secret')}
                value={typed.secret}
                onChangeText={secret => change({ secret })}
                autoComplete="off"
                editable={!busy}
                hint={say('provider_http_secret_help')}
                {...(missing.secret ? { error: say('provider_secret_min_length') } : {})}
            />
            <TextField
                label={say('provider_external_account_name')}
                value={typed.externalAccountName}
                onChangeText={externalAccountName => change({ externalAccountName })}
                placeholder={say('provider_external_account_placeholder')}
                maxLength={255}
                autoCapitalize="sentences"
                autoComplete="off"
                editable={!busy}
            />
            {error === null ? null : <ErrorBanner message={error} />}
            <ActionButton
                label={say('provider_connect_endpoint')}
                icon="link"
                loading={busy}
                disabled={busy}
                onPress={() => void connect()}
            />
        </View>
    )
}
