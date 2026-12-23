const fs = require('node:fs')
fs.cpSync('public', 'dist', {recursive: true})
fs.copyFileSync('node_modules/peerjs/dist/peerjs.min.js', 'dist/peerjs.min.js')
fs.copyFileSync('node_modules/peerjs/LICENSE', 'dist/peerjs-license.txt')
