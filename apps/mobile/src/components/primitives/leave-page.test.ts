import { expect, test } from 'bun:test'

import { StackRouter } from 'expo-router/build/react-navigation/routers/StackRouter'

import { leavePage } from './leave-page'

const names = ['media', 'sub-page', 'image-editor']
const options = { routeNames: names, routeParamList: {}, routeGetIdList: {} }

/** What is left of a stack once the page of a picture has gone. */
function left(...pages: readonly string[]) {
    const router = StackRouter({})
    const state = {
        key: 'stack',
        stale: false as const,
        routeKeySeq: 0,
        routeNames: names,
        routes: pages.map(name => ({ name, key: `${name}-1` })),
        index: pages.length - 1,
    }
    const next = router.getStateForAction(state, leavePage('sub-page-1', state.key), options)
    if (typeof next !== 'object') throw new Error('The stack did not take the action')
    return next.state?.routes.map(route => route.name)
}

test('a page that goes leaves the one opened from it on top', () => {
    expect(left('media', 'sub-page', 'image-editor')).toEqual(['media', 'image-editor'])
})

test('a page on top uncovers the one below', () => {
    expect(left('media', 'sub-page')).toEqual(['media'])
})
