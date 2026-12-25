import type { PostdotClient } from '@postdot/client'

import { dayKeyInTimeZone } from './date-time'
import { read, routesOf, type Call } from './routes'

/** Time another project takes on a channel this one shares. */
export interface TakenTime {
    readonly channelId: string
    readonly at: number
    /** Null for a project the person cannot open: nothing is said of it. */
    readonly project: { readonly name: string; readonly title: string | null } | null
}

interface Range {
    readonly from: number
    readonly to: number
}

interface Routes {
    projects(args: { readonly projectId: string }): {
        readonly 'channel-occupancy': {
            readonly get: Call<
                { readonly occupancy: readonly TakenTime[] },
                { readonly query: Range }
            >
        }
    }
}

export async function listTakenTimes(client: PostdotClient, projectId: string, range: Range) {
    const route = routesOf<Routes>(client).projects({ projectId })['channel-occupancy']
    return read(await route.get({ query: range })).occupancy
}

/** What is taken on one day, in order, on the channels in view. */
export const takenOn = (
    taken: readonly TakenTime[],
    day: string,
    timeZone: string,
    /** Empty for every channel. */
    channelIds: readonly string[]
): readonly TakenTime[] =>
    taken
        .filter(
            ({ at, channelId }) =>
                dayKeyInTimeZone(at, timeZone) === day &&
                (channelIds.length === 0 || channelIds.includes(channelId))
        )
        .sort((one, other) => one.at - other.at)
