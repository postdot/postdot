import {
    pinPermissionDenied,
    readPinResponse,
    type PinFetcher,
    type PinRequest,
} from '@postdot/core'

import { DISCORD_API_BASE_URL, DISCORD_API_VERSION } from './contract'

const administrator = 1n << 3n
const viewChannel = 1n << 10n
const manageMessages = 1n << 13n
const pinMessages = 1n << 51n
const base = `${DISCORD_API_BASE_URL}/api/${DISCORD_API_VERSION}`

function discordPinPermission() {
    return pinPermissionDenied('Give the Discord bot permission to pin messages in this channel')
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function permissionBits(value: unknown) {
    return typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : 0n
}

function channelPinPermission(
    guildId: string,
    botId: string,
    memberRoles: readonly unknown[],
    roles: readonly unknown[],
    overwrites: readonly unknown[]
) {
    const roleIds = new Set([guildId, ...memberRoles])
    let permissions = 0n
    for (const role of roles) {
        if (isObject(role) && roleIds.has(role.id)) permissions |= permissionBits(role.permissions)
    }
    if ((permissions & administrator) !== 0n) return true
    let everyone = permissions
    let roleDeny = 0n
    let roleAllow = 0n
    let memberDeny = 0n
    let memberAllow = 0n
    for (const overwrite of overwrites) {
        if (!isObject(overwrite)) continue
        const allow = permissionBits(overwrite.allow)
        const deny = permissionBits(overwrite.deny)
        if (overwrite.type === 0 && overwrite.id === guildId)
            everyone = (permissions & ~deny) | allow
        else if (overwrite.type === 0 && roleIds.has(overwrite.id)) {
            roleDeny |= deny
            roleAllow |= allow
        } else if (overwrite.type === 1 && overwrite.id === botId) {
            memberDeny |= deny
            memberAllow |= allow
        }
    }
    const effective = (((everyone & ~roleDeny) | roleAllow) & ~memberDeny) | memberAllow
    return (effective & viewChannel) !== 0n && (effective & (pinMessages | manageMessages)) !== 0n
}

export function discordPin(channelId: string, messageId: string, botId: string, token: string) {
    const channel = `${base}/channels/${channelId}`
    const headers = { authorization: `Bot ${token}` }
    const get = (fetcher: PinFetcher, url: string) => fetcher(url, { headers, redirect: 'manual' })

    return {
        async eligibility(fetcher: PinFetcher) {
            const response = await get(fetcher, channel)
            if (response.status === 403) return discordPinPermission()
            if (!response.ok) return undefined
            const details = await readPinResponse(response)
            const guildId = details.guild_id
            if (
                typeof guildId !== 'string' ||
                !/^\d+$/.test(guildId) ||
                !Array.isArray(details.permission_overwrites)
            )
                return undefined
            const member = await get(fetcher, `${base}/guilds/${guildId}/members/${botId}`)
            if (!member.ok) return undefined
            const membership = await readPinResponse(member)
            if (!Array.isArray(membership.roles)) return undefined
            const roleResponse = await get(fetcher, `${base}/guilds/${guildId}/roles`)
            if (!roleResponse.ok) return undefined
            const roles: unknown = await roleResponse.json().catch(() => null)
            if (!Array.isArray(roles) || !roles.some(role => isObject(role) && role.id === guildId))
                return undefined
            return channelPinPermission(
                guildId,
                botId,
                membership.roles,
                roles,
                details.permission_overwrites
            )
                ? undefined
                : discordPinPermission()
        },
        async read(fetcher: PinFetcher) {
            const response = await fetcher(`${channel}/messages/${messageId}`, {
                headers,
                redirect: 'manual',
            })
            if (!response.ok) return undefined
            const message = await readPinResponse(response)
            return message.id === messageId && typeof message.pinned === 'boolean'
                ? message.pinned
                : undefined
        },
        request(pinned: boolean): PinRequest {
            return {
                url: `${channel}/pins/${messageId}`,
                method: pinned ? 'PUT' : 'DELETE',
                headers,
                observe: response => (response.status === 204 ? pinned : undefined),
                async reject(response) {
                    return response.status === 403 ? discordPinPermission() : undefined
                },
            }
        },
    }
}
