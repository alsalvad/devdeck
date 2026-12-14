// Entrada da extensão (CommonJS, como o VS Code carrega). O código fica em src/*.mjs (ESM).
const vscode = require('vscode')

let extensao = null

async function activate(context) {
  const { ativar } = await import('./src/extensao.mjs')
  extensao = await ativar({ vscode, context, requerer: require })
}

function deactivate() {
  extensao?.desativar?.()
}

module.exports = { activate, deactivate }
