import { builderRecord, sameProfile } from '@postdot/core/channel-rules'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { BackHandler, ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { Report } from '../components/channels/RuleRows'
import { RulesParts } from '../components/channels/RulesParts'
import { RulesRequest } from '../components/channels/RulesRequest'
import { RulesChanges, RulesImpact } from '../components/channels/RulesReview'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import {
    applyRules,
    readRules,
    refusedLines,
    RulesRefusedError,
    rulesChanges,
    storeRules,
    weighRules,
    type ChannelRules,
    type Impact,
    type StoredRules,
} from '../lib/channel-rules'
import { formatLocaleNumber } from '../lib/dates'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** What a post may hold on a channel: read, changed, then weighed against the posts that wait. */
export function ChannelRulesScreen({
    channelId,
    onClose,
}: {
    readonly channelId: string
    readonly onClose: () => void
}) {
    const { say, client, projectId } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const query = useCachedQuery(
        client === null || projectId === null || channelId === ''
            ? null
            : queryKeys.channelRules(projectId, channelId),
        () => readRules(client!, projectId!, channelId)
    )
    // Rules changed elsewhere are read again from the start, never mixed with these.
    const [round, setRound] = useState(0)
    return (
        <Page title={say('builder_configure_channel')} onClose={requestClose} query={query}>
            {rules => (
                <RulesForm
                    key={round}
                    channelId={channelId}
                    rules={rules}
                    onClose={onClose}
                    onReload={async () => {
                        if (await query.refresh()) setRound(value => value + 1)
                    }}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

type Stage =
    | { readonly kind: 'edit' }
    /** Something would stop: the person decides, knowing what. */
    | { readonly kind: 'review'; readonly impact: Impact; readonly stored: StoredRules }
    | { readonly kind: 'applied'; readonly impact: Impact }

function RulesForm({
    channelId,
    rules: read,
    onClose,
    onReload,
    setGuard,
}: {
    readonly channelId: string
    readonly rules: ChannelRules
    readonly onClose: () => void
    readonly onReload: () => Promise<void>
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, locale, client, projectId, expireSession } = useApp()
    // What is being typed is never replaced by an answer that comes later.
    const [first] = useState(read)
    const [rules, setRules] = useState(first.current)
    const [kept, setKept] = useState(first.current)
    const [stored, setStored] = useState(first.stored)
    const [offered, setOffered] = useState(first.offered)
    const [refused, setRefused] = useState<Readonly<Record<string, true>>>({})
    const [stage, setStage] = useState<Stage>({ kind: 'edit' })
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [outdated, setOutdated] = useState(false)
    const dirty = !sameProfile(rules, kept)
    const reviewing = stage.kind === 'review'
    const back = useCallback(
        () => (reviewing ? setStage({ kind: 'edit' }) : onClose()),
        [reviewing, onClose]
    )
    useUnsavedBack({ dirty: dirty && stage.kind !== 'applied', busy, onClose: back, setGuard })
    // Back from what would change is back to the rules, with the button of the phone too.
    useEffect(() => {
        if (!reviewing || busy) return
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            setStage({ kind: 'edit' })
            return true
        })
        return () => subscription.remove()
    }, [reviewing, busy])

    const report: Report = useCallback((name, valid) => {
        setRefused(current => {
            if (valid !== Object.hasOwn(current, name)) return current
            const { [name]: _gone, ...others } = current
            return valid ? others : { ...current, [name]: true }
        })
    }, [])

    async function work(run: () => Promise<void>) {
        if (busy) return
        setBusy(true)
        setError(null)
        try {
            await run()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else
                setError(
                    caught instanceof RulesRefusedError
                        ? [say('profile_definition_invalid'), ...refusedLines(caught, say)].join(
                              '\n'
                          )
                        : say(refusalWord(caught))
                )
        } finally {
            setBusy(false)
        }
    }

    async function apply(version: StoredRules, tells: boolean) {
        try {
            const impact = await applyRules(client!, projectId!, channelId, version)
            invalidateProjectQueries(projectId!)
            if (tells) {
                setStage({ kind: 'applied', impact })
                return
            }
            showToast(say('profile_saved', { channel: first.channel }))
            onClose()
        } catch (caught) {
            setStage({ kind: 'edit' })
            setOutdated(true)
            throw caught
        }
    }

    /** One save: kept, weighed, and applied at once unless a post would have to be looked at. */
    const save = (next = rules) =>
        work(async () => {
            let version = stored
            if (version === null || !sameProfile(next, kept)) {
                version = await storeRules(client!, projectId!, channelId, next, stored)
                setStored(version)
                setKept(next)
                setOffered(null)
            }
            const impact = await weighRules(client!, projectId!, channelId, version)
            if (impact.hasReviewRequired) setStage({ kind: 'review', impact, stored: version })
            else await apply(version, false)
        })

    const heading = (text: string) => (
        <Text
            accessibilityRole="header"
            style={{ color: theme.ink, fontFamily: fontFor(600, locale), fontSize: 20 }}>
            {text}
        </Text>
    )
    const failure =
        error === null ? null : (
            <>
                <ErrorBanner message={error} />
                {outdated ? (
                    <ActionButton
                        variant="secondary"
                        label={say('profile_activation_reload')}
                        disabled={busy}
                        onPress={() => void onReload()}
                    />
                ) : null}
            </>
        )

    if (stage.kind === 'applied')
        return (
            <Layout
                key="applied"
                footer={<ActionButton label={say('common_done')} onPress={onClose} />}>
                {heading(say('profile_activated_title', { channel: first.channel }))}
                <MutedText>
                    {stage.impact.hasReviewRequired
                        ? say('profile_activation_review_remains')
                        : say('profile_activation_compatible')}
                </MutedText>
                <RulesImpact channelId={channelId} impact={stage.impact} />
            </Layout>
        )
    if (stage.kind === 'review')
        return (
            <Layout
                key="review"
                footer={
                    <>
                        {failure}
                        <ActionButton
                            label={say('profile_activation_confirm')}
                            loading={busy}
                            disabled={busy}
                            onPress={() => void work(() => apply(stage.stored, true))}
                        />
                        <ActionButton
                            variant="secondary"
                            label={say('profile_activation_back')}
                            disabled={busy}
                            onPress={() => setStage({ kind: 'edit' })}
                        />
                    </>
                }>
                {heading(say('profile_activation_confirm_title', { channel: first.channel }))}
                <MutedText>{say('profile_activation_consequence')}</MutedText>
                <RulesChanges
                    changes={rulesChanges(first.active, rules, say, value =>
                        formatLocaleNumber(locale, value)
                    )}
                />
                <RulesImpact channelId={channelId} impact={stage.impact} />
            </Layout>
        )
    const locked = busy || outdated
    const { execution } = first.active
    const platform = builderRecord(execution) && execution.kind === 'built_in'
    return (
        <Layout
            key="edit"
            footer={
                error === null && !dirty && stored === null ? null : (
                    <>
                        {failure}
                        <ActionButton
                            label={say('common_save')}
                            loading={busy}
                            disabled={
                                locked ||
                                (!dirty && stored === null) ||
                                Object.keys(refused).length > 0
                            }
                            onPress={() => void save()}
                        />
                    </>
                )
            }>
            <View style={{ gap: 4, paddingHorizontal: 4 }}>
                {heading(first.channel)}
                {platform ? null : <MutedText>{say('profile_editor_description')}</MutedText>}
            </View>
            {offered === null || dirty ? null : (
                <View style={{ gap: 8 }}>
                    <ActionButton
                        variant={offered.newer ? 'primary' : 'secondary'}
                        label={
                            offered.newer
                                ? say('profile_update_rules')
                                : say('profile_load_shipped_template')
                        }
                        disabled={locked}
                        onPress={() => {
                            setError(null)
                            setRules(offered.rules)
                            // Nothing of a platform's rules is changed here: there is no more to do.
                            if (platform) void save(offered.rules)
                        }}
                    />
                    {offered.newer ? (
                        <MutedText style={{ paddingHorizontal: 4 }}>
                            {say('profile_update_rules_hint')}
                        </MutedText>
                    ) : null}
                </View>
            )}
            <RulesParts rules={rules} disabled={locked} report={report} onChange={setRules} />
            <RulesRequest rules={rules} disabled={locked} report={report} onChange={setRules} />
        </Layout>
    )
}

/** What is read or changed, over what can be done with it. */
function Layout({
    footer,
    children,
}: {
    readonly footer: ReactNode
    readonly children: ReactNode
}) {
    const { theme } = useApp()
    const insets = useSafeAreaInsets()
    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{
                    padding: 16,
                    gap: 24,
                    paddingBottom: footer === null ? insets.bottom + 32 : 24,
                }}>
                {children}
            </ScrollView>
            {footer === null ? null : (
                <View
                    style={{
                        gap: 10,
                        paddingHorizontal: 20,
                        paddingTop: 10,
                        paddingBottom: insets.bottom + 12,
                        backgroundColor: theme.background,
                    }}>
                    {footer}
                </View>
            )}
        </KeyboardAvoidingView>
    )
}
