import { handleFetch, type Env } from './relay.ts'

// Workers starts nothing when its entry exports anything but handlers, not even a number.
export default {
    fetch(request: Request, env: Env): Promise<Response> {
        return handleFetch(request, env)
    },
}
