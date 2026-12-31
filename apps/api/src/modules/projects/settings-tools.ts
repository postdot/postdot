// cspell:ignore insta dimanche lundi mardi mercredi jeudi vendredi samedi
import {
    isValidProjectTimeZone,
    looksLikeAssistantMemoryCredential,
    type AssistantApprovalSnapshot,
    type AssistantBlock,
} from '@postdot/core'

import { connectionLinkStart, connectsThroughLink } from '../../providers/connection-links'
import { platformLabel } from '../../providers/diagnostic-hosts'
import { serverProviders } from '../../providers/registry'
import {
    AssistantToolError,
    display,
    encode,
    isRecord,
    newOrganizerTarget,
    ok,
    organizerTarget,
    projectParameter,
    records,
    requiredText,
    resolveProject,
    resolveWriteProject,
    studioProjectPath,
    type AssistantApi,
    type AssistantToolSpec,
    type ConnectionLinkToolResult,
    type DisplayResult,
    type Json,
    type Project,
} from '../assistant/tool-support'

/**
 * Shared Assistant and bot tools for setting up channels, project basics and followed sites
 * (feeds) by talking. Loaded lazily through `open_tools` ("channels", "project_settings", "feeds").
 *
 * Every mutation goes through Postdot's existing HTTP routes so role checks, egress policy,
 * revision checks and audit history stay in one place. Never accepts passwords, tokens or keys.
 */

export const createChannelToolName = 'create_channel'
export const renameChannelToolName = 'rename_channel'
export const archiveChannelToolName = 'archive_channel'
export const restoreChannelToolName = 'restore_channel'
export const getChannelCadenceToolName = 'get_channel_cadence'
export const setChannelCadenceToolName = 'set_channel_cadence'
export const connectChannelToolName = 'connect_channel'
export const checkChannelConnectionToolName = 'check_channel_connection'

export const getProjectSettingsToolName = 'get_project_settings'
export const updateProjectSettingsToolName = 'update_project_settings'

export const listFeedsToolName = 'list_feeds'
export const addFeedToolName = 'add_feed'
export const removeFeedToolName = 'remove_feed'

export const settingsManageToolNames: ReadonlySet<string> = new Set([
    createChannelToolName,
    renameChannelToolName,
    archiveChannelToolName,
    restoreChannelToolName,
    getChannelCadenceToolName,
    setChannelCadenceToolName,
    connectChannelToolName,
    checkChannelConnectionToolName,
    getProjectSettingsToolName,
    updateProjectSettingsToolName,
    listFeedsToolName,
    addFeedToolName,
    removeFeedToolName,
])

export const settingsWriteToolNames: ReadonlySet<string> = new Set([
    createChannelToolName,
    renameChannelToolName,
    archiveChannelToolName,
    restoreChannelToolName,
    setChannelCadenceToolName,
    connectChannelToolName,
    updateProjectSettingsToolName,
    addFeedToolName,
    removeFeedToolName,
])

const builtInProviderIds: ReadonlySet<string> = new Set(
    serverProviders.map(provider => provider.id)
)

const networkAliases: Readonly<Record<string, string>> = {
    x: 'x',
    twitter: 'x',
    'x.com': 'x',
    'twitter.com': 'x',
    linkedin: 'linkedin',
    li: 'linkedin',
    bluesky: 'bluesky',
    bsky: 'bluesky',
    'bsky.app': 'bluesky',
    mastodon: 'mastodon',
    instagram: 'instagram',
    insta: 'instagram',
    ig: 'instagram',
    facebook: 'facebook',
    fb: 'facebook',
    youtube: 'youtube',
    yt: 'youtube',
    threads: 'threads',
    tiktok: 'tiktok',
    discord: 'discord',
    telegram: 'telegram',
    reddit: 'reddit',
    medium: 'medium',
    slack: 'slack',
    matrix: 'matrix',
    discourse: 'discourse',
    pinterest: 'pinterest',
    micropub: 'micropub',
    misskey: 'misskey',
    pixelfed: 'pixelfed',
    devto: 'devto',
    'dev.to': 'devto',
    dailydev: 'dailydev',
    'daily.dev': 'dailydev',
    ghost: 'ghost',
    hashnode: 'hashnode',
    wordpress: 'wordpress',
    wp: 'wordpress',
    lemmy: 'lemmy',
    nostr: 'nostr',
    manual: 'manual-message',
    'manual-message': 'manual-message',
    generic: 'manual-message',
    custom: 'manual-message',
}

function resolveNetworkProfile(raw: unknown, fallbackName?: string): string {
    const check = (value: string): string | undefined => {
        const cleaned = value.trim().toLowerCase().replace(/\s+/gu, '')
        if (cleaned === '') return undefined
        if (cleaned === 'manual-message' || builtInProviderIds.has(cleaned)) return cleaned
        return networkAliases[cleaned]
    }
    if (typeof raw === 'string' && raw.trim() !== '') {
        const direct = check(raw)
        if (direct !== undefined) return direct
        return 'manual-message'
    }
    if (fallbackName !== undefined) {
        const inferred = check(fallbackName)
        if (inferred !== undefined) return inferred
    }
    return 'manual-message'
}

function defaultChannelName(profileId: string): string {
    if (profileId === 'manual-message') return 'Manual'
    return platformLabel(profileId) ?? profileId
}

interface ChannelSummary {
    readonly id: string
    readonly name: string
    readonly state: string
    readonly profileId: string
    readonly revision: number
    readonly updatedAt: number | null
    readonly canManage: boolean
    readonly executionMode: 'automatic' | 'manual'
    readonly defaultDeliveryMode: 'automatic' | 'manual'
    readonly providerId: string | null
}

async function listAllChannels(
    api: AssistantApi,
    project: Project
): Promise<readonly ChannelSummary[]> {
    const body = await ok(api, 'GET', `/api/projects/${encode(project.id)}/channels`)
    return records(body.channels).map(row => {
        const execution = isRecord(row.execution) ? row.execution : null
        return {
            id: requiredText(row.id, 'a channel id'),
            name: typeof row.name === 'string' ? row.name : '',
            state: typeof row.state === 'string' ? row.state : 'active',
            profileId: typeof row.profileId === 'string' ? row.profileId : 'manual-message',
            revision: typeof row.revision === 'number' ? row.revision : 1,
            updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : null,
            canManage: row.canManage === true,
            executionMode: row.executionMode === 'manual' ? 'manual' : 'automatic',
            defaultDeliveryMode: row.defaultDeliveryMode === 'automatic' ? 'automatic' : 'manual',
            providerId:
                execution?.kind === 'built_in' && typeof execution.contractId === 'string'
                    ? execution.contractId
                    : null,
        }
    })
}

function findChannelByState(
    channels: readonly ChannelSummary[],
    wanted: unknown,
    state: 'active' | 'archived' | 'any' = 'active'
): ChannelSummary {
    const pool = state === 'any' ? channels : channels.filter(channel => channel.state === state)
    const text = requiredText(wanted, 'a channel')
    const byId = pool.find(channel => channel.id === text)
    if (byId !== undefined) return byId
    const lower = text.toLowerCase()
    const byName = pool.filter(channel => channel.name.toLowerCase() === lower)
    if (byName.length === 1) return byName[0]!
    const byPart = pool.filter(channel => channel.name.toLowerCase().includes(lower))
    if (byPart.length === 1) return byPart[0]!
    const names = pool.map(channel => `${channel.name} [${channel.id}]`).join(', ')
    throw new AssistantToolError(
        byName.length > 1 || byPart.length > 1
            ? `Several channels match "${text}". Use the channel id: ${names}.`
            : `No ${state === 'archived' ? 'archived ' : ''}channel "${text}". Channels: ${names || 'none'}.`
    )
}

function channelTarget(channel: ChannelSummary) {
    return organizerTarget({
        id: channel.id,
        name: channel.name || channel.id,
        revision: channel.revision,
        updatedAt: channel.updatedAt,
        detail: channel.profileId,
    })
}

const weekdayNames = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
] as const

const weekdayLookup: Readonly<Record<string, number>> = {
    '0': 0,
    sun: 0,
    sunday: 0,
    dim: 0,
    dimanche: 0,
    '1': 1,
    mon: 1,
    monday: 1,
    lun: 1,
    lundi: 1,
    '2': 2,
    tue: 2,
    tues: 2,
    tuesday: 2,
    mar: 2,
    mardi: 2,
    '3': 3,
    wed: 3,
    wednesday: 3,
    mer: 3,
    mercredi: 3,
    '4': 4,
    thu: 4,
    thur: 4,
    thurs: 4,
    thursday: 4,
    jeu: 4,
    jeudi: 4,
    '5': 5,
    fri: 5,
    friday: 5,
    ven: 5,
    vendredi: 5,
    '6': 6,
    sat: 6,
    saturday: 6,
    sam: 6,
    samedi: 6,
}

function parseWeekday(value: unknown): number {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6)
        return value
    if (typeof value === 'string') {
        const key = value.trim().toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
        const matched = weekdayLookup[key]
        if (matched !== undefined) return matched
    }
    throw new AssistantToolError(
        `Invalid weekday "${String(value)}". Use Sunday..Saturday (or 0..6).`
    )
}

function parseTimeOfDay(value: unknown): number {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1439)
        return value
    if (typeof value === 'string') {
        const match = /^(\d{1,2})\s*[:hH]\s*(\d{2})?$/u.exec(value.trim())
        if (match !== null) {
            const hour = Number(match[1])
            const minute = match[2] === undefined ? 0 : Number(match[2])
            if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) return hour * 60 + minute
        }
    }
    throw new AssistantToolError(`Invalid time "${String(value)}". Write it as HH:MM (24-hour).`)
}

function formatMinuteOfDay(minuteOfDay: number): string {
    const hour = Math.floor(minuteOfDay / 60)
    const minute = minuteOfDay % 60
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

interface ParsedSlot {
    readonly weekday: number
    readonly minuteOfDay: number
}

function parseSlotsInput(value: unknown): ParsedSlot[] {
    if (!Array.isArray(value))
        throw new AssistantToolError('slots must be an array of { weekday, time }.')
    const seen = new Set<string>()
    const parsed: ParsedSlot[] = []
    for (const item of value) {
        if (!isRecord(item))
            throw new AssistantToolError('Each slot needs weekday and time (HH:MM).')
        const weekday = parseWeekday(item.weekday)
        const minuteOfDay =
            item.minuteOfDay !== undefined
                ? parseTimeOfDay(item.minuteOfDay)
                : parseTimeOfDay(item.time)
        const key = `${weekday}:${minuteOfDay}`
        if (seen.has(key)) continue
        seen.add(key)
        parsed.push({ weekday, minuteOfDay })
    }
    return parsed.sort((a, b) => a.weekday - b.weekday || a.minuteOfDay - b.minuteOfDay)
}

function formatCadenceSummary(rules: Json | null): string {
    if (rules === null) return 'no limits and no usual times'
    const parts: string[] = []
    if (typeof rules.dailyMax === 'number') parts.push(`at most ${rules.dailyMax}/day`)
    if (typeof rules.weeklyMax === 'number') parts.push(`at most ${rules.weeklyMax}/week`)
    if (typeof rules.minimumIntervalMs === 'number') {
        const minutes = Math.round(rules.minimumIntervalMs / 60_000)
        parts.push(
            minutes >= 60 && minutes % 60 === 0
                ? `at least ${minutes / 60}h apart`
                : `at least ${minutes} min apart`
        )
    }
    const slots = records(rules.slots).map(
        slot =>
            `${weekdayNames[Number(slot.weekday)] ?? String(slot.weekday)} ${formatMinuteOfDay(Number(slot.minuteOfDay))}`
    )
    if (slots.length > 0) parts.push(`usual times: ${slots.join(', ')}`)
    if (typeof rules.timeZone === 'string' && rules.timeZone !== '')
        parts.push(`(${rules.timeZone})`)
    return parts.length === 0 ? 'no limits and no usual times' : parts.join('; ')
}

function parseOptionalPositiveLimit(value: unknown, field: string): number | null | undefined {
    if (value === undefined) return undefined
    if (value === null || value === 0) return null
    if (typeof value === 'number' && Number.isInteger(value) && value >= 1) return value
    throw new AssistantToolError(`${field} must be a positive whole number, or null to clear it.`)
}

function parseMinimumIntervalMs(input: Json): number | null | undefined {
    if (input.minimumIntervalMinutes !== undefined) {
        const mins = parseOptionalPositiveLimit(
            input.minimumIntervalMinutes,
            'minimumIntervalMinutes'
        )
        return mins === undefined || mins === null ? mins : mins * 60_000
    }
    if (input.minimumIntervalHours !== undefined) {
        if (input.minimumIntervalHours === null || input.minimumIntervalHours === 0) return null
        if (
            typeof input.minimumIntervalHours === 'number' &&
            Number.isFinite(input.minimumIntervalHours) &&
            input.minimumIntervalHours > 0
        )
            return Math.round(input.minimumIntervalHours * 3_600_000)
        throw new AssistantToolError(
            'minimumIntervalHours must be a positive number, or null to clear it.'
        )
    }
    return undefined
}

function normalizeHttpsUrl(raw: string, field: string): string {
    const trimmed = raw.trim()
    if (trimmed === '') throw new AssistantToolError(`Provide ${field}.`)
    const withScheme = /^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`
    let parsed: URL
    try {
        parsed = new URL(withScheme)
    } catch {
        throw new AssistantToolError(`That is not a valid web address for ${field}.`)
    }
    if (parsed.protocol !== 'https:')
        throw new AssistantToolError(`Use a public HTTPS address for ${field}.`)
    if (parsed.username !== '' || parsed.password !== '')
        throw new AssistantToolError(`Do not include credentials in ${field}.`)
    if (parsed.hash !== '') throw new AssistantToolError(`Remove the # fragment from ${field}.`)
    return parsed.toString()
}

interface ProjectDetails extends Project {
    readonly websiteUrl: string | null
    readonly imageUrl: string | null
    readonly imageSource: string | null
}

async function readProjectDetails(api: AssistantApi, project: Project): Promise<ProjectDetails> {
    const body = await ok(api, 'GET', '/api/projects')
    const found = records(body.projects).find(item => item.id === project.id)
    return {
        ...project,
        name: typeof found?.name === 'string' ? found.name : project.name,
        timeZone: typeof found?.timeZone === 'string' ? found.timeZone : project.timeZone,
        websiteUrl: typeof found?.websiteUrl === 'string' ? found.websiteUrl : null,
        imageUrl: typeof found?.imageUrl === 'string' ? found.imageUrl : null,
        imageSource: typeof found?.imageSource === 'string' ? found.imageSource : null,
    }
}

interface FeedSummary {
    readonly id: string
    readonly url: string
    readonly title: string | null
    readonly enabled: boolean
    readonly lastError: string | null
    readonly updatedAt: number | null
}

async function readProjectFeeds(api: AssistantApi, project: Project) {
    const body = await ok(api, 'GET', `/api/projects/${encode(project.id)}/feeds`)
    const feeds: FeedSummary[] = records(body.feeds).map(row => ({
        id: requiredText(row.id, 'a feed id'),
        url: requiredText(row.url, 'a feed url'),
        title: typeof row.title === 'string' ? row.title : null,
        enabled: row.enabled !== false,
        lastError: typeof row.lastError === 'string' ? row.lastError : null,
        updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : null,
    }))
    return {
        feeds,
        enabled: body.enabled === true,
        installationEnabled: body.installationEnabled === true,
        canManage: body.canManage === true,
    }
}

function findFeed(feeds: readonly FeedSummary[], wanted: unknown): FeedSummary {
    const text = requiredText(wanted, 'a feed')
    const byId = feeds.find(feed => feed.id === text)
    if (byId !== undefined) return byId
    const lower = text.toLowerCase()
    const byExact = feeds.filter(
        feed =>
            feed.url.toLowerCase() === lower ||
            (feed.title !== null && feed.title.toLowerCase() === lower)
    )
    if (byExact.length === 1) return byExact[0]!
    const byPart = feeds.filter(
        feed =>
            feed.url.toLowerCase().includes(lower) ||
            (feed.title !== null && feed.title.toLowerCase().includes(lower))
    )
    if (byPart.length === 1) return byPart[0]!
    const listed = feeds
        .map(feed => `${feed.title ?? feed.url} (${feed.url}) [${feed.id}]`)
        .join(', ')
    throw new AssistantToolError(
        byExact.length > 1 || byPart.length > 1
            ? `Several feeds match "${text}". Use the feed id from list_feeds: ${listed}.`
            : `No feed "${text}". Feeds: ${listed || 'none'}.`
    )
}

async function manualChannelExplanationOnce(
    api: AssistantApi,
    hadManualChannel: boolean
): Promise<string> {
    if (hadManualChannel) return ''
    if ((await api.manualExplainedBefore?.()) === true) return ''
    const alerts = await api.alertChannels?.()
    const reminderLine = api.hasReminders
        ? ' When they say when, plan the post for that time with schedule_publications: Postdot tells them when it is time, so no reminder is needed beside it.'
        : ''
    const ringLine =
        alerts === undefined
            ? ''
            : alerts.length === 0
              ? ' Say plainly that right now nothing can ring on their phone (no phone or alert channel is set up for alerts).'
              : alerts.includes('mobile')
                ? ' Their phone can ring when a reminder arrives.'
                : ` Say plainly that nothing can ring on their phone right now (alerts only go to ${alerts.join(', ')}).`
    return `\nExplain once, briefly: because this channel is published by hand, Postdot will not post it automatically; at the scheduled time, they post it themselves.${reminderLine}${ringLine}`
}

async function checkEditorAccess(api: AssistantApi, project: Project, what: string): Promise<void> {
    const response = await api.call('GET', `/api/projects/${encode(project.id)}/membership`)
    if (response.status !== 200 || !isRecord(response.body)) return
    const membership = isRecord(response.body.membership) ? response.body.membership : null
    if (membership !== null && membership.role === 'viewer')
        throw new AssistantToolError(`Only project editors can manage ${what}.`)
}

/** Captures the approval snapshot for any channel, project-settings or feed write tool. */
export async function captureSettingsApprovalSnapshot(
    name: string,
    input: Json,
    api: AssistantApi,
    project: Project,
    cross: { readonly crossProject?: true }
): Promise<AssistantApprovalSnapshot> {
    if (name === createChannelToolName) {
        await checkEditorAccess(api, project, 'channels')
        const channels = await listAllChannels(api, project)
        const profile = resolveNetworkProfile(
            input.network,
            typeof input.name === 'string' ? input.name : undefined
        )
        const displayName =
            typeof input.name === 'string' && input.name.trim() !== ''
                ? input.name.trim().slice(0, 120)
                : defaultChannelName(profile)
        const existing = channels.find(
            channel =>
                channel.state === 'active' &&
                channel.name.toLowerCase() === displayName.toLowerCase()
        )
        if (existing !== undefined)
            throw new AssistantToolError(
                `Channel "${existing.name}" (id ${existing.id}, ${existing.profileId}, ${existing.executionMode}) already exists in ${project.name}. Nothing was created.`
            )
        const manual = profile === 'manual-message' ? true : input.manual !== false
        const mode = manual ? 'manual' : 'automatic'
        return {
            project,
            ...cross,
            targets: [newOrganizerTarget(displayName)],
            summaryLines: [`${defaultChannelName(profile)} (${mode})`],
        }
    }

    if (name === renameChannelToolName) {
        await checkEditorAccess(api, project, 'channels')
        const channels = await listAllChannels(api, project)
        const channel = findChannelByState(channels, input.channel, 'active')
        const nextName = requiredText(input.name, 'a new channel name').slice(0, 120)
        return {
            project,
            ...cross,
            targets: [channelTarget(channel)],
            summaryLines: [nextName],
        }
    }

    if (name === archiveChannelToolName) {
        await checkEditorAccess(api, project, 'channels')
        const channels = await listAllChannels(api, project)
        const channel = findChannelByState(channels, input.channel, 'active')
        return {
            project,
            ...cross,
            targets: [channelTarget(channel)],
        }
    }

    if (name === restoreChannelToolName) {
        await checkEditorAccess(api, project, 'channels')
        const channels = await listAllChannels(api, project)
        const channel = findChannelByState(channels, input.channel, 'archived')
        return {
            project,
            ...cross,
            targets: [channelTarget(channel)],
        }
    }

    if (name === setChannelCadenceToolName) {
        await checkEditorAccess(api, project, 'channels')
        const channels = await listAllChannels(api, project)
        const channel = findChannelByState(channels, input.channel, 'active')
        const dailyMax = parseOptionalPositiveLimit(input.dailyMax, 'dailyMax')
        const weeklyMax = parseOptionalPositiveLimit(input.weeklyMax, 'weeklyMax')
        const minimumIntervalMs = parseMinimumIntervalMs(input)
        const slots = input.slots === undefined ? undefined : parseSlotsInput(input.slots)
        const timeZone =
            typeof input.timeZone === 'string' && input.timeZone.trim() !== ''
                ? input.timeZone.trim()
                : undefined
        if (timeZone !== undefined && !isValidProjectTimeZone(timeZone))
            throw new AssistantToolError(`"${timeZone}" is not a valid IANA time zone.`)
        if (
            dailyMax === undefined &&
            weeklyMax === undefined &&
            minimumIntervalMs === undefined &&
            slots === undefined &&
            timeZone === undefined
        )
            throw new AssistantToolError(
                'Provide at least one cadence limit (dailyMax, weeklyMax, minimumIntervalMinutes/Hours) or usual times (slots).'
            )
        const preview = formatCadenceSummary({
            ...(dailyMax === undefined ? {} : { dailyMax }),
            ...(weeklyMax === undefined ? {} : { weeklyMax }),
            ...(minimumIntervalMs === undefined ? {} : { minimumIntervalMs }),
            ...(slots === undefined ? {} : { slots }),
            ...(timeZone === undefined ? {} : { timeZone }),
        })
        return {
            project,
            ...cross,
            targets: [channelTarget(channel)],
            summaryLines: [preview],
        }
    }

    if (name === connectChannelToolName) {
        await checkEditorAccess(api, project, 'channels')
        const channels = await listAllChannels(api, project)
        const active = channels.filter(channel => channel.state === 'active')
        let channel: ChannelSummary | undefined
        if (typeof input.channel === 'string' && input.channel.trim() !== '') {
            channel = active.find(
                item =>
                    item.id === input.channel ||
                    item.name.toLowerCase() === String(input.channel).trim().toLowerCase()
            )
        }
        const profile =
            channel?.providerId ??
            resolveNetworkProfile(
                input.network ?? input.channel,
                typeof input.name === 'string' ? input.name : undefined
            )
        const displayName =
            channel?.name ??
            (typeof input.name === 'string' && input.name.trim() !== ''
                ? input.name.trim().slice(0, 120)
                : defaultChannelName(profile))
        return {
            project,
            ...cross,
            targets: [channel ? channelTarget(channel) : newOrganizerTarget(displayName)],
            summaryLines: [defaultChannelName(profile)],
        }
    }

    if (name === updateProjectSettingsToolName) {
        await checkEditorAccess(api, project, 'project settings')
        const current = await readProjectDetails(api, project)
        const nextName =
            typeof input.name === 'string' && input.name.trim() !== ''
                ? input.name.trim().slice(0, 200)
                : undefined
        const nextTimeZone =
            typeof input.timeZone === 'string' && input.timeZone.trim() !== ''
                ? input.timeZone.trim()
                : undefined
        if (nextTimeZone !== undefined && !isValidProjectTimeZone(nextTimeZone))
            throw new AssistantToolError(
                `"${nextTimeZone}" is not a valid IANA time zone (for example Europe/Paris or America/New_York).`
            )
        const clearingWebsite =
            input.websiteUrl === null ||
            (typeof input.websiteUrl === 'string' && input.websiteUrl.trim() === '')
        const nextWebsite =
            typeof input.websiteUrl === 'string' && input.websiteUrl.trim() !== ''
                ? normalizeHttpsUrl(input.websiteUrl, 'websiteUrl')
                : clearingWebsite
                  ? null
                  : undefined
        const useSiteIcon = input.useSiteIcon === true
        const removeIcon = input.removeIcon === true
        if (
            nextName === undefined &&
            nextTimeZone === undefined &&
            nextWebsite === undefined &&
            !useSiteIcon &&
            !removeIcon
        )
            throw new AssistantToolError(
                'Provide at least one project setting to change: name, timeZone, websiteUrl, useSiteIcon, or removeIcon.'
            )
        const summaryLines: string[] = []
        if (nextName !== undefined) summaryLines.push(nextName)
        if (nextTimeZone !== undefined) summaryLines.push(nextTimeZone)
        if (nextWebsite === null) summaryLines.push('Clear website')
        if (useSiteIcon) summaryLines.push('Icon from website')
        if (removeIcon) summaryLines.push('Remove icon')
        return {
            project,
            ...cross,
            targets: [
                organizerTarget({
                    id: current.id,
                    name: current.name,
                    revision: null,
                    updatedAt: null,
                    detail: 'project',
                }),
            ],
            ...(typeof nextWebsite === 'string' ? { url: nextWebsite } : {}),
            ...(summaryLines.length === 0 ? {} : { summaryLines }),
        }
    }

    if (name === addFeedToolName) {
        const { feeds, canManage } = await readProjectFeeds(api, project)
        if (!canManage) throw new AssistantToolError('Only project editors can manage feeds.')
        const url = normalizeHttpsUrl(requiredText(input.url, 'a feed URL'), 'a feed URL')
        const existing = feeds.find(feed => feed.url === url)
        if (existing !== undefined)
            throw new AssistantToolError(
                `This feed is already followed in ${project.name}: ${existing.title ?? existing.url} (id ${existing.id}). Nothing was added.`
            )
        const title =
            typeof input.title === 'string' && input.title.trim() !== ''
                ? input.title.trim().slice(0, 300)
                : new URL(url).hostname
        return {
            project,
            ...cross,
            targets: [newOrganizerTarget(title)],
            url,
        }
    }

    if (name === removeFeedToolName) {
        const { feeds, canManage } = await readProjectFeeds(api, project)
        if (!canManage) throw new AssistantToolError('Only project editors can manage feeds.')
        const feed = findFeed(feeds, input.feed)
        return {
            project,
            ...cross,
            targets: [
                organizerTarget({
                    id: feed.id,
                    name: feed.title ?? feed.url,
                    revision: null,
                    updatedAt: feed.updatedAt,
                    detail: 'feed',
                }),
            ],
            url: feed.url,
        }
    }

    throw new AssistantToolError(`Unsupported settings action ${name}.`)
}

export const settingsManageTools: readonly AssistantToolSpec<
    string | DisplayResult | ConnectionLinkToolResult
>[] = [
    {
        name: createChannelToolName,
        description:
            'Create a channel in a project. Use manual: true (the default) when the person publishes by hand ("it is for X, I post myself"); it still gets that network’s rules and preview. Use manual: false when they want to connect an account to publish automatically, then call connect_channel. Never ask for a password or API key.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                name: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 120,
                    description: 'Channel name, for example "X", "LinkedIn", "Blog".',
                },
                network: {
                    type: 'string',
                    maxLength: 60,
                    description:
                        'Network name (x, linkedin, bluesky, mastodon, instagram, facebook, youtube, threads, tiktok, discord, telegram, reddit, devto, ghost, wordpress, medium, slack, pinterest, etc.) or "manual-message" for a generic channel.',
                },
                manual: {
                    type: 'boolean',
                    description:
                        'True when the person posts by hand (default). False when they want to connect an account for automatic publishing.',
                },
            },
            required: ['project'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const before = await listAllChannels(api, project)
            const activeBefore = before.filter(channel => channel.state === 'active')
            const profile = resolveNetworkProfile(
                input.network,
                typeof input.name === 'string' ? input.name : undefined
            )
            const displayName =
                typeof input.name === 'string' && input.name.trim() !== ''
                    ? input.name.trim().slice(0, 120)
                    : defaultChannelName(profile)
            const existing = activeBefore.find(
                channel => channel.name.toLowerCase() === displayName.toLowerCase()
            )
            if (existing !== undefined) {
                return `Channel "${existing.name}" (id ${existing.id}, ${existing.profileId}, ${existing.executionMode}) already exists in ${project.name}. Nothing was created.`
            }
            const executionMode =
                profile === 'manual-message' || input.manual !== false ? 'manual' : 'automatic'
            const made = await ok(api, 'POST', `/api/projects/${encode(project.id)}/channels`, {
                name: displayName,
                profile,
                executionMode,
            })
            const channel = isRecord(made.channel) ? made.channel : {}
            const channelId = requiredText(channel.id, 'a channel id')
            const channelName = typeof channel.name === 'string' ? channel.name : displayName
            const hadManual = activeBefore.some(item => item.executionMode === 'manual')
            const manualNote =
                executionMode === 'manual' ? await manualChannelExplanationOnce(api, hadManual) : ''

            // If this is the project's first channel (manual) and a taken post was waiting for a
            // channel, place that exact text onto this channel as an unscheduled draft right away.
            let placedBlock: AssistantBlock | undefined
            let placedNote = ''
            if (executionMode === 'manual' && activeBefore.length === 0) {
                const waiting = await api.call(
                    'GET',
                    `/api/projects/${encode(project.id)}/post-versions?waiting=true`
                )
                const sets =
                    waiting.status === 200 && isRecord(waiting.body)
                        ? records(waiting.body.sets)
                        : []
                const [latest] = sets
                if (latest !== undefined && typeof latest.id === 'string') {
                    const placed = await api.call(
                        'POST',
                        `/api/projects/${encode(project.id)}/post-versions/${encode(latest.id)}/channels`,
                        { channels: [channelId] }
                    )
                    if (placed.status === 200 && isRecord(placed.body)) {
                        placedBlock = {
                            kind: 'versions',
                            projectId: project.id,
                            versionsId: latest.id,
                        }
                        placedNote = `\nPlaced the taken post (“${String(latest.subject ?? '')}”) on ${channelName} as an unscheduled draft without rewriting it. They now see it with its button to plan it: nothing is planned yet. Do not rewrite it or call create_draft.`
                    }
                }
            }

            const connectHint =
                executionMode === 'automatic'
                    ? ' No account is connected yet: call connect_channel to give the person the connection link or page.'
                    : ''
            const summary = `Created ${executionMode} channel "${channelName}" (id ${channelId}, ${profile}) in ${project.name}.${connectHint} To undo, call archive_channel.${placedNote}${manualNote} | ${studioProjectPath(project.id)}/channels`
            return placedBlock === undefined ? summary : display(summary, placedBlock)
        },
    },
    {
        name: renameChannelToolName,
        description: 'Rename an active channel in a project.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                channel: { type: 'string', description: 'Channel name or id from list_channels.' },
                name: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 120,
                    description: 'The new channel name.',
                },
            },
            required: ['project', 'channel', 'name'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const channels = await listAllChannels(api, project)
            const channel = findChannelByState(
                channels,
                snapshot?.targets[0]?.id ?? input.channel,
                'active'
            )
            const nextName = requiredText(input.name, 'a new channel name').slice(0, 120)
            if (channel.name === nextName)
                return `Channel "${channel.name}" (id ${channel.id}) already has that name.`
            const body = await ok(
                api,
                'PATCH',
                `/api/projects/${encode(project.id)}/channels/${encode(channel.id)}`,
                { name: nextName, expectedRevision: channel.revision }
            )
            const updated = isRecord(body.channel) ? body.channel : {}
            const savedName = typeof updated.name === 'string' ? updated.name : nextName
            return `Renamed channel "${channel.name}" to "${savedName}" (id ${channel.id}). To undo, rename it back to "${channel.name}". | ${studioProjectPath(project.id)}/channels`
        },
    },
    {
        name: archiveChannelToolName,
        description:
            'Archive an active channel (for example to undo creating one). Archived channels can be restored anytime with restore_channel.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                channel: { type: 'string', description: 'Channel name or id.' },
            },
            required: ['project', 'channel'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const channels = await listAllChannels(api, project)
            const channel = findChannelByState(
                channels,
                snapshot?.targets[0]?.id ?? input.channel,
                'active'
            )
            await ok(
                api,
                'POST',
                `/api/projects/${encode(project.id)}/channels/${encode(channel.id)}/archive`,
                { expectedRevision: channel.revision }
            )
            return `Archived channel "${channel.name}" (id ${channel.id}). To undo, call restore_channel with "${channel.id}". | ${studioProjectPath(project.id)}/channels`
        },
    },
    {
        name: restoreChannelToolName,
        description: 'Restore an archived channel back to active.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                channel: { type: 'string', description: 'Archived channel name or id.' },
            },
            required: ['project', 'channel'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const channels = await listAllChannels(api, project)
            const channel = findChannelByState(
                channels,
                snapshot?.targets[0]?.id ?? input.channel,
                'archived'
            )
            await ok(
                api,
                'POST',
                `/api/projects/${encode(project.id)}/channels/${encode(channel.id)}/restore`,
                { expectedRevision: channel.revision }
            )
            return `Restored channel "${channel.name}" (id ${channel.id}). | ${studioProjectPath(project.id)}/channels`
        },
    },
    {
        name: getChannelCadenceToolName,
        description:
            'Read a channel’s posting rhythm limits (daily max, weekly max, minimum gap) and usual weekly posting times.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                channel: { type: 'string', description: 'Channel name or id.' },
            },
            required: ['project', 'channel'],
            additionalProperties: false,
        },
        approval: false,
        async run(input, api) {
            const project = await resolveProject(api, input.project)
            const channels = await listAllChannels(api, project)
            const channel = findChannelByState(channels, input.channel, 'active')
            const body = await ok(
                api,
                'GET',
                `/api/projects/${encode(project.id)}/channels/${encode(channel.id)}/cadence`
            )
            const rules = isRecord(body.rules) ? body.rules : null
            return `${channel.name} (id ${channel.id}): ${formatCadenceSummary(rules)}.`
        },
    },
    {
        name: setChannelCadenceToolName,
        description:
            'Set a channel’s posting rhythm (dailyMax, weeklyMax, minimumIntervalHours or minimumIntervalMinutes) and/or usual weekly posting times (slots: weekday + HH:MM). Omitted fields stay as they are; pass null to clear a limit or [] to clear usual times.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                channel: { type: 'string', description: 'Channel name or id.' },
                dailyMax: {
                    type: ['integer', 'null'],
                    minimum: 1,
                    description: 'Maximum posts per day, or null to clear.',
                },
                weeklyMax: {
                    type: ['integer', 'null'],
                    minimum: 1,
                    description: 'Maximum posts per week, or null to clear.',
                },
                minimumIntervalHours: {
                    type: ['number', 'null'],
                    description: 'Minimum hours between two posts, or null to clear.',
                },
                minimumIntervalMinutes: {
                    type: ['integer', 'null'],
                    description: 'Minimum minutes between two posts, or null to clear.',
                },
                slots: {
                    type: 'array',
                    description:
                        'Weekly usual posting times, replacing the existing list. Pass [] to clear.',
                    items: {
                        type: 'object',
                        properties: {
                            weekday: {
                                type: 'string',
                                description:
                                    'Day of the week (Monday..Sunday, or 0 for Sunday through 6 for Saturday).',
                            },
                            time: {
                                type: 'string',
                                description:
                                    'Local time as HH:MM in 24-hour format (e.g. "09:00").',
                            },
                        },
                        required: ['weekday', 'time'],
                        additionalProperties: false,
                    },
                },
                timeZone: {
                    type: 'string',
                    description: 'Optional IANA time zone for these limits and times.',
                },
            },
            required: ['project', 'channel'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const channels = await listAllChannels(api, project)
            const channel = findChannelByState(
                channels,
                snapshot?.targets[0]?.id ?? input.channel,
                'active'
            )
            const before = await ok(
                api,
                'GET',
                `/api/projects/${encode(project.id)}/channels/${encode(channel.id)}/cadence`
            )
            if (before.canManage === false)
                throw new AssistantToolError(
                    'Only project editors can change this channel’s rhythm and times.'
                )
            const rules = isRecord(before.rules) ? before.rules : null
            const expectedRevision = typeof rules?.revision === 'number' ? rules.revision : 0
            const previousSummary = formatCadenceSummary(rules)
            const dailyMax =
                input.dailyMax !== undefined
                    ? parseOptionalPositiveLimit(input.dailyMax, 'dailyMax')!
                    : typeof rules?.dailyMax === 'number'
                      ? rules.dailyMax
                      : null
            const weeklyMax =
                input.weeklyMax !== undefined
                    ? parseOptionalPositiveLimit(input.weeklyMax, 'weeklyMax')!
                    : typeof rules?.weeklyMax === 'number'
                      ? rules.weeklyMax
                      : null
            const intervalInput = parseMinimumIntervalMs(input)
            const minimumIntervalMs =
                intervalInput !== undefined
                    ? intervalInput
                    : typeof rules?.minimumIntervalMs === 'number'
                      ? rules.minimumIntervalMs
                      : null
            const slots = input.slots === undefined ? undefined : parseSlotsInput(input.slots)
            const timeZone =
                typeof input.timeZone === 'string' && input.timeZone.trim() !== ''
                    ? input.timeZone.trim()
                    : typeof rules?.timeZone === 'string'
                      ? rules.timeZone
                      : project.timeZone
            const saved = await ok(
                api,
                'PUT',
                `/api/projects/${encode(project.id)}/channels/${encode(channel.id)}/cadence`,
                {
                    expectedRevision,
                    timeZone,
                    dailyMax,
                    weeklyMax,
                    minimumIntervalMs,
                    ...(slots === undefined ? {} : { slots }),
                }
            )
            return `Updated ${channel.name} (id ${channel.id}): ${formatCadenceSummary(saved)}. Before: ${previousSummary}. | ${studioProjectPath(project.id)}/channels`
        },
    },
    {
        name: connectChannelToolName,
        description:
            'Give the person a one-time 15-minute link to connect their account to a channel (Bluesky, Facebook, Instagram, LinkedIn, Mastodon, X, YouTube), or point them to Studio’s channel page for networks that connect there. Creates an automatic channel first if none exists yet for that network. Connecting stays with the person: never ask for or accept a password, API key or token in chat.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                channel: {
                    type: 'string',
                    description: 'Existing automatic channel name or id, if already created.',
                },
                network: {
                    type: 'string',
                    maxLength: 60,
                    description:
                        'Network to connect (x, linkedin, bluesky, mastodon, instagram, facebook, youtube, etc.) when no automatic channel exists yet.',
                },
                name: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 120,
                    description: 'Optional channel name if a new automatic channel is created.',
                },
                handle: {
                    type: 'string',
                    maxLength: 253,
                    description:
                        'Bluesky only: the public account handle (e.g. name.bsky.social). Never a password.',
                },
                instanceUrl: {
                    type: 'string',
                    maxLength: 2_048,
                    description:
                        'Mastodon only: the server address (e.g. https://mastodon.social). Never a password.',
                },
            },
            required: ['project'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            for (const field of ['handle', 'instanceUrl'] as const) {
                const value = input[field]
                if (typeof value === 'string' && looksLikeAssistantMemoryCredential(value))
                    throw new AssistantToolError(
                        'Never pass a password, API key or token here. Connecting an account happens on the connection page.'
                    )
            }
            const project = await resolveWriteProject(input, api, snapshot)
            const channels = await listAllChannels(api, project)
            const active = channels.filter(channel => channel.state === 'active')

            let target: ChannelSummary | undefined
            if (snapshot && snapshot.targets[0] && snapshot.targets[0].id !== 'new') {
                target = active.find(channel => channel.id === snapshot.targets[0]!.id)
            } else if (typeof input.channel === 'string' && input.channel.trim() !== '') {
                const wanted = input.channel.trim().toLowerCase()
                target = active.find(
                    channel => channel.id === input.channel || channel.name.toLowerCase() === wanted
                )
            }

            if (target !== undefined && target.executionMode === 'manual') {
                const wantedProfile = resolveNetworkProfile(input.network, target.profileId)
                const autoMatch = active.find(
                    channel =>
                        channel.executionMode === 'automatic' &&
                        channel.providerId === wantedProfile
                )
                if (autoMatch !== undefined) {
                    target = autoMatch
                } else if (wantedProfile === 'manual-message') {
                    throw new AssistantToolError(
                        `"${target.name}" is a generic manual channel and cannot connect an account. Name a network (for example x, linkedin, bluesky, mastodon, instagram, facebook, youtube) to create an automatic channel for it.`
                    )
                } else {
                    target = undefined
                }
            }

            if (target === undefined) {
                const profile = resolveNetworkProfile(
                    input.network ?? input.channel,
                    typeof input.name === 'string' ? input.name : undefined
                )
                if (profile === 'manual-message' || !builtInProviderIds.has(profile))
                    throw new AssistantToolError(
                        'Name the network to connect (for example x, linkedin, bluesky, mastodon, instagram, facebook, youtube).'
                    )
                const existingAuto = active.find(
                    channel =>
                        channel.executionMode === 'automatic' && channel.providerId === profile
                )
                if (existingAuto !== undefined) {
                    target = existingAuto
                } else {
                    let channelName =
                        typeof input.name === 'string' && input.name.trim() !== ''
                            ? input.name.trim().slice(0, 120)
                            : defaultChannelName(profile)
                    if (active.some(item => item.name.toLowerCase() === channelName.toLowerCase()))
                        channelName = `${channelName} (${defaultChannelName(profile)})`
                    const made = await ok(
                        api,
                        'POST',
                        `/api/projects/${encode(project.id)}/channels`,
                        { name: channelName, profile, executionMode: 'automatic' }
                    )
                    const row = isRecord(made.channel) ? made.channel : {}
                    target = {
                        id: requiredText(row.id, 'a channel id'),
                        name: typeof row.name === 'string' ? row.name : channelName,
                        state: 'active',
                        profileId: profile,
                        revision: typeof row.revision === 'number' ? row.revision : 1,
                        updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : null,
                        canManage: true,
                        executionMode: 'automatic',
                        defaultDeliveryMode: 'manual',
                        providerId: profile,
                    }
                }
            }

            if (target.defaultDeliveryMode === 'automatic')
                return `Channel "${target.name}" (id ${target.id}) already has a connected account. | ${studioProjectPath(project.id)}/channels`

            const providerId = target.providerId
            const label =
                providerId === null ? target.name : (platformLabel(providerId) ?? providerId)
            if (providerId === null || !connectsThroughLink(providerId)) {
                return `"${target.name}" (${label}, id ${target.id}) connects on its Studio channel page rather than through a one-time link. Never ask for a password, token or API key in chat. Give the person this link so they can connect it themselves: ${studioProjectPath(project.id)}/channels`
            }

            const linkInput: Record<string, unknown> = {}
            if (typeof input.handle === 'string' && input.handle.trim() !== '')
                linkInput.handle = input.handle.trim()
            if (typeof input.instanceUrl === 'string' && input.instanceUrl.trim() !== '')
                linkInput.instanceUrl = normalizeHttpsUrl(input.instanceUrl, 'instanceUrl')
            const check = connectionLinkStart(providerId, linkInput)
            if (check === null || 'missing' in check) {
                if (providerId === 'bluesky')
                    return `Channel "${target.name}" (id ${target.id}) is ready. Ask the person for their Bluesky handle (for example name.bsky.social), then call connect_channel again to get the link. Never ask for a password.`
                if (providerId === 'mastodon')
                    return `Channel "${target.name}" (id ${target.id}) is ready. Ask the person for their Mastodon server address (for example https://mastodon.social), then call connect_channel again to get the link. Never ask for a password.`
                throw new AssistantToolError(
                    `Connecting ${label} needs a valid ${check?.missing ?? 'input'}.`
                )
            }

            const created = await ok(
                api,
                'POST',
                `/api/projects/${encode(project.id)}/channels/${encode(target.id)}/connection-links`,
                linkInput
            )
            const link = isRecord(created.link) ? created.link : {}
            const linkId = requiredText(link.id, 'a connection link id')
            const url = requiredText(created.url, 'a connection link url')
            return {
                text: `Connection link ready for "${target.name}" (${label}, channel id ${target.id}, link id ${linkId}, expires in 15 minutes): ${url}\nGive this exact link to the person so they can connect their ${label} account themselves (never ask for a password, token or key). Once they finish, you will be notified automatically and can continue.`,
                connectionLink: {
                    id: linkId,
                    channelId: target.id,
                    channelName: target.name,
                    providerId,
                },
            }
        },
    },
    {
        name: checkChannelConnectionToolName,
        description:
            'Check whether a channel’s account is now connected, or check the state of a connection link.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                channel: { type: 'string', description: 'Channel name or id.' },
                linkId: {
                    type: 'string',
                    description: 'Optional connection link id returned by connect_channel.',
                },
            },
            required: ['project', 'channel'],
            additionalProperties: false,
        },
        approval: false,
        async run(input, api) {
            const project = await resolveProject(api, input.project)
            const channels = await listAllChannels(api, project)
            const channel = findChannelByState(channels, input.channel, 'active')
            if (typeof input.linkId === 'string' && input.linkId.trim() !== '') {
                const body = await ok(
                    api,
                    'GET',
                    `/api/projects/${encode(project.id)}/channels/${encode(channel.id)}/connection-links/${encode(input.linkId.trim())}`
                )
                const link = isRecord(body.link) ? body.link : {}
                const state = String(link.state ?? 'waiting')
                const outcome =
                    typeof link.lastOutcome === 'string'
                        ? ` (last outcome: ${link.lastOutcome})`
                        : ''
                return `Connection link for "${channel.name}" is ${state}${outcome}.`
            }
            return channel.defaultDeliveryMode === 'automatic'
                ? `"${channel.name}" (id ${channel.id}) is connected and ready for automatic publishing.`
                : `"${channel.name}" (id ${channel.id}) is not connected yet (${channel.executionMode}).`
        },
    },
    {
        name: getProjectSettingsToolName,
        description: 'Read a project’s name, time zone, website and icon status.',
        parameters: {
            type: 'object',
            properties: { project: projectParameter },
            required: ['project'],
            additionalProperties: false,
        },
        approval: false,
        async run(input, api) {
            const project = await resolveProject(api, input.project)
            const details = await readProjectDetails(api, project)
            return [
                `Project ${details.name} (id ${details.id})`,
                `- Time zone: ${details.timeZone}`,
                `- Website: ${details.websiteUrl ?? 'none'}`,
                `- Icon: ${details.imageUrl === null ? 'none' : (details.imageSource ?? 'set')}`,
                `| ${studioProjectPath(details.id)}/settings`,
            ].join('\n')
        },
    },
    {
        name: updateProjectSettingsToolName,
        description:
            'Update a project’s name, time zone, website address, and/or icon taken from its website (useSiteIcon: true, or removeIcon: true to undo). Only pass the fields to change.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                name: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 200,
                    description: 'New project name.',
                },
                timeZone: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 100,
                    description: 'IANA time zone (e.g. "Europe/Paris", "America/New_York", "UTC").',
                },
                websiteUrl: {
                    type: ['string', 'null'],
                    maxLength: 2_048,
                    description:
                        'Public HTTPS website address of the project (or null / "" to clear it). Setting a website also fetches its favicon if no custom icon is set.',
                },
                useSiteIcon: {
                    type: 'boolean',
                    description:
                        'Set true to take the project icon from its website favicon (replaces any previous icon).',
                },
                removeIcon: {
                    type: 'boolean',
                    description: 'Set true to remove the project icon.',
                },
            },
            required: ['project'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const before = await readProjectDetails(api, project)
            const changes: string[] = []
            const previous: string[] = []
            const warnings: string[] = []

            if (typeof input.name === 'string' && input.name.trim() !== '') {
                const nextName = input.name.trim().slice(0, 200)
                if (nextName !== before.name) {
                    await ok(api, 'PUT', `/api/projects/${encode(project.id)}/name`, {
                        name: nextName,
                    })
                    changes.push(`name: "${nextName}"`)
                    previous.push(`name: "${before.name}"`)
                }
            }

            if (typeof input.timeZone === 'string' && input.timeZone.trim() !== '') {
                const nextTimeZone = input.timeZone.trim()
                if (!isValidProjectTimeZone(nextTimeZone))
                    throw new AssistantToolError(`"${nextTimeZone}" is not a valid IANA time zone.`)
                if (nextTimeZone !== before.timeZone) {
                    await ok(api, 'PATCH', `/api/projects/${encode(project.id)}`, {
                        timeZone: nextTimeZone,
                    })
                    changes.push(`time zone: ${nextTimeZone}`)
                    previous.push(`time zone: ${before.timeZone}`)
                }
            }

            let websiteUpdated = false
            let faviconAlreadyFetched = false
            if (input.websiteUrl !== undefined) {
                const clearing =
                    input.websiteUrl === null ||
                    (typeof input.websiteUrl === 'string' && input.websiteUrl.trim() === '')
                const nextUrl = clearing
                    ? null
                    : normalizeHttpsUrl(String(input.websiteUrl), 'websiteUrl')
                if (nextUrl !== before.websiteUrl) {
                    const saved = await ok(
                        api,
                        'PUT',
                        `/api/projects/${encode(project.id)}/website`,
                        { websiteUrl: nextUrl }
                    )
                    websiteUpdated = true
                    const savedProject = isRecord(saved.project) ? saved.project : null
                    faviconAlreadyFetched =
                        nextUrl !== null &&
                        savedProject?.imageSource === 'favicon' &&
                        savedProject?.imageUrl !== null
                    if (typeof saved.warning === 'string' && saved.warning !== '')
                        warnings.push(saved.warning)
                    changes.push(nextUrl === null ? 'website cleared' : `website: ${nextUrl}`)
                    previous.push(`website: ${before.websiteUrl ?? 'none'}`)
                }
            }

            if (input.useSiteIcon === true) {
                if (!faviconAlreadyFetched) {
                    await ok(api, 'POST', `/api/projects/${encode(project.id)}/image/favicon`, {})
                }
                changes.push('icon taken from website')
                if (!websiteUpdated) previous.push(`icon: ${before.imageSource ?? 'none'}`)
            } else if (input.removeIcon === true) {
                await ok(api, 'DELETE', `/api/projects/${encode(project.id)}/image`)
                changes.push('icon removed')
                previous.push(`icon: ${before.imageSource ?? 'none'}`)
            }

            if (changes.length === 0)
                return `Project "${before.name}" already has those settings. Nothing changed. | ${studioProjectPath(project.id)}/settings`

            const warningNote = warnings.length === 0 ? '' : ` Note: ${warnings.join(' ')}`
            return `Updated project (${changes.join(', ')}). Before: ${previous.join(', ')}.${warningNote} | ${studioProjectPath(project.id)}/settings`
        },
    },
    {
        name: listFeedsToolName,
        description:
            'List the followed sites (RSS and Atom feeds) of a project, with their ids, addresses and switch status.',
        parameters: {
            type: 'object',
            properties: { project: projectParameter },
            required: ['project'],
            additionalProperties: false,
        },
        approval: false,
        async run(input, api) {
            const project = await resolveProject(api, input.project)
            const { feeds, enabled, installationEnabled, canManage } = await readProjectFeeds(
                api,
                project
            )
            const switchNotes = [
                ...(installationEnabled
                    ? []
                    : ['Installation feed polling is currently turned off by an administrator.']),
                ...(enabled ? [] : ['Feed polling is currently turned off for this project.']),
                ...(canManage ? [] : ['Only project editors can add or remove feeds.']),
            ]
            if (feeds.length === 0)
                return [
                    `${project.name} does not follow any sites (RSS/Atom feeds) yet.`,
                    ...switchNotes,
                ].join(' ')
            const lines = feeds.map(
                feed =>
                    `- ${feed.title ?? feed.url} (${feed.url}, id ${feed.id}${feed.enabled ? '' : ', paused'}${feed.lastError ? `, last error: ${feed.lastError}` : ''})`
            )
            return [...lines, ...switchNotes].join('\n')
        },
    },
    {
        name: addFeedToolName,
        description:
            'Add a followed site (public HTTPS RSS or Atom feed) to a project. New articles appear as drafts and can wake bots that watch articles.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                url: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 2_000,
                    description: 'Public HTTPS RSS or Atom feed address.',
                },
                title: {
                    type: 'string',
                    maxLength: 300,
                    description: 'Optional display name for this followed site.',
                },
            },
            required: ['project', 'url'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const url = normalizeHttpsUrl(requiredText(input.url, 'a feed URL'), 'a feed URL')
            const title =
                typeof input.title === 'string' && input.title.trim() !== ''
                    ? input.title.trim().slice(0, 300)
                    : null
            const response = await api.call('POST', `/api/projects/${encode(project.id)}/feeds`, {
                url,
                title,
            })
            if (response.status === 409)
                return `This feed (${url}) is already followed in ${project.name}. Nothing was added.`
            if (response.status >= 400) {
                const error =
                    isRecord(response.body) && isRecord(response.body.error)
                        ? response.body.error
                        : null
                throw new AssistantToolError(
                    typeof error?.message === 'string'
                        ? error.message
                        : `Postdot answered ${response.status}`
                )
            }
            const feed = isRecord(response.body) ? response.body : {}
            const feedId = String(feed.id ?? '')
            const label = typeof feed.title === 'string' && feed.title !== '' ? feed.title : url
            const state = await readProjectFeeds(api, project)
            const switchNote = !state.installationEnabled
                ? ' Note: feed polling is currently turned off at the installation level.'
                : !state.enabled
                  ? ' Note: feed polling is currently paused for this project.'
                  : ''
            return `Added followed site "${label}" (${url}, id ${feedId}) to ${project.name}.${switchNote} To undo, call remove_feed with "${feedId}". | ${studioProjectPath(project.id)}/settings`
        },
    },
    {
        name: removeFeedToolName,
        description:
            'Stop following a site (remove an RSS or Atom feed from a project). Returns its exact address so add_feed can undo it.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                feed: {
                    type: 'string',
                    description: 'Feed id, title or URL from list_feeds.',
                },
            },
            required: ['project', 'feed'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const { feeds } = await readProjectFeeds(api, project)
            const feed = findFeed(feeds, snapshot?.targets[0]?.id ?? input.feed)
            await ok(api, 'DELETE', `/api/projects/${encode(project.id)}/feeds/${encode(feed.id)}`)
            return `Removed followed site "${feed.title ?? feed.url}" (${feed.url}, id ${feed.id}) from ${project.name}. To undo, call add_feed with url "${feed.url}"${feed.title ? ` and title "${feed.title}"` : ''}. | ${studioProjectPath(project.id)}/settings`
        },
    },
]
