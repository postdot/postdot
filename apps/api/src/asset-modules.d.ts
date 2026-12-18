/**
 * Bundler asset imports. Bun copies the file beside the built chunks and gives
 * the importing module a path to it: relative to that module when bundled, and
 * a path in the executable's virtual file system once compiled.
 */
declare module '*.wasm' {
    const assetPath: string
    export default assetPath
}

/** The Studio's faces, served by the api for the public review page. */
declare module '*.woff2' {
    const assetPath: string
    export default assetPath
}
