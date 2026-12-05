import type { PublisherRuntime } from '../../modules/publishers/runtime'

export async function xMeteredReadsEnabled(
    publisher: PublisherRuntime,
    projectId: string,
    credentialId: string
) {
    const credential = await publisher.credentialStore.getPublisherCredential(
        projectId,
        credentialId
    )
    if (!credential?.providerApplicationId) return false
    const application =
        await publisher.providerApplicationStore.getProviderApplicationConfiguration(
            credential.providerApplicationId
        )
    return application?.state === 'active' && application.meteredReadsEnabled
}
