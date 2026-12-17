/**
 * The neutral surface the checklist reads. Each provider module declares its
 * own setup next to the connection code, and the registry collects them, so
 * this module names no platform ([ADR-091](../../../../.autonomos/decisions/ADR-091-static-provider-integration-modules.md)).
 */
export { providerSetupDeclaration, providerSetupDeclarations } from '../registry'
export type {
    ProviderSetupCredential,
    ProviderSetupDeclaration,
    ProviderSetupReview,
} from './types'
