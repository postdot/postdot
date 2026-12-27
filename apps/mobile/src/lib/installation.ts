import type { PostdotClient } from '@postdot/client'

import { MobileApiError } from './api'
import { read, routesOf, type Call } from './routes'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** What an administrator sets for the whole installation, as Studio's General page groups it. */

export interface MediaRules {
    /** Null for no budget. */
    readonly maxSourceBytes: number | null
    readonly temporaryVideoRetentionDays: number
    readonly drawDesigns: boolean
}

export type GifProvider = 'klipy' | 'giphy'

export interface GifPicker {
    readonly enabled: boolean
    readonly provider: GifProvider
    readonly hasApiKey: boolean
}

export interface LabsFeature {
    readonly id: string
    readonly enabled: boolean
    readonly name?: string
    readonly description?: string
}

export interface Telemetry {
    readonly savedEnabled: boolean
    readonly doNotTrack: boolean
    readonly endpointConfigured: boolean
}

/** Where the errors of Studio go, when an administrator chose a tracker. */
export interface ErrorReporting {
    readonly enabled: boolean
    readonly dsn: string | null
}

export interface Installation {
    readonly checkForUpdates: boolean
    readonly telemetry: Telemetry
    readonly errorReporting: ErrorReporting
    readonly postRetentionDays: number
    readonly feeds: boolean
    /** Null where the server cannot keep media or a key. */
    readonly media: MediaRules | null
    readonly gif: GifPicker | null
    readonly labs: readonly LabsFeature[]
    readonly browserAccess: 'editors' | 'owners'
    /** What lets Postdot publish again after a restore. Null when nothing is held. */
    readonly recoveryToken: string | null
}

interface Setting<T, Input> {
    readonly get: Call<T>
    readonly put: Call<unknown, Input>
}

interface Routes {
    readonly settings: {
        readonly updates: Setting<
            { readonly checkForUpdates: boolean },
            { readonly checkForUpdates: boolean }
        >
        readonly 'usage-telemetry': Setting<Telemetry, { readonly enabled: boolean }>
        readonly 'error-reporting': Setting<ErrorReporting, ErrorReporting>
        readonly trash: Setting<
            { readonly postRetentionDays: number },
            { readonly postRetentionDays: number }
        >
        readonly feeds: Setting<{ readonly enabled: boolean }, { readonly enabled: boolean }>
        readonly media: Setting<MediaRules, MediaRules>
        readonly gif: Setting<
            GifPicker,
            {
                readonly enabled: boolean
                readonly provider?: GifProvider
                readonly apiKey?: string | null
            }
        >
        readonly recovery: {
            readonly get: Call<{
                readonly held: boolean
                readonly hold?: { readonly token: string } | null
            }>
            readonly resume: {
                readonly post: Call<unknown, { readonly token: string; readonly confirm: true }>
            }
        }
        readonly labs: Setting<
            {
                readonly features: readonly LabsFeature[]
                readonly browserAccess?: { readonly access: 'editors' | 'owners' }
            },
            {
                readonly features: readonly Pick<LabsFeature, 'id' | 'enabled'>[]
                readonly browserAccess?: 'editors' | 'owners'
            }
        >
    }
}

const settingsOf = (client: PostdotClient) => routesOf<Routes>(client).settings

/** Null for what this server is not set up for; any other refusal is said. */
async function ifSetUp<T>(work: Promise<T>): Promise<T | null> {
    try {
        return await work
    } catch (error) {
        if (error instanceof MobileApiError && error.status === 503) return null
        throw error
    }
}

export async function readInstallation(client: PostdotClient): Promise<Installation> {
    const settings = settingsOf(client)
    const [updates, telemetry, errors, trash, feeds, media, gif, labs, recovery] =
        await Promise.all([
            settings.updates.get().then(read),
            settings['usage-telemetry'].get().then(read),
            settings['error-reporting'].get().then(read),
            settings.trash.get().then(read),
            settings.feeds.get().then(read),
            ifSetUp(settings.media.get().then(read)),
            ifSetUp(settings.gif.get().then(read)),
            settings.labs.get().then(read),
            ifSetUp(settings.recovery.get().then(read)),
        ])
    return {
        checkForUpdates: updates.checkForUpdates,
        telemetry,
        errorReporting: errors,
        postRetentionDays: trash.postRetentionDays,
        feeds: feeds.enabled,
        media,
        gif,
        labs: labs.features,
        browserAccess: labs.browserAccess?.access ?? 'editors',
        recoveryToken: recovery?.held === true ? (recovery.hold?.token ?? null) : null,
    }
}

export async function resumeAfterRestore(client: PostdotClient, token: string) {
    read(await settingsOf(client).recovery.resume.post({ token, confirm: true }))
}

export async function setUpdateCheck(client: PostdotClient, checkForUpdates: boolean) {
    read(await settingsOf(client).updates.put({ checkForUpdates }))
}
export async function setTelemetry(client: PostdotClient, enabled: boolean) {
    read(await settingsOf(client)['usage-telemetry'].put({ enabled }))
}
/** Without an address to send to, nothing is sent. */
export async function setErrorReporting(client: PostdotClient, { enabled, dsn }: ErrorReporting) {
    read(await settingsOf(client)['error-reporting'].put({ enabled: enabled && dsn !== null, dsn }))
}
export async function setTrashDays(client: PostdotClient, postRetentionDays: number) {
    read(await settingsOf(client).trash.put({ postRetentionDays }))
}
export async function setFeeds(client: PostdotClient, enabled: boolean) {
    read(await settingsOf(client).feeds.put({ enabled }))
}
export async function setMediaRules(client: PostdotClient, rules: MediaRules) {
    const { maxSourceBytes, temporaryVideoRetentionDays, drawDesigns } = rules
    const body = { maxSourceBytes, temporaryVideoRetentionDays, drawDesigns }
    read(await settingsOf(client).media.put(body))
}
export async function setGifPicker(
    client: PostdotClient,
    change: {
        readonly enabled: boolean
        readonly provider?: GifProvider
        readonly apiKey?: string | null
    }
) {
    read(await settingsOf(client).gif.put(change))
}

/** One switch at a time: a list read a while ago must not undo somebody else's. */
export async function setLabsFeature(client: PostdotClient, id: string, enabled: boolean) {
    read(await settingsOf(client).labs.put({ features: [{ id, enabled }] }))
}
export async function setBrowserAccess(client: PostdotClient, access: 'editors' | 'owners') {
    read(await settingsOf(client).labs.put({ features: [], browserAccess: access }))
}

/** Studio's words for the features it knows; others say what the server says of them. */
export const labsWords: Readonly<
    Record<string, { readonly name: StudioMessageKey; readonly hint: StudioMessageKey }>
> = {
    'assistant-web-search': {
        name: studioKey('labs_feature_assistant_web_search_name'),
        hint: studioKey('labs_feature_assistant_web_search_description'),
    },
    'shared-assistant-conversations': {
        name: studioKey('shared_labs_name'),
        hint: studioKey('shared_labs_description'),
    },
    'assistant-browser': {
        name: studioKey('labs_feature_assistant_browser_name'),
        hint: studioKey('labs_feature_assistant_browser_description'),
    },
    'assistant-lent-tab': {
        name: studioKey('labs_feature_lent_tab_title'),
        hint: studioKey('labs_feature_lent_tab_description'),
    },
    'studio-page-tools': {
        name: studioKey('labs_feature_page_tools_title'),
        hint: studioKey('labs_feature_page_tools_description'),
    },
    'assistant-media-generation': {
        name: studioKey('labs_feature_image_generation_title'),
        hint: studioKey('labs_feature_image_generation_description'),
    },
}

const GIGABYTE = 1_000_000_000

/** A budget typed in gigabytes: null for none, undefined for what is not one. */
export function typedBudget(typed: string): number | null | undefined {
    const text = typed.trim().replace(',', '.')
    if (text === '') return null
    const bytes = Math.round(Number(text) * GIGABYTE)
    return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined
}

/** The same budget, as somebody would type it. */
export const budgetText = (bytes: number | null): string =>
    bytes === null ? '' : String(Math.round((bytes / GIGABYTE) * 100) / 100)
