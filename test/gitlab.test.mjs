import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mrsDaBranch } from '../src/gitlab.mjs'

test('mrsDaBranch junta lista, detalhe e aprovações', async () => {
  const chamadas = []
  const api = async (host, caminho) => {
    chamadas.push(caminho)
    if (caminho.includes('source_branch')) return [{ iid: 590, web_url: 'https://g/590', title: 'Dashboard' }]
    if (caminho.endsWith('/approvals')) return { approved_by: [{}, {}] }
    return { head_pipeline: { status: 'success' }, has_conflicts: false, draft: false, user: { can_merge: true }, detailed_merge_status: 'mergeable' }
  }
  const mrs = await mrsDaBranch({ repositorio: 'acme/pagamentos-api', branch: 'black-friday' }, api)
  assert.equal(chamadas[0], 'projects/acme%2Fpagamentos-api/merge_requests?state=opened&source_branch=black-friday')
  assert.deepEqual(mrs, [{ iid: 590, url: 'https://g/590', titulo: 'Dashboard', pipeline: 'success', conflito: false, draft: false, podeMergear: true, aprovacoes: 2, situacao: 'mergeable' }])
})

test('mrsDaBranch propaga o erro da lista', async () => {
  await assert.rejects(mrsDaBranch({ repositorio: 'g/p', branch: 'b' }, async () => { throw new Error('glab não está instalado') }), /glab/)
})
