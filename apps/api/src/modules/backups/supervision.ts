// cspell:ignore containerenv
import { existsSync } from 'node:fs'

/**
 * Who starts Postdot again after it stops. Nobody does for a process started by hand, and the
 * page then says so before anything happens.
 */
export type Supervision = 'container' | 'service' | 'nobody'

export function detectSupervision(
    environment: Readonly<Record<string, string | undefined>> = process.env,
    exists: (path: string) => boolean = existsSync
): Supervision {
    if (
        environment.KUBERNETES_SERVICE_HOST !== undefined ||
        exists('/.dockerenv') ||
        exists('/run/.containerenv')
    )
        return 'container'
    // systemd names the process it started; a shell inside a service inherits another number.
    if (environment.SYSTEMD_EXEC_PID === String(process.pid) || environment.pm_id !== undefined)
        return 'service'
    return 'nobody'
}
