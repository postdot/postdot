/** Application fields are a storage envelope, not a catalog of provider requirements. */
export interface ProviderApplicationFields {
    readonly clientId?: string | null
    readonly clientMetadataUrl?: string | null
    readonly handleResolver?: string | null
    readonly clientSecret?: string | null
}
export interface NormalizedProviderApplicationFields {
    readonly clientId: string | null
    readonly clientMetadataUrl: string | null
    readonly handleResolver: string | null
    readonly clientSecret: string | null
}
export interface ProviderApplicationPolicy<Id extends string = string> {
    readonly id: Id
    normalize(
        input: ProviderApplicationFields,
        options: { readonly preserveMissingSecret?: boolean }
    ): NormalizedProviderApplicationFields
    oauthMode(input: { readonly clientMetadataUrl: string | null }): 'loopback' | 'web' | null
    /**
     * True when the operator may turn native quote posts on for this application because the
     * platform grants them only on some API plans. Other applications refuse the setting.
     */
    readonly quotePostsSetting?: boolean
    /** True when the operator may allow reads the platform bills per request (X). */
    readonly meteredReadsEnabledSetting?: boolean
    /** True when the platform gates comments and analytics on Community Management approval. */
    readonly communityManagementEnabledSetting?: boolean
    /** True when the platform grants member-feed reads separately from that approval. */
    readonly memberFeedReadEnabledSetting?: boolean
}
