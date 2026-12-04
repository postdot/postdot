import type { PublisherRuntime } from '../../modules/publishers/runtime'

export async function linkedInCommunityManagementEnabled(
    publisher: PublisherRuntime,
    projectId: string,
    credentialId: string
) {
    const credential = await publisher.credentialStore.getPublisherCredential(
        projectId,
        credentialId
    )
    if (!credential) return false
    const application = await publisher.resolveLinkedInApplication(
        credential.providerApplicationId ?? null
    )
    return application?.communityManagement === true
}
