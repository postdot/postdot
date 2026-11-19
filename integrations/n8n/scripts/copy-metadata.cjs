const { copyFileSync } = require('node:fs')

copyFileSync('nodes/Postdot/Postdot.node.json', 'dist/nodes/Postdot/Postdot.node.json')
copyFileSync(
    'nodes/PostdotTrigger/PostdotTrigger.node.json',
    'dist/nodes/PostdotTrigger/PostdotTrigger.node.json'
)
