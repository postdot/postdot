import type { BetterAuthOptions } from 'better-auth'
import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto'

import { postdotOidcProviderId } from './plugins'

type AuthHooks = NonNullable<BetterAuthOptions['databaseHooks']>
type AccountHooks = NonNullable<AuthHooks['account']>
type CreateAccountHook = NonNullable<NonNullable<AccountHooks['create']>['before']>
type AccountContext = Parameters<CreateAccountHook>[1]

const protectedHintPrefix = 'postdot-logout-v1:'
const protectedProviders = new WeakSet<object>()

/** Strip bearer tokens and keep an encrypted ID token only as an RP-initiated logout hint. */
export async function retainOidcLogoutHint(
    account: { readonly idToken?: string | null },
    context: AccountContext
) {
    const provider = context?.context.socialProviders.find(
        item => item.id === postdotOidcProviderId
    )
    const logoutEndpoint = await provider?.createEndSessionURL?.({})
    const idToken =
        context && logoutEndpoint && account.idToken
            ? protectedHintPrefix +
              (await symmetricEncrypt({
                  key: context.context.secretConfig,
                  data: account.idToken,
              }))
            : null

    return {
        accessToken: null,
        refreshToken: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        idToken,
    }
}

/** Better Auth reads account.idToken for provider logout. Unseal it only at that boundary. */
export function protectOidcLogout(context: NonNullable<AccountContext>['context']) {
    const provider = context.socialProviders.find(item => item.id === postdotOidcProviderId)
    const createEndSessionURL = provider?.createEndSessionURL?.bind(provider)
    if (!provider || !createEndSessionURL || protectedProviders.has(provider)) return

    const key = context.secretConfig
    protectedProviders.add(provider)
    provider.createEndSessionURL = async input => {
        let idToken: string | undefined
        if (input.idToken?.startsWith(protectedHintPrefix)) {
            try {
                idToken = await symmetricDecrypt({
                    key,
                    data: input.idToken.slice(protectedHintPrefix.length),
                })
            } catch {
                // A missing hint can still allow logout by client ID.
            }
        }
        return createEndSessionURL({ ...input, idToken })
    }
}
