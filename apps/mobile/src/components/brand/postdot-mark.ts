// Exact path data of the official Postdot mark, copied from
// packages/ui/src/components/postdot-logo.tsx so the native app draws the
// same head and tail as Studio. Kept free of React Native imports so tests
// can assert the geometry directly.

export const postdotMarkViewBox = '0 0 128 128'

/** The faded tail stroke behind the head. */
export const postdotMarkTailPath = 'M18 76H61.5L30.2 109.2C25.4 113.8 18 110.4 18 103.8V76Z'

/** The speech-bubble head with its two eyes, drawn with the even-odd rule. */
export const postdotMarkHeadPath =
    'M48.5 18H79.5A30.5 30.5 0 0 1 79.5 79H31A13 13 0 0 0 18 92V48.5A30.5 30.5 0 0 1 48.5 18ZM54 38.5A5 5 0 0 0 49 43.5V53.5A5 5 0 0 0 59 53.5V43.5A5 5 0 0 0 54 38.5ZM78 38.5A5 5 0 0 0 73 43.5V53.5A5 5 0 0 0 83 53.5V43.5A5 5 0 0 0 78 38.5Z'

/** Both paths in draw order: tail first, then the head. */
export const postdotMarkPaths: readonly string[] = [postdotMarkTailPath, postdotMarkHeadPath]
