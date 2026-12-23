import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Linking, Share, View } from 'react-native'

import { isAuthenticationError, MobileApiError } from '../../lib/api'
import {
    asksFor,
    askConnectionLink,
    connectionValues,
    connectWithToken,
    fieldWord,
    listNetworks,
    readConnectionLink,
    type ConnectionLink,
} from '../../lib/channel-connect'
import { invalidateProjectQueries, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { providerLabel } from '../brand/provider-brand-marks'
import { ActionButton } from '../primitives/ActionButton'
import { TextField } from '../primitives/TextField'
import { showToast } from '../Toast'
import { ErrorBanner, LoadingRow, MutedText } from '../ui'

const checkEveryMs = 3_000

/** Every network of the server, with how each is connected. */
export function useNetworks() {
    const { client } = useApp()
    const load = useCallback(async () => (client === null ? [] : listNetworks(client)), [client])
    return useCachedQuery(client === null ? null : queryKeys.networks(), load)
}

/**
 * Connects an account to a channel. A key is typed here; an account approved on the network's
 * own page opens in the browser, or goes to whoever owns it, and this screen notices when it
 * is done.
 */
export function ConnectPanel({
    channelId,
    network,
    onConnected,
}: {
    readonly channelId: string
    readonly network: string
    readonly onConnected: () => void
}) {
    const { say, t, client, projectId, expireSession } = useApp()
    const networks = useNetworks()
    const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [asked, setAsked] = useState<{
        readonly link: ConnectionLink
        readonly url: string
    } | null>(null)
    const form = networks.data?.find(({ id }) => id === network)?.connection ?? null
    const platform = providerLabel(network) ?? network
    const connected = useRef(onConnected)
    useEffect(() => {
        connected.current = onConnected
    }, [onConnected])

    const waitingFor = asked?.link.id ?? null
    const typing = (form?.fields.length ?? 0) > 0
    useEffect(() => {
        if (waitingFor === null || client === null || projectId === null) return
        let stopped = false
        let reading = false
        async function check() {
            if (stopped || reading || AppState.currentState !== 'active') return
            reading = true
            try {
                const link = await readConnectionLink(client!, projectId!, channelId, waitingFor!)
                if (stopped) return
                if (link.state === 'connected') {
                    stopped = true
                    invalidateProjectQueries(projectId!)
                    connected.current()
                } else if (link.state === 'expired') {
                    setAsked(null)
                    setError(t('channel_connect_refused'))
                } else if (link.lastOutcome !== null) {
                    setError(t('channel_connect_refused'))
                    // What was typed may be what was wrong: it can be changed again.
                    if (typing) setAsked(null)
                } else setError(null)
            } catch (caught) {
                // Unanswered for a moment: the next look tells.
                if (isAuthenticationError(caught)) void expireSession()
            } finally {
                reading = false
            }
        }
        const timer = setInterval(() => void check(), checkEveryMs)
        // Coming back from the browser is when it is most likely done.
        const back = AppState.addEventListener('change', () => void check())
        return () => {
            stopped = true
            clearInterval(timer)
            back.remove()
        }
    }, [waitingFor, typing, client, projectId, channelId, expireSession, t])

    if (networks.data === undefined)
        return networks.error === null ? (
            <LoadingRow label={t('common_loading')} />
        ) : (
            <ErrorBanner
                message={t('api_request_failed')}
                onRetry={() => void networks.refresh()}
            />
        )
    if (form === null) return <MutedText>{say('channel_needs_connection')}</MutedText>
    if (!form.ready)
        return <MutedText>{say('channel_platform_setup_missing', { platform })}</MutedText>

    const fields = form.fields.filter(field => asksFor(network, field))
    const values = connectionValues(fields, typed)

    function open(url: string) {
        void Linking.openURL(url).catch(() => showToast(t('pub_action_failed')))
    }

    async function connect() {
        if (client === null || projectId === null || values === null || form === null || busy)
            return
        setBusy(true)
        setError(null)
        try {
            if (form.method === 'token') {
                await connectWithToken(client, projectId, channelId, network, values)
                invalidateProjectQueries(projectId)
                onConnected()
                return
            }
            const next = await askConnectionLink(client, projectId, channelId, values)
            setAsked(next)
            open(next.url)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else
                setError(
                    caught instanceof MobileApiError && caught.status < 500
                        ? t('channel_connect_refused')
                        : t('api_request_failed')
                )
        } finally {
            setBusy(false)
        }
    }

    return (
        <View style={{ gap: 16 }}>
            {error === null ? null : <ErrorBanner message={error} />}
            {asked === null
                ? fields.map(field => {
                      const word = fieldWord(network, field.name)
                      return (
                          <TextField
                              key={field.name}
                              label={word === null ? field.name : say(word)}
                              value={typed[field.name] ?? ''}
                              onChangeText={text =>
                                  setTyped(current => ({ ...current, [field.name]: text }))
                              }
                              secureTextEntry={field.secret}
                              keyboardType={/url$/iu.test(field.name) ? 'url' : 'default'}
                              autoComplete="off"
                              editable={!busy}
                              ltr
                          />
                      )
                  })
                : null}
            {asked === null ? null : <MutedText>{t('channel_finish_in_browser')}</MutedText>}
            <ActionButton
                label={say('provider_connect_title', { provider: platform })}
                icon="link"
                loading={busy}
                disabled={busy || values === null}
                onPress={() => (asked === null ? void connect() : open(asked.url))}
            />
            {asked === null ? null : (
                <ActionButton
                    label={t('channel_link_send')}
                    icon="share"
                    variant="secondary"
                    onPress={() => void Share.share({ message: asked.url }).catch(() => undefined)}
                />
            )}
        </View>
    )
}
