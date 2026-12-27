import {
    assistantClosedPlans,
    assistantConnectionInput,
    assistantConnectionKeepsKey,
    assistantConnectionStart,
    assistantLocalServers,
    assistantProviders,
    connectionModels,
    hidesOwnFreeModels,
    maxConnectionModels,
    withCatalogModel,
    type AssistantCatalogEntry,
    type AssistantConnectionForm,
    type AssistantConnectionModel,
} from '@postdot/core/assistant-connection-form'
import { assistantProviderDisplayName, assistantRegions } from '@postdot/core/assistant-models'
import { useMemo, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { ModelMark } from '../components/assistant/ModelMark'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SearchField } from '../components/primitives/SearchField'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner, LoadingRow } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import {
    listCatalog,
    readAssistantSettings,
    saveConnection,
    testConnection,
    type AssistantConnection,
} from '../lib/assistant-settings'
import { connectionProblem } from '../lib/assistant-settings-words'
import { formatLocaleNumber } from '../lib/dates'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** A service of models: where it is, its key and which of its models can be used. */
export function AssistantConnectionScreen({
    connectionId,
    onClose,
}: {
    /** Null adds one. */
    readonly connectionId: string | null
    readonly onClose: () => void
}) {
    const { say, connection: server } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const settings = useCachedQuery(server === null ? null : queryKeys.assistantSettings(), () =>
        readAssistantSettings(server!)
    )
    return (
        <Page
            title={
                connectionId === null
                    ? say('assistant_connection_add')
                    : say('assistant_connection_edit')
            }
            onClose={requestClose}
            query={settings}>
            {({ connections }) => (
                <ConnectionForm
                    editing={connections.find(({ id }) => id === connectionId) ?? null}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function ConnectionForm({
    editing,
    onClose,
    setGuard,
}: {
    readonly editing: AssistantConnection | null
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, locale, connection: server, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const [form, setForm] = useState<AssistantConnectionForm>(() =>
        assistantConnectionStart(editing)
    )
    const [search, setSearch] = useState('')
    /** The model being written; the others are one line each. */
    const [opened, setOpened] = useState<number | null>(
        editing === null || editing.models.length === 0 ? 0 : null
    )
    const [pending, setPending] = useState<'save' | 'test' | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    const [answered, setAnswered] = useState<string | null>(null)
    const own = form.provider === 'openai-compatible'
    const region = assistantRegions[form.provider]
    const closedPlan = assistantClosedPlans[form.provider]
    const catalog = useCachedQuery(
        server === null || own ? null : queryKeys.assistantCatalog(form.provider),
        () => listCatalog(server!, form.provider),
        { ttlMs: 60 * 60_000 }
    )
    const found = useMemo(() => {
        const words = search.trim().toLowerCase()
        const all = catalog.data ?? []
        return words === ''
            ? all.slice(0, 6)
            : all
                  .filter(({ id, name }) => `${id} ${name}`.toLowerCase().includes(words))
                  .slice(0, 20)
    }, [catalog.data, search])
    const maker = { id: '', provider: form.provider, label: '', models: [] }
    const keyKept = assistantConnectionKeepsKey(form, editing)
    const initial = useMemo(() => assistantConnectionStart(editing), [editing])
    const dirty =
        form.provider !== initial.provider ||
        form.label !== initial.label ||
        form.baseUrl !== initial.baseUrl ||
        form.enabled !== initial.enabled ||
        form.contextWindow !== initial.contextWindow ||
        form.apiKey !== undefined ||
        form.models.length !== initial.models.length ||
        form.models.some(
            (item, index) =>
                item.id !== initial.models[index]?.id ||
                (item.note ?? '') !== (initial.models[index]?.note ?? '') ||
                (item.images === true) !== (initial.models[index]?.images === true)
        )

    useUnsavedBack({ dirty, busy: pending !== null, onClose, setGuard })
    const providerName = (kind: AssistantConnectionForm['provider']) =>
        assistantProviderDisplayName(kind, say('assistant_settings_provider_compatible'))

    function update(change: Partial<AssistantConnectionForm>) {
        setForm(now => ({ ...now, ...change }))
        setProblem(null)
        setAnswered(null)
    }
    const updateModel = (index: number, change: Partial<AssistantConnectionModel>) =>
        update({
            models: form.models.map((item, at) => (at === index ? { ...item, ...change } : item)),
        })

    /** What a model costs, in money or in data, when its service tells it. */
    const factsOf = (model: AssistantCatalogEntry) =>
        [
            model.free
                ? say('assistant_model_free')
                : model.price
                  ? say('assistant_model_price_label', {
                        input: `$${formatLocaleNumber(locale, model.price.input)}`,
                        output: `$${formatLocaleNumber(locale, model.price.output)}`,
                    })
                  : '',
            model.trainsOnData ? say('assistant_model_trains_label') : '',
            model.limitedRegions ? say('assistant_model_regions_label') : '',
        ].filter(fact => fact !== '')

    async function run(kind: 'save' | 'test', work: () => Promise<void>) {
        setPending(kind)
        setProblem(null)
        setAnswered(null)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say(connectionProblem(caught)))
        } finally {
            setPending(null)
        }
    }

    const save = () =>
        run('save', async () => {
            const saved = await saveConnection(
                server!,
                editing?.id ?? null,
                assistantConnectionInput(form)
            )
            queryCache.set(queryKeys.assistantSettings(), saved)
            queryCache.invalidate(queryKeys.chatStatus())
            showToast(say('assistant_connection_saved'))
            onClose()
        })

    const test = () =>
        run('test', async () => {
            const result = await testConnection(
                server!,
                editing?.id ?? null,
                assistantConnectionInput(form)
            )
            if (result.ok)
                setAnswered(
                    say('assistant_settings_test_ok', {
                        seconds: formatLocaleNumber(
                            locale,
                            Math.round(result.latencyMs / 100) / 10
                        ),
                    })
                )
            else setProblem(say('assistant_settings_test_failed', { detail: result.message }))
        })

    const note = (text: string) => (
        <Text
            style={{
                paddingHorizontal: 4,
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 18,
            }}>
            {text}
        </Text>
    )
    const heading = (text: string) => (
        <Text
            accessibilityRole="header"
            style={{
                paddingHorizontal: 4,
                color: theme.muted,
                fontFamily: fontFor(500, locale),
                fontSize: 13,
            }}>
            {text}
        </Text>
    )
    const chip = (key: string, active: boolean, onPress: () => void, children: ReactNode) => (
        <Pressable
            key={key}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            onPress={onPress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                maxWidth: '100%',
                minHeight: 46,
                paddingHorizontal: 14,
                borderRadius: RADIUS,
                backgroundColor: active ? theme.selected : theme.recessed,
                opacity: pressed ? 0.7 : 1,
            })}>
            {children}
        </Pressable>
    )
    const chipText = (text: string, active: boolean) => (
        <Text
            numberOfLines={1}
            style={{
                flexShrink: 1,
                color: active ? theme.ink : theme.muted,
                fontFamily: fontFor(500, locale),
                fontSize: 14,
            }}>
            {text}
        </Text>
    )

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 24 }}>
                <View style={{ gap: 8 }}>
                    {heading(say('assistant_settings_provider'))}
                    <View
                        accessibilityRole="radiogroup"
                        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {assistantProviders.map(kind => {
                            const active = kind === form.provider
                            return chip(
                                kind,
                                active,
                                () => {
                                    if (active) return
                                    update({ provider: kind, models: [{ id: '', note: '' }] })
                                    setSearch('')
                                    setOpened(null)
                                },
                                <>
                                    <ModelMark
                                        connection={{
                                            id: '',
                                            provider: kind,
                                            label: '',
                                            models: [],
                                        }}
                                        model={undefined}
                                        size={18}
                                    />
                                    {chipText(providerName(kind), active)}
                                </>
                            )
                        })}
                    </View>
                </View>

                <TextField
                    label={say('assistant_connection_label')}
                    value={form.label}
                    placeholder={say('assistant_connection_label_placeholder')}
                    autoCapitalize="sentences"
                    onChangeText={label => update({ label: label.slice(0, 80) })}
                />

                {region ? (
                    <View style={{ gap: 8 }}>
                        {heading(say('assistant_settings_region_label'))}
                        <View
                            accessibilityRole="radiogroup"
                            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                            {(['international', 'china'] as const).map(place => {
                                const active =
                                    (place === 'china') === (form.baseUrl === region.china)
                                return chip(
                                    place,
                                    active,
                                    () =>
                                        update({ baseUrl: place === 'china' ? region.china : '' }),
                                    chipText(
                                        place === 'china'
                                            ? say('assistant_settings_region_china_label')
                                            : say('assistant_settings_region_international_label'),
                                        active
                                    )
                                )
                            })}
                        </View>
                        {note(say('assistant_settings_region_hint'))}
                    </View>
                ) : null}

                {own ? (
                    <View style={{ gap: 10 }}>
                        <TextField
                            ltr
                            label={say('assistant_settings_base_url')}
                            hint={say('assistant_settings_base_url_hint')}
                            placeholder="http://ollama:11434/v1"
                            keyboardType="url"
                            autoComplete="off"
                            value={form.baseUrl}
                            onChangeText={baseUrl => update({ baseUrl })}
                        />
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                            {assistantLocalServers.map(({ name, url }) =>
                                chip(
                                    name,
                                    form.baseUrl === url,
                                    () => update({ baseUrl: url }),
                                    chipText(name, form.baseUrl === url)
                                )
                            )}
                        </View>
                        {note(say('assistant_settings_local_preset_hint'))}
                    </View>
                ) : null}

                <View style={{ gap: 8 }}>
                    <TextField
                        ltr
                        secureTextEntry
                        label={say('assistant_settings_api_key')}
                        hint={
                            own
                                ? say('assistant_settings_api_key_hint_server')
                                : say('assistant_settings_api_key_hint')
                        }
                        {...(keyKept
                            ? { placeholder: say('assistant_settings_api_key_saved') }
                            : {})}
                        autoComplete="off"
                        value={form.apiKey ?? ''}
                        onChangeText={typed => update({ apiKey: typed || undefined })}
                    />
                    {form.provider === 'mistral'
                        ? note(say('assistant_settings_mistral_key_hint'))
                        : form.provider === 'meta'
                          ? note(say('assistant_settings_meta_key_hint'))
                          : closedPlan
                            ? note(say('assistant_settings_plan_key_hint', { plan: closedPlan }))
                            : null}
                    {keyKept && form.apiKey === undefined ? (
                        <ActionButton
                            variant="ghost"
                            label={say('assistant_settings_api_key_remove')}
                            onPress={() => update({ apiKey: null })}
                        />
                    ) : null}
                </View>

                <View style={{ gap: 10 }}>
                    {heading(say('assistant_enabled_models'))}
                    {own ? null : catalog.data === undefined && catalog.error === null ? (
                        <LoadingRow label={say('common_loading')} />
                    ) : (catalog.data?.length ?? 0) === 0 ? null : (
                        <>
                            <SearchField
                                label={say('assistant_catalog_search')}
                                value={search}
                                onChangeText={setSearch}
                            />
                            {found.map(model => {
                                const { id, name } = model
                                const facts = factsOf(model)
                                const added = form.models.some(item => item.id.trim() === id)
                                return (
                                    <Pressable
                                        key={id}
                                        accessibilityRole="button"
                                        accessibilityLabel={[
                                            added
                                                ? say('assistant_catalog_added')
                                                : say('assistant_catalog_add'),
                                            name,
                                            ...facts,
                                        ].join(', ')}
                                        disabled={
                                            added || form.models.length >= maxConnectionModels
                                        }
                                        onPress={() =>
                                            update({ models: withCatalogModel(form.models, id) })
                                        }
                                        style={({ pressed }) => ({
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 12,
                                            minHeight: 48,
                                            paddingHorizontal: 4,
                                            opacity: added ? 0.5 : pressed ? 0.6 : 1,
                                        })}>
                                        <ModelMark connection={maker} model={id} />
                                        <View style={{ flex: 1 }}>
                                            <Text
                                                numberOfLines={1}
                                                style={{
                                                    color: theme.ink,
                                                    fontFamily: fontFor(400, locale),
                                                    fontSize: 15,
                                                }}>
                                                {name}
                                            </Text>
                                            {name === id ? null : (
                                                <Text
                                                    numberOfLines={1}
                                                    style={{
                                                        color: theme.muted,
                                                        fontFamily: fontFor(400, locale),
                                                        fontSize: 13,
                                                    }}>
                                                    {id}
                                                </Text>
                                            )}
                                            {facts.length === 0 ? null : (
                                                <View
                                                    style={{
                                                        flexDirection: 'row',
                                                        flexWrap: 'wrap',
                                                        columnGap: 12,
                                                    }}>
                                                    {facts.map(fact => (
                                                        <Text
                                                            key={fact}
                                                            style={{
                                                                color: theme.muted,
                                                                fontFamily: fontFor(400, locale),
                                                                fontSize: 13,
                                                            }}>
                                                            {fact}
                                                        </Text>
                                                    ))}
                                                </View>
                                            )}
                                        </View>
                                        <SolarIcon
                                            name={added ? 'check' : 'plus'}
                                            color={theme.ink}
                                            size={20}
                                        />
                                    </Pressable>
                                )
                            })}
                            {hidesOwnFreeModels(form.provider)
                                ? note(say('assistant_settings_error_opencode_free'))
                                : null}
                        </>
                    )}
                    {form.models.map((model, index) =>
                        index !== opened && model.id.trim() !== '' ? (
                            <Pressable
                                key={index}
                                accessibilityRole="button"
                                accessibilityLabel={`${say('common_edit')}, ${model.id}`}
                                onPress={() => setOpened(index)}
                                style={({ pressed }) => ({
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 12,
                                    minHeight: 52,
                                    paddingHorizontal: 14,
                                    paddingVertical: 8,
                                    borderRadius: RADIUS,
                                    backgroundColor: pressed ? theme.recessed : theme.surface,
                                })}>
                                <ModelMark connection={maker} model={model.id} />
                                <View style={{ flex: 1 }}>
                                    <Text
                                        numberOfLines={1}
                                        style={{
                                            color: theme.ink,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 15,
                                        }}>
                                        {model.id}
                                    </Text>
                                    {model.note ? (
                                        <Text
                                            numberOfLines={1}
                                            style={{
                                                color: theme.muted,
                                                fontFamily: fontFor(400, locale),
                                                fontSize: 13,
                                            }}>
                                            {model.note}
                                        </Text>
                                    ) : null}
                                </View>
                                <SolarIcon name="pen" color={theme.muted} size={18} />
                            </Pressable>
                        ) : (
                            <View
                                // The lines have no name of their own until one is typed.
                                key={index}
                                style={{
                                    gap: 12,
                                    padding: 14,
                                    borderRadius: RADIUS,
                                    backgroundColor: theme.surface,
                                }}>
                                <TextField
                                    ltr
                                    label={say('assistant_settings_model')}
                                    value={model.id}
                                    autoComplete="off"
                                    onChangeText={id =>
                                        updateModel(index, { id: id.slice(0, 200) })
                                    }
                                />
                                <TextField
                                    label={say('assistant_model_note')}
                                    value={model.note ?? ''}
                                    autoCapitalize="sentences"
                                    onChangeText={text =>
                                        updateModel(index, { note: text.slice(0, 120) })
                                    }
                                />
                                {own ? (
                                    <View style={{ marginHorizontal: -16 }}>
                                        <SwitchRow
                                            label={say('assistant_model_images')}
                                            value={model.images === true}
                                            onChange={images => updateModel(index, { images })}
                                        />
                                    </View>
                                ) : null}
                                {form.models.length < 2 ? null : (
                                    <ActionButton
                                        variant="ghost"
                                        icon="trash"
                                        label={say('common_delete')}
                                        onPress={() => {
                                            setOpened(null)
                                            update({
                                                models: form.models.filter((_, at) => at !== index),
                                            })
                                        }}
                                    />
                                )}
                            </View>
                        )
                    )}
                    {own ? note(say('assistant_model_images_hint')) : null}
                    <ActionButton
                        variant="secondary"
                        icon="plus"
                        label={say('assistant_add_model')}
                        disabled={form.models.length >= maxConnectionModels}
                        onPress={() => {
                            setOpened(form.models.length)
                            update({ models: [...form.models, { id: '', note: '' }] })
                        }}
                    />
                </View>

                <TextField
                    label={say('assistant_settings_context')}
                    hint={
                        own
                            ? say('assistant_settings_context_hint')
                            : say('assistant_settings_context_model_hint')
                    }
                    keyboardType="number-pad"
                    value={form.contextWindow}
                    onChangeText={typed => update({ contextWindow: typed.replace(/\D/gu, '') })}
                />

                <GroupedSection>
                    <SwitchRow
                        label={say('assistant_connection_enabled')}
                        value={form.enabled}
                        onChange={enabled => update({ enabled })}
                    />
                </GroupedSection>
            </ScrollView>
            <View
                style={{
                    gap: 10,
                    paddingHorizontal: 20,
                    paddingTop: 10,
                    paddingBottom: insets.bottom + 12,
                    backgroundColor: theme.background,
                }}>
                {problem === null ? null : <ErrorBanner message={problem} />}
                {answered === null ? null : (
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                        }}>
                        {answered}
                    </Text>
                )}
                <View style={{ flexDirection: 'row', gap: 10 }}>
                    <ActionButton
                        style={{ flex: 1 }}
                        numberOfLines={2}
                        fontSize={15}
                        variant="secondary"
                        label={say('assistant_settings_test')}
                        loading={pending === 'test'}
                        disabled={pending !== null || connectionModels(form).length === 0}
                        onPress={() => void test()}
                    />
                    <ActionButton
                        style={{ flex: 1 }}
                        label={say('common_save')}
                        loading={pending === 'save'}
                        disabled={pending !== null || !dirty}
                        onPress={() => void save()}
                    />
                </View>
            </View>
        </KeyboardAvoidingView>
    )
}
