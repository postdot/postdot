/**
 * The process the restore tests kill: it starts as a server does, and dies on its own signal at
 * the step it is told, in the middle of nothing it could clean up.
 */
import { createLocalMediaStore } from '@postdot/media'

import { closeDatabase, createDatabase } from './client'
import { forgetPendingRestore, resumePendingRestore } from './pending-restore'

const [databaseFilename, mediaDirectory, killAt] = process.argv.slice(2)
const resumed = await resumePendingRestore({
    databaseFilename: databaseFilename!,
    mediaStore: createLocalMediaStore({
        storeId: 'local-default',
        rootDirectory: mediaDirectory!,
        maxObjectBytes: 50_000_000,
    }),
    onProgress: () => {
        if (killAt === 'first file back') process.kill(process.pid, 'SIGKILL')
    },
    onStep: step => {
        if (step === killAt) process.kill(process.pid, 'SIGKILL')
    },
})
if (killAt === 'server starting') {
    // Killed with the restored database open, as a server that runs out of memory.
    const database = createDatabase(databaseFilename!)
    database.$client.run('create table if not exists half_started (value text)')
    process.kill(process.pid, 'SIGKILL')
    closeDatabase(database)
}
if (resumed !== null) {
    await forgetPendingRestore(databaseFilename!)
    resumed.lock.release()
}
console.log(JSON.stringify({ stage: resumed?.plan.stage ?? null, failure: resumed?.plan.failure }))
