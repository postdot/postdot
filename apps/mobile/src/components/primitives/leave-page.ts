/**
 * Takes one page out of its stack, wherever it stands: the way back of the phone would take away
 * whichever page is on top, such as the one that was just opened from this page.
 */
export function leavePage(routeKey: string, stackKey: string) {
    return {
        type: 'POP',
        payload: { count: 1 },
        source: routeKey,
        // The router reads the source only from an action addressed to it.
        target: stackKey,
    } as const
}
