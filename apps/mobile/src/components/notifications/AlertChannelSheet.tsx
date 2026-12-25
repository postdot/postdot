import { useState } from 'react'
import { View } from 'react-native'

import { isAuthenticationError, MobileApiError } from '../../lib/api'
import {
    alertRefusal,
    channelInput,
    channelPlace,
    missingFields,
    saveAlertChannel,
    testAlertChannel,
    type ChannelKind,
    type PersonalChannel,
} from '../../lib/notifications'
import { useApp } from '../../lib/state'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { TextField } from '../primitives/TextField'
import { showToast } from '../Toast'
import { ErrorBanner, MutedText } from '../ui'

/** Where alerts are sent, tried before it is kept. A token is typed here and never read back. */
export function AlertChannelSheet({
    channel,
    kind,
    onClose,
    onSaved,
}: {
    readonly channel: PersonalChannel
    readonly kind: ChannelKind
    readonly onClose: () => void
    readonly onSaved: () => void
}) {
    const { say, client, expireSession } = useApp()
    const [values, setValues] = useState<Readonly<Record<string, string>>>(() =>
        Object.fromEntries(
            kind.fields
                .filter(field => field.secret !== true)
                .map(({ key }) => [key, channel.configuration[key] ?? ''])
        )
    )
    const [missing, setMissing] = useState<ReturnType<typeof missingFields>>({})
    const [doing, setDoing] = useState<'save' | 'test' | null>(null)
    const [error, setError] = useState<{ text: string; detail: string } | null>(null)
    const [sentTo, setSentTo] = useState<string | null>(null)

    async function run(what: 'save' | 'test') {
        if (client === null || doing !== null) return
        const incomplete = missingFields(kind, values, channel.secretSet)
        setMissing(incomplete)
        if (Object.keys(incomplete).length > 0) return
        setDoing(what)
        setError(null)
        setSentTo(null)
        const input = channelInput(kind, values)
        try {
            if (what === 'test') {
                await testAlertChannel(client, channel.channel, input)
                setSentTo(channelPlace(channel.channel, input.configuration) || say(kind.label))
            } else {
                await saveAlertChannel(client, channel.channel, input)
                onSaved()
                onClose()
                showToast(say('personal_notifications_saved'))
            }
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else
                setError({
                    text: say(alertRefusal(caught)),
                    detail: caught instanceof MobileApiError ? caught.message.trim() : '',
                })
        } finally {
            setDoing(null)
        }
    }

    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => doing === null}
            title={say(kind.label)}>
            <View style={{ gap: 14 }}>
                {kind.fields.map(({ key, label, secret, address }) => {
                    const problem = missing[key]
                    return (
                        <TextField
                            key={key}
                            label={say(label)}
                            value={values[key] ?? ''}
                            onChangeText={text => {
                                setValues(now => ({ ...now, [key]: text }))
                                setMissing(({ [key]: _, ...others }) => others)
                                // What was tried was said of the values as they were.
                                setSentTo(null)
                                setError(null)
                            }}
                            editable={doing === null}
                            secureTextEntry={secret === true}
                            autoComplete="off"
                            ltr
                            {...(address === true ? { keyboardType: 'url' as const } : {})}
                            {...(secret === true && channel.secretSet
                                ? { placeholder: say('personal_notifications_secret_saved') }
                                : {})}
                            {...(problem === undefined ? {} : { error: say(problem) })}
                        />
                    )
                })}
                {error === null ? null : (
                    <View style={{ gap: 6 }}>
                        <ErrorBanner message={error.text} />
                        {error.detail === '' ? null : (
                            <MutedText>
                                {`${say('api_error_details_summary')}\n${error.detail}`}
                            </MutedText>
                        )}
                    </View>
                )}
                {sentTo === null ? null : (
                    <MutedText>
                        {[
                            say('personal_notifications_test_proven_message', { where: sentTo }),
                            say('personal_notifications_test_next_hint'),
                        ].join('\n')}
                    </MutedText>
                )}
                <ActionButton
                    variant="secondary"
                    label={say('personal_notifications_send_test')}
                    loading={doing === 'test'}
                    disabled={doing !== null}
                    onPress={() => void run('test')}
                />
                <ActionButton
                    label={say('common_save')}
                    loading={doing === 'save'}
                    disabled={doing !== null}
                    onPress={() => void run('save')}
                />
            </View>
        </BottomSheet>
    )
}
