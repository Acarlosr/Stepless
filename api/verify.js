/**
 * api/verify.js — Verifica uma contribuição on-chain e PAGA a recompensa.
 * Fecha o loop: verifyContribution (chave verificadora) → payReward (relayer)
 * com o USDC indo para a wallet REAL do contribuidor (não o relayer).
 *
 * POST /api/verify
 * Body: { contributionId: '0x...', approve: true|false, reason?: string, contributor?: '0x...' }
 * Header opcional: X-Verify-Secret (obrigatório se VERIFY_SECRET estiver setada)
 *
 * O endereço do contribuidor vem do storage (salvo pelo relay no registro);
 * `contributor` no body é usado como fallback se o storage não tiver o dado.
 */

import {
  publicClient, walletFor, relayerAccount, verifierAccount,
  oracleAddress, distributorAddress, ORACLE_ABI, DISTRIBUTOR_ABI,
  REWARD_TYPE, store, contribKey, PENDING_LIST_KEY, cors, clientIp, translateError, requireAdminSecret,
  verifySignedRequest,
} from './_stepless.js';
import { getAddress } from 'viem';
import { bumpReputation } from './_risk.js';
import { attestContribution, attesterAccount, hasEscrow } from './_campaign.js';

export default async function handler(req, res) {
  cors(res, 'POST, OPTIONS', req);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });

  if (!process.env.RELAYER_PRIVATE_KEY || !process.env.ORACLE_ADDRESS) {
    return res.status(500).json({ success: false, error: 'Relayer/Oracle não configurados no Vercel.' });
  }

  if (!(await store.rateLimit(`verify:${clientIp(req)}`, 10, 60))) {
    return res.status(429).json({ success: false, error: 'Muitas requisições. Aguarde um minuto.' });
  }

  const { contributionId, approve = true, reason = '', contributor: fallbackContributor, auth } = req.body || {};
  if (!/^0x[0-9a-fA-F]{64}$/.test(contributionId || '')) {
    return res.status(400).json({ success: false, error: 'contributionId inválido (bytes32 esperado).' });
  }

  // ── Autorização ────────────────────────────────────────────────────────
  // Caminho principal: o verificador assina com a própria carteira e o contrato
  // diz se ele está autorizado. Cada aprovação fica atribuída a uma pessoa, e
  // revogar alguém é uma transação on-chain — sem segredo circulando.
  //
  // O atalho por segredo administrativo agora é OPT-IN e vem desligado
  // (auditoria de mainnet). Com ele ligado, quem tivesse a string aprovava
  // qualquer contribuição e liberava o pagamento correspondente, sem deixar
  // registro de QUEM aprovou — exatamente o que a autenticação por assinatura
  // veio resolver. Em mainnet, deixe desligado.
  let approvedBy = null;
  if (auth) {
    const domain = req.headers?.host || 'www.stepless.lat';
    const check = await verifySignedRequest({ auth, contributionId, approve: Boolean(approve), domain });
    if (!check.ok) {
      return res.status(check.status).json({ success: false, error: check.error });
    }
    approvedBy = check.address;
  } else if (process.env.ALLOW_ADMIN_SECRET_VERIFY === 'true') {
    if (!requireAdminSecret(req, res)) return;
    approvedBy = 'admin-secret';
  } else {
    return res.status(401).json({
      success: false,
      error: 'Aprovação exige assinatura da carteira do verificador.',
      hint: 'Conecte a carteira registrada como verificador e assine a mensagem de aprovação.',
    });
  }

  const pub = publicClient();

  // ── Auditoria A1 (30/12/2026) ──────────────────────────────────────────
  // Caminho novo: o revisor grava verifyContribution com a PRÓPRIA carteira
  // (dashboard.js → verifyOnchainAsReviewer) e aqui só conferimos a decisão
  // on-chain. A chave verificadora no servidor passa a ser OPCIONAL: sem ela,
  // um vazamento da Vercel não aprova nada. Com ela (modo legado, testnet),
  // o servidor ainda grava a decisão se o revisor não gravou.
  let relayer;
  try {
    relayer = relayerAccount();
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
  let serverVerifier = null;
  if (process.env.VERIFIER_PRIVATE_KEY) {
    try { serverVerifier = verifierAccount(); } catch (_) { serverVerifier = null; }
  }

  try {
    const readDecision = async () => {
      const r = await pub.readContract({
        address: oracleAddress(), abi: ORACLE_ABI, functionName: 'getContribution', args: [contributionId],
      });
      const decidedBy = r[1] && !/^0x0{40}$/i.test(r[1]) ? getAddress(r[1]) : null;
      return { verified: Boolean(r[0]), decidedBy };
    };

    let decision = await readDecision();
    let verifyTx = null;
    if (!decision.decidedBy) {
      if (!serverVerifier) {
        return res.status(409).json({
          success: false,
          needsOnchain: true,
          error: 'A decisão ainda não foi gravada na blockchain. Confirme a transação na carteira de verificador e tente de novo.',
        });
      }
      verifyTx = await walletFor(serverVerifier).writeContract({
        address: oracleAddress(),
        abi: ORACLE_ABI,
        functionName: 'verifyContribution',
        args: [contributionId, Boolean(approve), String(reason).slice(0, 200)],
      });
      await pub.waitForTransactionReceipt({ hash: verifyTx });
      decision = await readDecision();
    }

    // A decisão on-chain manda. Se divergir do pedido (ex.: alguém já rejeitou),
    // não paga e avisa.
    if (Boolean(approve) !== decision.verified) {
      return res.status(409).json({
        success: false,
        error: decision.verified
          ? 'Esta contribuição já foi APROVADA on-chain.'
          : 'Esta contribuição já foi REJEITADA on-chain.',
      });
    }
    // Quem assinou o pedido precisa ser quem decidiu on-chain (ou a chave do
    // servidor, no modo legado). Impede usar a assinatura de um revisor para
    // "carimbar" a decisão de outro.
    const allowed = [approvedBy, serverVerifier?.address].filter((a) => /^0x/.test(String(a || '')))
      .map((a) => getAddress(a));
    if (approvedBy !== 'admin-secret' && !allowed.includes(decision.decidedBy)) {
      return res.status(403).json({ success: false, error: 'A decisão on-chain foi feita por outra carteira.' });
    }

    // Rejeição: registra e encerra (sem pagamento)
    const meta = (await store.getJSON(contribKey(contributionId))) || {};
    if (!approve) {
      await store.setJSON(contribKey(contributionId), { ...meta, status: 'rejected', reason, rejectedAt: Date.now(), approvedBy });
      await store.listRemove(PENDING_LIST_KEY, contributionId);
      // Fecha o ciclo da reputação: sem isto, rejeitar não tinha custo nenhum
      // e a mesma carteira reaparecia amanhã com o mesmo score de estreante.
      // É o que faz o esforço de fraudar crescer a cada tentativa.
      // Auditoria M1: só pesa na reputação quando a carteira ASSINOU o envio —
      // senão qualquer um enviaria lixo em nome de outra carteira para queimá-la.
      if (meta.user && meta.userSigned === true) await bumpReputation(meta.user, 'rejected');
      return res.status(200).json({ success: true, approved: false, verifyTx, approvedBy });
    }

    // 2) Pagamento para a wallet REAL do usuário
    const recipient = meta.user || fallbackContributor;
    if (!/^0x[0-9a-fA-F]{40}$/.test(recipient || '')) {
      return res.status(422).json({
        success: false, verifyTx,
        error: 'Verificado on-chain, mas o endereço do contribuidor não foi encontrado. Reenvie com {contributor}.',
      });
    }

    const rewardType = REWARD_TYPE[meta.rewardType] ?? REWARD_TYPE.NewLocation;
    let payTx = null;
    const dist = { address: distributorAddress(), abi: DISTRIBUTOR_ABI };
    // v5.1: recompensa só existe enquanto houver patrocínio. Desligada (padrão),
    // a contribuição fica verificada e NADA é pago nem fica devido.
    let rewardsOn = true;
    try { rewardsOn = await pub.readContract({ ...dist, functionName: 'rewardsEnabled' }); } catch (_) { /* v5.0 */ }

    let claimed = await pub.readContract({ ...dist, functionName: 'rewardClaimed', args: [contributionId] });
    if (rewardsOn && !claimed) {
      payTx = await walletFor(relayer).writeContract({
        ...dist,
        functionName: 'payReward',
        args: [contributionId, recipient, rewardType],
      });
      await pub.waitForTransactionReceipt({ hash: payTx });
      claimed = await pub.readContract({ ...dist, functionName: 'rewardClaimed', args: [contributionId] });
    }
    const rewarded = Boolean(claimed);

    await store.setJSON(contribKey(contributionId), {
      ...meta, status: rewarded ? 'paid' : 'verified', rewarded, verifyTx, payTx,
      paidTo: rewarded ? recipient : null, paidAt: rewarded ? Date.now() : null, approvedBy,
    });
    await store.listRemove(PENDING_LIST_KEY, contributionId);
    // Histórico limpo baixa o risco das próximas submissões desta carteira —
    // quem contribui de verdade encontra menos atrito com o tempo.
    await bumpReputation(recipient, 'approved');

    // 3) Campanha de parceiro (CampaignEscrow). Melhor esforço: a verificação
    //    já está gravada on-chain, então uma falha aqui NÃO desfaz a aprovação —
    //    a contribuição pode ser atestada depois por POST /api/campaign-attest.
    let campaign = null;
    if (hasEscrow() && process.env.ATTESTER_PRIVATE_KEY) {
      try {
        campaign = await attestContribution({ pub, wallet: walletFor(attesterAccount()), contributionId });
        console.log(`[verify] campanha ${contributionId.slice(0, 10)}: ${campaign.paid ? `pagou ${Number(campaign.amount) / 1e6} USDC (campanha #${campaign.campaignId}, tx ${campaign.tx})` : `não pagou — ${campaign.reason}`}`);
        if (campaign.paid) {
          const cur = (await store.getJSON(contribKey(contributionId))) || {};
          await store.setJSON(contribKey(contributionId), {
            ...cur, campaignId: campaign.campaignId, campaignTx: campaign.tx, campaignAmount: campaign.amount,
          });
        }
      } catch (err) {
        console.error('[verify] campanha:', err);
        campaign = { paid: false, reason: 'erro ao atestar campanha', error: translateError(err).error };
      }
    }

    return res.status(200).json({ success: true, approved: true, rewarded, rewardsEnabled: rewardsOn, verifyTx, payTx, paidTo: rewarded ? recipient : null, approvedBy, campaign });
  } catch (err) {
    console.error('[verify] Error:', err);
    const t = translateError(err);
    return res.status(t.status).json({ success: false, error: t.error, detail: t.detail });
  }
}
