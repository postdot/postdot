import preset from '@tala-tools/oxfmt'

export default {
    ...preset,
    ignorePatterns: ['**/routeTree.gen.ts', 'apps/mobile/THIRD_PARTY_NOTICES.md'],
}
