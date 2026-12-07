import {
    createPostdotAuthServerActions,
    postdotUserApiKeyConfigId,
    type PostdotAuth,
} from '@postdot/auth'
import { metadataForProjectAccess, type AssistantApprovalSnapshot } from '@postdot/core'
import {
    createAssistantMemoryStore,
    createSharedAssistantApprovalStore,
    createSharedAssistantConversationStore,
    createSharedAssistantPrincipalResolver,
    createSharedAssistantTurnStore,
    createSharedProjectMemoryStore,
    type DatabaseHandle,
    type InstallationLabsSettingsStore,
    readSharedAdmissionCeiling,
} from '@postdot/db'

import {
    apiKeyHasCapability,
    permissionsForCapabilities,
    type PostdotApiKeyPermissions,
} from '../projects/api-key-permissions'
import { structuredTextHeader } from '../projects/structure-warnings'
import { assistantAllTools, captureApprovalSnapshot, type AssistantApi } from './assistant-tools'
import { createModelAccess } from './provider'
import type { AssistantActiveConfig } from './settings'
import { createSharedAssistantRuntime, type SharedEffectAuthor } from './shared-runtime'

const feature = 'shared-assistant-conversations'
const draftTool = assistantAllTools.find(tool => tool.name === 'create_draft')!
const sharedTools = assistantAllTools
    .filter(tool => tool === draftTool || tool.name === 'list_channels')
    .map(({ name, description, parameters }) => ({ name, description, parameters }))

/** Runs on the same elected host as the private Assistant, with separate context and credentials. */
export function startSharedAssistantWorker(options: {
    readonly database: DatabaseHandle
    readonly auth: PostdotAuth
    readonly origin: string
    readonly dispatch: (request: Request) => Promise<Response>
    readonly settings: { current(): AssistantActiveConfig | undefined }
    readonly labs: Pick<InstallationLabsSettingsStore, 'isEnabled'>
    readonly onError: (cause: unknown) => void
}) {
    const { database, auth } = options
    const conversations = createSharedAssistantConversationStore(database)
    const turns = createSharedAssistantTurnStore(database)
    const labsEnabled = () => options.labs.isEnabled(feature)
    const approvals = createSharedAssistantApprovalStore(database, { labsEnabled })
    const resolveAuthor = createSharedAssistantPrincipalResolver(database)
    const memory = createAssistantMemoryStore(database)
    const keys = createPostdotAuthServerActions(auth)
    const stop = new AbortController()

    const getKey = database.sql.statement<
        { permissions: string | null },
        [string, string, string, number]
    >(
        `select permissions from apikey where id = ?1 and reference_id = ?2 and config_id = ?3
         and enabled = 1 and (expires_at is null or expires_at > ?4)`
    )
    async function mayDraft(author: SharedEffectAuthor) {
        if (author.credentialId === undefined) return true
        const original = readSharedAdmissionCeiling(author.admissionCeiling)?.key?.actionAccess
        const needed = ['project:read', 'publication:manage', 'conversation:approve'] as const
        if (
            !original ||
            (original !== 'all' && !needed.every(capability => original.includes(capability)))
        )
            return false
        const current = await getKey.get(
            author.credentialId,
            author.userId,
            postdotUserApiKeyConfigId,
            Date.now()
        )
        if (!current) return false
        const permissions =
            current.permissions === null
                ? null
                : (JSON.parse(current.permissions) as PostdotApiKeyPermissions)
        return needed.every(capability => apiKeyHasCapability(permissions, capability))
    }

    async function withProjectKey<T>(
        author: SharedEffectAuthor,
        projectId: string,
        operation: (api: AssistantApi) => Promise<T>
    ) {
        if (!(await mayDraft(author)))
            throw new Error('The original credential cannot create a draft')
        const key = await auth.api.createApiKey({
            body: {
                configId: postdotUserApiKeyConfigId,
                name: 'Shared Assistant',
                userId: author.userId,
                metadata: metadataForProjectAccess([projectId]),
                permissions: permissionsForCapabilities(['project:read', 'publication:manage']),
                // Better Auth enforces a one-day minimum. The token stays in memory and is deleted below.
                expiresIn: 86_400,
            },
        })
        try {
            return await operation({
                now: Date.now,
                async call(method, path, body) {
                    const base = `/api/projects/${encodeURIComponent(projectId)}`
                    const pathOnly = path.split('?')[0]
                    const view =
                        method === 'GET' &&
                        [base, base + '/channels', '/api/projects'].includes(pathOnly ?? '')
                    const create = method === 'POST' && pathOnly === base + '/posts'
                    if (!view && !create) return { status: 403, body: null }
                    const response = await options.dispatch(
                        new Request(new URL(path, options.origin).href, {
                            method,
                            headers: {
                                authorization: `Bearer ${key.key}`,
                                [structuredTextHeader]: 'require',
                                ...(body === undefined
                                    ? {}
                                    : { 'content-type': 'application/json' }),
                            },
                            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                        })
                    )
                    return {
                        status: response.status,
                        body: (await response.json().catch(() => null)) as unknown,
                    }
                },
            })
        } finally {
            await keys
                .deleteUserApiKey({
                    userId: author.userId,
                    keyId: key.id,
                    configId: postdotUserApiKeyConfigId,
                })
                .catch(options.onError)
        }
    }

    const runtime = createSharedAssistantRuntime({
        turns,
        approvals,
        settings: options.settings,
        memory: createSharedProjectMemoryStore(database),
        async conversation(author, id) {
            const actor = await resolveAuthor(author, Date.now())
            if (!actor) return null
            const record = await conversations.read(actor, id)
            if (!record) return null
            return { ...record, scopeHistory: record.scopeHistory.map(entry => entry.scope) }
        },
        async projects(ids) {
            const projects = await Promise.all(
                ids.map(async id => ({ id, name: await memory.projectName(id) }))
            )
            return projects.flatMap(({ id, name }) => (name === null ? [] : [{ id, name }]))
        },
        channels: memory.projectChannels,
        async execute(call, scope) {
            if (call.name !== 'list_channels') return { text: '' }
            const project =
                scope.projects.find(
                    project =>
                        project.id === call.arguments.project ||
                        project.name === call.arguments.project
                ) ?? (scope.projects.length === 1 ? scope.projects[0] : undefined)
            if (!project) return { text: '' }
            const channels = await memory.projectChannels(project.id)
            return {
                text: '',
                details: channels
                    .filter(channel => scope.channelId === null || scope.channelId === channel.id)
                    .map(channel => ({
                        channelId: channel.id,
                        name: channel.name,
                        projectId: project.id,
                    })),
            }
        },
        targetRevision: async () => null, // A new draft has no existing post or publication to pin.
        effect: {
            async capture(call, author, scope, projectId) {
                if (
                    call.name !== draftTool.name ||
                    scope.channelId === null ||
                    typeof call.arguments.text !== 'string' ||
                    call.arguments.text.length === 0 ||
                    call.arguments.text.length > 20_000 ||
                    Object.keys(call.arguments).some(
                        key => !['project', 'text', 'title', 'channels'].includes(key)
                    ) ||
                    !Array.isArray(call.arguments.channels) ||
                    call.arguments.channels.length !== 1 ||
                    call.arguments.channels[0] !== scope.channelId
                )
                    return null
                return withProjectKey(author, projectId, api =>
                    captureApprovalSnapshot(
                        call.name,
                        { ...call.arguments, project: projectId },
                        api
                    )
                )
            },
            async apply(call, author, scope, snapshot: AssistantApprovalSnapshot, run, admit) {
                if (
                    call.name !== draftTool.name ||
                    scope.channelId === null ||
                    snapshot.channels?.length !== 1 ||
                    snapshot.channels[0]?.id !== scope.channelId
                )
                    throw new Error('The approved draft is outside its original channel')
                return withProjectKey(author, snapshot.project.id, api =>
                    database.sql.transaction(async () => {
                        if (!(await mayDraft(author)) || !(await admit()))
                            throw new Error('The draft approval expired')
                        const effectId = await turns.beginEffect(run, 'draft')
                        if (!effectId) throw new Error('The draft was already admitted')
                        const result = await draftTool.run(
                            { ...call.arguments, project: snapshot.project.id },
                            api,
                            snapshot
                        )
                        if (
                            typeof result !== 'string' ||
                            !(await turns.settleEffect(run, effectId, result))
                        )
                            throw new Error('The draft receipt could not be saved')
                        return result
                    }, 'immediate')
                )
            },
        },
        model: {
            async complete(request, selection, onPartial) {
                const access = await createModelAccess(selection)
                const abort = new AbortController()
                const seconds = options.settings.current()?.limits.answerTimeoutSeconds ?? 60
                const stream = access.models.streamSimple(
                    access.model,
                    {
                        systemPrompt: request.system,
                        messages: request.messages.map(message =>
                            message.role === 'user'
                                ? { ...message, role: 'user' as const, timestamp: Date.now() }
                                : {
                                      role: 'user' as const,
                                      // Older answers are transcript context, with no tool or provider state.
                                      content: `<earlier_assistant_answer>${message.content.replaceAll('<', '&lt;')}</earlier_assistant_answer>`,
                                      timestamp: Date.now(),
                                  }
                        ),
                        tools: sharedTools,
                    },
                    {
                        signal: AbortSignal.any([
                            abort.signal,
                            stop.signal,
                            AbortSignal.timeout(seconds * 1000),
                        ]),
                    }
                )
                let text = ''
                let lastSaved = 0
                for await (const event of stream) {
                    if (event.type !== 'text_delta') continue
                    text += event.delta
                    const now = Date.now()
                    if (now - lastSaved < 150) continue
                    lastSaved = now
                    if (!(await onPartial(text))) abort.abort()
                }
                const answer = await stream.result()
                if (answer.stopReason === 'error' || answer.stopReason === 'aborted')
                    throw new Error('Shared Assistant model request did not complete')
                return {
                    text: answer.content
                        .flatMap(part => (part.type === 'text' ? [part.text] : []))
                        .join(''),
                    toolCalls: answer.content.flatMap(part =>
                        part.type === 'toolCall'
                            ? [{ callId: part.id, name: part.name, arguments: part.arguments }]
                            : []
                    ),
                }
            },
        },
    })

    const active = new Map<string, Promise<unknown>>()
    let polling = false
    async function poll() {
        if (stop.signal.aborted || polling) return
        polling = true
        try {
            const settings = options.settings.current()
            if (!settings || !(await labsEnabled())) return
            await approvals.expireOverdue()
            for (const id of await turns.pendingConversations()) {
                if (stop.signal.aborted || active.size >= settings.limits.maxRunning) break
                if (active.has(id)) continue
                const task = (async () => {
                    const card = await approvals.ready(id)
                    if (card) await runtime.executeApproved({ conversationId: id, ...card })
                    else await runtime.run(id)
                })()
                    .catch(options.onError)
                    .finally(() => active.delete(id))
                active.set(id, task)
            }
        } finally {
            polling = false
        }
    }
    const timer = setInterval(() => void poll().catch(options.onError), 1000)
    timer.unref?.()
    return async () => {
        stop.abort()
        clearInterval(timer)
        await Promise.allSettled(active.values())
    }
}
