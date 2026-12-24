/**
 * What a page of Studio sends by itself. The server refuses a cookie on its sign-in routes
 * without it, and a request made by a test has to say it.
 */
export const fromStudio = { origin: process.env.POSTDOT_E2E_ORIGIN! }
