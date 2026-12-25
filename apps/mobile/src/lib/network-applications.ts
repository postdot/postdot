import type { PostdotClient } from '@postdot/client'

import { formatLocaleNumber } from './dates'
import type { MobileLocale } from './i18n'
import { formatList } from './list-format'
import { read, routesOf, type Call } from './routes'
import { studioKey, type Say, type StudioMessageKey } from './studio-messages'

/** An application of the person's own on a network, which its channels are connected through. */
export interface NetworkApplication extends Readonly<Record<OptionField, boolean>> {
    readonly id: string
    readonly providerId: string
    readonly name: string
    readonly clientId: string | null
    readonly clientMetadataUrl: string | null
    readonly handleResolver: string | null
    readonly oauthMode: 'loopback' | 'web' | null
    readonly hasClientSecret: boolean
    readonly isDefault: boolean
    readonly state: 'active' | 'disabled'
}

/** What is written of one. Absent, a field stays as it is. */
export interface ApplicationInput extends Partial<Readonly<Record<OptionField, boolean>>> {
    readonly name?: string
    readonly clientId?: string
    readonly clientSecret?: string
    readonly clientMetadataUrl?: string | null
    readonly handleResolver?: string
    readonly isDefault?: boolean
    readonly state?: NetworkApplication['state']
}

type OptionField =
    | 'quotePostsEnabled'
    | 'meteredReadsEnabled'
    | 'communityManagementEnabled'
    | 'memberFeedReadEnabled'

export interface ApplicationOption {
    readonly field: OptionField
    readonly label: StudioMessageKey
    readonly hint: StudioMessageKey
    /** Off for as long as this other one is. */
    readonly needs?: OptionField
}

export interface ApplicationPlatform {
    /** Bluesky takes the address of a document, the others an identifier and a secret. */
    readonly kind: 'secret' | 'metadata'
    readonly clientLabel?: StudioMessageKey
    readonly secretLabel?: StudioMessageKey
    readonly numeric?: boolean
    readonly options: readonly ApplicationOption[]
}

/** What each network asks for, as Studio's forms do (`providers/<network>/application.tsx`). */
export const applicationPlatforms = {
    linkedin: {
        kind: 'secret',
        options: [
            {
                field: 'communityManagementEnabled',
                label: studioKey('provider_apps_linkedin_community_management_enabled'),
                hint: studioKey('provider_apps_linkedin_community_management_enabled_help'),
            },
            {
                field: 'memberFeedReadEnabled',
                label: studioKey('provider_apps_linkedin_member_feed_read_enabled'),
                hint: studioKey('provider_apps_linkedin_member_feed_read_enabled_help'),
                needs: 'communityManagementEnabled',
            },
        ],
    },
    bluesky: { kind: 'metadata', options: [] },
    x: {
        kind: 'secret',
        options: [
            {
                field: 'quotePostsEnabled',
                label: studioKey('provider_apps_x_quote_posts'),
                hint: studioKey('provider_apps_x_quote_posts_help'),
            },
            {
                field: 'meteredReadsEnabled',
                label: studioKey('provider_apps_x_metered_reads_enabled'),
                hint: studioKey('provider_apps_x_metered_reads_enabled_help'),
            },
        ],
    },
    instagram: {
        kind: 'secret',
        numeric: true,
        clientLabel: studioKey('provider_instagram_app_id'),
        secretLabel: studioKey('provider_instagram_app_secret'),
        options: [],
    },
    facebook: {
        kind: 'secret',
        numeric: true,
        clientLabel: studioKey('provider_facebook_app_id'),
        secretLabel: studioKey('provider_facebook_app_secret'),
        options: [],
    },
    youtube: { kind: 'secret', options: [] },
} as const satisfies Readonly<Record<string, ApplicationPlatform>>

export type PlatformId = keyof typeof applicationPlatforms
export const platformIds = Object.keys(applicationPlatforms) as readonly PlatformId[]
export const isPlatform = (id: string | null): id is PlatformId =>
    id !== null && Object.hasOwn(applicationPlatforms, id)

export type SetupState = 'not_set_up' | 'needs_callback' | 'ready' | 'needs_review'

/** What a network needs before channels can be connected, and how far the installation is. */
export interface SetupRow {
    readonly providerId: string
    readonly credential: 'application' | 'token'
    readonly state: SetupState
    readonly callbackUrl: string | null
    readonly scopes: readonly string[]
    readonly review: 'none' | 'conditional' | 'required'
    readonly guide: string
    readonly application: { readonly id: string; readonly name: string } | null
}

export interface SetupTest {
    readonly step: string
    readonly checked: 'configuration' | 'credentials' | 'reachability'
    readonly detail: string | null
}

interface Setup {
    readonly publicUrl: { readonly value: string | null; readonly problem: string | null }
    readonly providers: readonly SetupRow[]
}

export interface NetworkApplications extends Setup {
    readonly applications: readonly NetworkApplication[]
}

export interface ApplicationUsage {
    readonly connectedChannelCount: number
    readonly projectCount: number
    readonly projectNames: readonly string[]
}

interface Routes {
    readonly settings: {
        readonly 'provider-applications': {
            (args: { readonly applicationId: string }): {
                readonly patch: Call<unknown, ApplicationInput>
                readonly usage: { readonly get: Call<{ readonly usage: ApplicationUsage }> }
            }
            readonly get: Call<{ readonly applications: readonly NetworkApplication[] }>
            readonly post: Call<unknown, ApplicationInput & { readonly providerId: PlatformId }>
        }
        readonly 'provider-setup': {
            (args: { readonly provider: string }): {
                readonly test: { readonly post: Call<SetupTest> }
            }
            readonly get: Call<Setup>
        }
    }
}

const settingsOf = (client: PostdotClient) => routesOf<Routes>(client).settings
const applicationOf = (client: PostdotClient, applicationId: string) =>
    settingsOf(client)['provider-applications']({ applicationId })

export async function readApplications(client: PostdotClient): Promise<NetworkApplications> {
    const settings = settingsOf(client)
    const [{ applications }, setup] = await Promise.all([
        settings['provider-applications'].get().then(read),
        settings['provider-setup'].get().then(read),
    ])
    return { applications, publicUrl: setup.publicUrl, providers: setup.providers }
}

export const addApplication = async (
    client: PostdotClient,
    providerId: PlatformId,
    input: ApplicationInput
) => void read(await settingsOf(client)['provider-applications'].post({ ...input, providerId }))

export const changeApplication = async (
    client: PostdotClient,
    applicationId: string,
    input: ApplicationInput
) => void read(await applicationOf(client, applicationId).patch(input))

export const readUsage = async (client: PostdotClient, applicationId: string) =>
    read(await applicationOf(client, applicationId).usage.get()).usage

export const testSetup = async (client: PostdotClient, provider: string) =>
    read(await settingsOf(client)['provider-setup']({ provider }).test.post())

export interface ApplicationForm extends Readonly<Record<OptionField, boolean>> {
    readonly name: string
    readonly clientId: string
    readonly clientSecret: string
    readonly local: boolean
    readonly metadataUrl: string
    readonly handleResolver: string
    readonly isDefault: boolean
}

const RESOLVER = 'https://bsky.social'

/** The form of a saved application, or of a new one. The secret is never read back. */
export function applicationForm(saved: NetworkApplication | null): ApplicationForm {
    return {
        name: saved?.name ?? '',
        clientId: saved?.clientId ?? '',
        clientSecret: '',
        local: saved === null || (saved.oauthMode !== 'web' && saved.clientMetadataUrl === null),
        metadataUrl: saved?.clientMetadataUrl ?? '',
        handleResolver: saved?.handleResolver ?? RESOLVER,
        isDefault: saved?.isDefault ?? false,
        quotePostsEnabled: saved?.quotePostsEnabled ?? false,
        meteredReadsEnabled: saved?.meteredReadsEnabled ?? false,
        communityManagementEnabled: saved?.communityManagementEnabled ?? false,
        memberFeedReadEnabled: saved?.memberFeedReadEnabled ?? false,
    }
}

export function isComplete(
    platform: PlatformId,
    form: ApplicationForm,
    saved: NetworkApplication | null
): boolean {
    if (form.name.trim() === '') return false
    if (applicationPlatforms[platform].kind === 'metadata')
        return form.local || form.metadataUrl.trim() !== ''
    return (
        form.clientId.trim() !== '' &&
        (saved?.hasClientSecret === true || form.clientSecret.trim() !== '')
    )
}

/** What the server is told: only what the network has, and the secret only when one was typed. */
export function applicationInput(platform: PlatformId, form: ApplicationForm): ApplicationInput {
    const { kind, options }: ApplicationPlatform = applicationPlatforms[platform]
    const secret = form.clientSecret.trim()
    return {
        name: form.name.trim(),
        isDefault: form.isDefault,
        ...(kind === 'metadata'
            ? {
                  clientMetadataUrl: form.local ? null : form.metadataUrl.trim(),
                  handleResolver: form.handleResolver.trim() || RESOLVER,
              }
            : {
                  clientId: form.clientId.trim(),
                  ...(secret === '' ? {} : { clientSecret: secret }),
              }),
        ...Object.fromEntries(
            options.map(({ field, needs }) => [
                field,
                form[field] && (needs === undefined || form[needs]),
            ])
        ),
    }
}

export const stateWords: Readonly<Record<SetupState, StudioMessageKey>> = {
    not_set_up: studioKey('provider_setup_state_not_set_up_label'),
    needs_callback: studioKey('provider_setup_state_callback_needed_label'),
    needs_review: studioKey('provider_setup_state_needs_review_label'),
    ready: studioKey('provider_setup_state_ready_label'),
}

export const reviewWords: Readonly<Record<SetupRow['review'], StudioMessageKey>> = {
    none: studioKey('provider_setup_review_none_note'),
    conditional: studioKey('provider_setup_review_conditional_note'),
    required: studioKey('provider_setup_review_required_note'),
}

export function publicUrlProblem({ value, problem }: Setup['publicUrl'], say: Say): string | null {
    const origin = value ?? ''
    switch (problem) {
        case 'missing':
            return say('provider_setup_public_url_missing_note')
        case 'invalid':
            return say('provider_setup_public_url_invalid_note')
        case 'localhost':
            return say('provider_setup_public_url_localhost_note', { origin })
        case 'plain_http':
            return say('provider_setup_public_url_http_note', { origin })
        default:
            return null
    }
}

const stepWords: Readonly<Record<string, StudioMessageKey>> = {
    ready: studioKey('provider_setup_test_ready_note'),
    not_configured: studioKey('provider_setup_test_not_configured_note'),
    callback_mismatch: studioKey('provider_setup_test_callback_mismatch_note'),
    unreachable: studioKey('provider_setup_test_unreachable_note'),
    wrong_client_id: studioKey('provider_setup_test_wrong_client_id_note'),
    wrong_secret: studioKey('provider_setup_test_wrong_secret_note'),
    missing_scope: studioKey('provider_setup_test_missing_scope_note'),
}
const checkedWords: Readonly<Record<SetupTest['checked'], StudioMessageKey>> = {
    credentials: studioKey('provider_setup_test_checked_credentials_note'),
    reachability: studioKey('provider_setup_test_checked_reachability_note'),
    configuration: studioKey('provider_setup_test_checked_configuration_note'),
}

/** What the test found, what it looked at, and the network's own words when it gave some. */
export function testLines({ step, checked, detail }: SetupTest, say: Say): readonly string[] {
    return [
        say(stepWords[step] ?? studioKey('provider_setup_test_not_reviewed_note')),
        say(checkedWords[checked]),
        ...(detail === null
            ? []
            : [
                  checked === 'configuration'
                      ? say('provider_setup_test_detail_address_label', { detail })
                      : say('provider_setup_test_detail_platform_label', { detail }),
              ]),
    ]
}

/** Longer than this, the names of the projects are counted instead. */
const NAMED_LENGTH = 60

/** What stops when an application is turned off. */
export function disableLoss(usage: ApplicationUsage, say: Say, locale: MobileLocale): string {
    const { connectedChannelCount, projectCount, projectNames } = usage
    if (connectedChannelCount === 0) return say('provider_apps_disable_confirm_unused')
    const one = connectedChannelCount === 1
    const count = formatLocaleNumber(locale, connectedChannelCount)
    const projects = formatList(locale, projectNames)
    const named =
        projectCount <= 3 && projectNames.length === projectCount && projects.length <= NAMED_LENGTH
    const many = formatLocaleNumber(locale, projectCount)
    const impact =
        projectCount === 0
            ? one
                ? say('provider_apps_disable_impact_one')
                : say('provider_apps_disable_impact_other', { count })
            : named
              ? one
                  ? say('provider_apps_disable_impact_one_named', { projects })
                  : say('provider_apps_disable_impact_other_named', { count, projects })
              : projectCount === 1
                ? one
                    ? say('provider_apps_disable_impact_one_project_one')
                    : say('provider_apps_disable_impact_other_project_one', { count })
                : one
                  ? say('provider_apps_disable_impact_one_projects', { projectCount: many })
                  : say('provider_apps_disable_impact_other_projects', {
                        count,
                        projectCount: many,
                    })
    return [
        impact,
        one
            ? say('provider_apps_disable_confirm_consequence_one')
            : say('provider_apps_disable_confirm_consequence'),
        say('provider_apps_disable_confirm_undo'),
    ].join('\n\n')
}
