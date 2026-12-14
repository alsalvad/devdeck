// Ponte entre a página (webview) e a extensão. Script comum, carregado antes de app.js:
//   ponte.pedir(nome, dados, timeoutMs) → Promise com a resposta da extensão (src/handlers.mjs)
//   ponte.on(evento, fn)                 → eventos da extensão (estado dos chats, dados do pty, arquivo mudou)
//   ponte.documento({ decode, encode })  → o arquivo de atividades: valor, onReplace (mudou por fora)
//   prefs.getItem / prefs.setItem        → preferências guardadas pela extensão (altura do chat, vista…)
;(() => {
  const vscode = acquireVsCodeApi()
  let seq = 0
  const pendentes = new Map()
  const ouvintes = new Map()

  window.addEventListener('message', (ev) => {
    const m = ev.data
    if (!m || typeof m !== 'object') return
    if (m.tipo === 'resposta') {
      const p = pendentes.get(m.id)
      if (!p) return
      pendentes.delete(m.id)
      clearTimeout(p.timer)
      if (m.ok) p.ok(m.dados)
      else p.falha(Object.assign(new Error(m.erro?.message ?? 'erro na extensão'), { code: m.erro?.code ?? undefined }))
    } else if (m.tipo === 'evento') {
      for (const fn of ouvintes.get(m.nome) ?? []) {
        try {
          fn(m.dados)
        } catch (e) {
          console.error(e)
        }
      }
    }
  })

  function pedir(nome, dados = {}, timeoutMs = 30000) {
    return new Promise((ok, falha) => {
      const id = ++seq
      const timer = setTimeout(() => {
        pendentes.delete(id)
        falha(Object.assign(new Error(`a extensão não respondeu a ${nome} em ${Math.round(timeoutMs / 1000)} s`), { code: 'timeout' }))
      }, timeoutMs)
      pendentes.set(id, { ok, falha, timer })
      vscode.postMessage({ tipo: 'pedido', id, nome, dados })
    })
  }

  function on(nome, fn) {
    if (!ouvintes.has(nome)) ouvintes.set(nome, new Set())
    ouvintes.get(nome).add(fn)
    return () => ouvintes.get(nome)?.delete(fn)
  }

  async function documento({ decode }) {
    const r = await pedir('doc.ler')
    const substitutos = new Set()
    on('doc.externo', ({ texto }) => {
      const valor = decode({ text: texto })
      for (const fn of substitutos) fn(valor)
    })
    return {
      value: decode({ text: r.texto }),
      readOnly: false,
      pasta: r.pasta,
      arquivo: r.arquivo,
      onReplace: (fn) => substitutos.add(fn),
      change() {}
    }
  }

  const valores = { ...(window.PREFS_INICIAIS ?? {}) }
  window.prefs = {
    getItem: (k) => (k in valores ? valores[k] : null),
    setItem(k, v) {
      valores[k] = String(v)
      pedir('prefs.gravar', { chave: k, valor: String(v) }).catch(() => {})
    }
  }

  window.ponte = { pedir, on, documento }
})()
