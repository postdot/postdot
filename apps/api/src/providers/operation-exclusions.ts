/**
 * API operations the MCP server deliberately does not expose, each with the reason it stays out.
 * It lives beside the provider registry because some of those operation ids name providers.
 *
 * `scripts/api-parity.test.ts` fails when an operation is neither in `mcpToolCatalog` (or a
 * provider tool spread) nor listed here, so a new API operation has to make this decision
 * instead of quietly missing a tool. Delete an entry when the operation joins the catalog.
 */
export const mcpExcludedOperationIds: Readonly<Record<string, string>> = {
    saveGoogleDriveSettings:
        'Only an administrator enters the Google client secret outside a conversation.',
    startGoogleDriveAuthorization: 'The editor opens Google Picker in their own session.',
    finishGoogleDriveAuthorization: 'Google returns to the connecting browser.',
    listGoogleDriveFiles: 'Only the connecting person sees unshared selections.',
    addGoogleDriveSource: 'Only the connecting person may share a file.',
    getProjectSourceOriginal:
        'Binary file stream with HTTP Range support for browser and phone viewers; agents read extracted text via search_sources and read_source.',
    connectSlackToken: 'A signed-in editor enters a private bot token.',
    connectNotionToken: 'A signed-in person enters a private integration secret.',
    startNotionAuthorization: 'A signed-in person authorizes their own workspace.',
    finishNotionAuthorization: 'Notion returns the person to their original browser session.',
    searchNotionPages: 'Only the connecting person may browse unshared pages.',
    addNotionSource: 'Only the connecting person may choose a page to share.',
    listGitHubConnections: 'Compatibility alias for listProjectServices.',
    connectGitHubToken:
        'Only a signed-in person may provide a token. It must never enter a tool call.',
    startGitHubDevice: 'Only a signed-in person may see a device code.',
    pollGitHubDevice: 'Only the signed-in person who started the flow can finish or cancel it.',
    checkBackup:
        'session-only: checking a backup is the first step of a restore, which a signed-in person decides in Studio.',
    forgetBackupCheck: 'session-only: it ends the restore a signed-in person prepared in Studio.',
    restoreBackup:
        'session-only: a restore replaces everything for everybody, so it asks a person for their password. On the server, postdot restore does it.',
    createBackupDownload:
        'session-only: a backup holds every account and message, so its address asks a person for their password.',
    downloadBackup: 'session-only: the address is bound to the browser session that asked for it.',
    startBackupUpload:
        'session-only: an uploaded backup is meant to be restored, which a signed-in person decides in Studio.',
    sendBackupUpload:
        'session-only: an uploaded backup is meant to be restored, which a signed-in person decides in Studio.',
    cancelBackupUpload:
        'session-only: an uploaded backup is meant to be restored, which a signed-in person decides in Studio.',
    saveBackupBucket:
        'session-only: every backup is sent to this address, so changing it asks a person for their password.',
    removeBackupBucket: 'session-only: the bucket is chosen by a signed-in person in Studio.',
    getImageDesignPreview:
        'studio-only: the thumbnail of a list of designs; seeImageDesign draws the design as it is.',
    downloadImageDesignFile:
        'binary: a .postdot file goes from one installation to another through the CLI or Studio, not through a conversation.',
    openImageDesignFile:
        'binary: a .postdot file goes from one installation to another through the CLI or Studio, not through a conversation.',
    createImageDesign:
        'studio-only: an open editor keeps its whole document; composeImageDesign begins one from changes.',
    previewLinksPage:
        'studio-only: a whole HTML document for the frame beside the form; getLinksPage gives the content and the address.',
    configureChannelGif:
        'session-only: accepting the provider terms for a channel is an installation administrator decision made in the Studio channel menu, never something a delegated token decides.',
    getChannelGif:
        'studio-only: the channel GIF dialog reads the switch while an installation administrator is present.',
    getGifAvailability:
        'studio-only: the composer reads it to decide whether to offer its GIF tab.',
    searchGifs:
        'studio-only: the GIF picker searches while a person types, and the images are shown by the provider.',
    listTrendingGifs: 'studio-only: the GIF picker lists trending images while its panel is open.',
    acceptAccessInvitation:
        'session-only: the invited person accepts in the browser where the link opened.',
    acceptWorkspaceInvitation:
        'session-only: the invited person accepts in the browser where the link opened.',
    approveOAuthConsentRequest:
        'session-only: the consent and device screens are answered by the signed-in person in a browser.',
    approveOAuthDeviceRequest:
        'session-only: the consent and device screens are answered by the signed-in person in a browser.',
    bootstrapInstance: 'internal: the first-run setup form is served to a browser.',
    createComposerAssistProposal:
        'session-only: the Studio composer asks the configured model for a writing proposal while a person writes; a delegated token has no open editor to propose into.',
    generateComposerAssistAltText:
        'session-only: the Studio composer asks the configured model for alt text for an attached image while a person writes; a delegated token has no open editor to propose into.',
    getComposerAssistStatus:
        'session-only: the Studio composer reads whether writing help is available to the signed-in person.',
    saveComposerAssistPreference:
        'session-only: the per-person writing help opt-out is a Studio preference, answered in a browser.',
    assistProjectInboxComment:
        'session-only: the Studio inbox asks the configured model to triage a comment or draft a reply while a person reviews it; a delegated token has no open inbox to draft into, and a draft is never sent automatically.',
    browserActivateConversationTab:
        'studio-only: these record the browser tabs of the Studio chat pane.',
    browserCloseConversationTab:
        'studio-only: these record the browser tabs of the Studio chat pane.',
    browserListConversationTabs:
        'studio-only: these record the browser tabs of the Studio chat pane.',
    browserOpenConversationTab:
        'studio-only: these record the browser tabs of the Studio chat pane.',
    browserRecordConversationTabNavigation:
        'studio-only: these record the browser tabs of the Studio chat pane.',
    browserRecordTabNavigation: 'studio-only: the Studio browser pane records where its tab went.',
    completeBlueskyPublisherConnection:
        'session-only: the provider redirects the person’s browser back to this callback.',
    completeFacebookPublisherAuthorization:
        'session-only: the provider redirects the person’s browser back to this callback.',
    completeInstagramPublisherAuthorization:
        'session-only: the provider redirects the person’s browser back to this callback.',
    completeLinkedInPublisherConnection:
        'session-only: the provider redirects the person’s browser back to this callback.',
    completeMastodonPublisherConnection:
        'session-only: the provider redirects the person’s browser back to this callback.',
    completeXPublisherConnection:
        'session-only: the provider redirects the person’s browser back to this callback.',
    completeYouTubePublisherAuthorization:
        'session-only: the provider redirects the person’s browser back to this callback.',
    deleteApiAccountAvatar: 'studio-only: the account avatar is chosen and served in Studio.',
    deletePublicationComposerDraft:
        'studio-only: the composer keeps one unsaved draft per browser session.',
    deleteRegisteredOAuthClient:
        'session-only: an installation administrator manages OAuth client registrations in a signed-in session, never through a delegated token.',
    denyOAuthConsentRequest:
        'session-only: the consent and device screens are answered by the signed-in person in a browser.',
    denyOAuthDeviceRequest:
        'session-only: the consent and device screens are answered by the signed-in person in a browser.',
    dismissUpdateNotice: 'studio-only: update notices belong to the Studio banner.',
    finalizeMediaUpload:
        'internal: file bytes cannot cross this boundary; import from a URL instead.',
    getAccessInvitationPreview:
        'session-only: an invitation link is previewed in the browser before sign-up.',
    getAgentOnboardingState: 'studio-only: onboarding progress and dismissals are Studio state.',
    getApiAccountAvatarsById: 'studio-only: the account avatar is chosen and served in Studio.',
    getCurrentApiKeyAccess:
        'internal: the tool list already reflects the calling key’s capabilities.',
    getHealth: 'internal: an infrastructure probe for the container runtime.',
    getIdentityImage: 'internal: binary image bytes, not a structured result.',
    getInstanceSetupStatus: 'internal: the first-run setup form is served to a browser.',
    getOAuthConsentRequest:
        'session-only: the consent and device screens are answered by the signed-in person in a browser.',
    getOAuthDeviceRequest:
        'session-only: the consent and device screens are answered by the signed-in person in a browser.',
    getOnboardingChecklistState:
        'studio-only: onboarding progress and dismissals are Studio state.',
    getProjectEmailAlerts: 'session-only: project email alerts stay a signed-in Studio preference.',
    getPublicationComposerDraft:
        'studio-only: the composer keeps one unsaved draft per browser session.',
    getReadiness: 'internal: an infrastructure probe for the container runtime.',
    getRecoveryStatus: 'internal: recovery progress is read by the operator console.',
    getReleaseInfo: 'internal: release identity is served for probes.',
    getUpdateNoticeDismissals: 'studio-only: update notices belong to the Studio banner.',
    listFacebookPublisherPages: 'studio-only: choosing the Page to publish to is a Studio picker.',
    listOAuthGrants:
        'session-only: third-party app grants belong to the signed-in person’s account page.',
    postApiAccountAvatar: 'studio-only: the account avatar is chosen and served in Studio.',
    reserveMediaUpload:
        'internal: file bytes cannot cross this boundary; import from a URL instead.',
    revokeOAuthGrant:
        'session-only: third-party app grants belong to the signed-in person’s account page.',
    savePublicationComposerDraft:
        'studio-only: the composer keeps one unsaved draft per browser session.',
    selectFacebookPublisherPage: 'studio-only: choosing the Page to publish to is a Studio picker.',
    setAgentOnboardingDismissal:
        'studio-only: onboarding progress and dismissals are Studio state.',
    setOnboardingChecklistDismissal:
        'studio-only: onboarding progress and dismissals are Studio state.',
    setProjectEmailAlerts: 'session-only: project email alerts stay a signed-in Studio preference.',
    startBlueskyPublisherConnection:
        'session-only: the connection begins as a browser redirect the person completes at the provider.',
    startFacebookPublisherConnection:
        'session-only: the connection begins as a browser redirect the person completes at the provider.',
    startInstagramPublisherConnection:
        'session-only: the connection begins as a browser redirect the person completes at the provider.',
    startLinkedInPublisherConnection:
        'session-only: the connection begins as a browser redirect the person completes at the provider.',
    startMastodonPublisherConnection:
        'session-only: the connection begins as a browser redirect the person completes at the provider.',
    startXPublisherConnection:
        'session-only: the connection begins as a browser redirect the person completes at the provider.',
    startYouTubePublisherConnection:
        'session-only: the connection begins as a browser redirect the person completes at the provider.',
    streamProjectEvents:
        'session-only: a server-sent event feed for a screen that is already open.',
    streamProjectMedia: 'internal: binary image bytes, not a structured result.',
    streamPublicMedia: 'internal: binary image bytes, not a structured result.',
    streamUserNotificationEvents:
        'session-only: a server-sent event feed for a screen that is already open.',
    subscribeSharedAssistantConversation:
        'session-only: a server-sent event feed for a screen that is already open.',
    uploadMedia: 'internal: file bytes cannot cross this boundary; import from a URL instead.',
    listRegisteredOAuthClients:
        'session-only: an installation administrator manages OAuth client registrations in a signed-in session, never through a delegated token.',
    registerOAuthClient:
        'session-only: an installation administrator manages OAuth client registrations in a signed-in session, never through a delegated token.',
    downloadProjectExport:
        'internal: binary ZIP bytes corrupt and truncate in text-only MCP results while reporting success; agents hand the person the authenticated downloadUrl or fetch it outside MCP with `postdot exports download` in the CLI instead.',
    detectProjectPostsCsvMapping:
        'studio-only: the CSV import dialog calls it to pre-fill the column mapping step while a person is present. CLI callers pass --preset or --map directly.',
}
