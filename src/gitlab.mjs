// Pré-checagem dos MRs para a janela "Fazer deploy", pelo glab (só leitura). Sem glab, sem token ou
// sem resposta em 15 s, devolve {erro}: quem confere de verdade é o chat, no passo 1 do deploy.

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

const CANDIDATOS = ['/snap/bin/glab', '/usr/local/bin/glab', '/usr/bin/glab', `${process.env.HOME}/.local/bin/glab`]
const binGlab = () => CANDIDATOS.find((c) => existsSync(c)) ?? 'glab'

/** glab api <caminho> → JSON. */
export function glabApi(host, caminho, { timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      binGlab(),
      ['api', '--hostname', host, caminho],
      { timeout: timeoutMs, env: { ...process.env, GITLAB_HOST: host }, maxBuffer: 4 * 1024 * 1024 },
      (erro, stdout, stderr) => {
        if (erro) {
          const msg = erro.code === 'ENOENT' ? 'glab não está instalado' : erro.killed ? 'o GitLab não respondeu em 15 s' : String(stderr || erro.message).split('\n')[0]
          return reject(new Error(msg))
        }
        try {
          resolve(JSON.parse(stdout))
        } catch {
          reject(new Error('resposta do GitLab não é JSON'))
        }
      }
    )
  })
}

/**
 * MRs abertos de uma branch, com o que a janela mostra.
 * @returns {Promise<{iid, url, titulo, pipeline: string|null, conflito: boolean, draft: boolean, podeMergear: boolean|null, aprovacoes: number|null, situacao: string|null}[]>}
 */
export async function mrsDaBranch({ host = 'gitlab.com', repositorio, branch }, api = glabApi) {
  const projeto = encodeURIComponent(repositorio)
  const lista = await api(host, `projects/${projeto}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}`)
  return Promise.all(
    (Array.isArray(lista) ? lista : []).map(async (m) => {
      const [mr, aprov] = await Promise.all([
        api(host, `projects/${projeto}/merge_requests/${m.iid}`).catch(() => m),
        api(host, `projects/${projeto}/merge_requests/${m.iid}/approvals`).catch(() => null)
      ])
      return {
        iid: m.iid,
        url: m.web_url,
        titulo: m.title,
        pipeline: mr.head_pipeline?.status ?? null,
        conflito: Boolean(mr.has_conflicts),
        draft: Boolean(mr.draft ?? mr.work_in_progress),
        podeMergear: mr.user?.can_merge ?? null,
        aprovacoes: aprov?.approved_by ? aprov.approved_by.length : null,
        situacao: mr.detailed_merge_status ?? null
      }
    })
  )
}
