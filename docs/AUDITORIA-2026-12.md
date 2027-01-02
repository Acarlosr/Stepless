# Auditoria interna — 30/12/2026

Escopo: contratos (`contracts/src`), API Vercel (`api/`), site (`frontend/`) e app Android (`mobile/`).
Commit base: `1a7bbc76`. Feita por revisão de código (sem Foundry/Slither neste ambiente).
**Não substitui auditoria externa** do CampaignEscrow antes de dinheiro real de parceiros.

Legenda: ✅ corrigido nesta auditoria · ⏳ pendente

## ALTO

### A1 ✅ (código) / ⏳ (configuração) As três chaves de serviço ficam juntas na Vercel
`RELAYER_PRIVATE_KEY`, `VERIFIER_PRIVATE_KEY` e `ATTESTER_PRIVATE_KEY` estão no mesmo
ambiente. A assinatura do revisor humano é só uma checagem **fora da chain**
(`api/verify.js`); on-chain quem verifica é a chave do servidor. Se o ambiente da
Vercel vazar, o atacante consegue: registrar contribuição em nome dele (relayer) →
verificar (verifier) → pagar de qualquer campanha ativa (attester). **Drena todas as
campanhas**, sem passar pelo revisor.

Correção recomendada (antes da mainnet):
1. O revisor assina **a transação** `verifyContribution` com a própria carteira
   (ou o Safe), e `VERIFIER_PRIVATE_KEY` sai da Vercel. A chave verificadora deixa
   de existir no servidor.
2. Limite diário por atestador no CampaignEscrow (ex.: no máx. N pagamentos ou X USDC/dia),
   para que um vazamento cause perda limitada.
3. `DeployStepless.s.sol`: exigir `attester != verifier` (hoje só compara com o relayer).

**Feito em 31/12/2026:**
- `dashboard.js`: o revisor grava `verifyContribution` com a própria carteira antes de chamar `/api/verify`.
- `api/verify.js`: só confere a decisão on-chain; exige que quem assinou seja quem decidiu;
  `VERIFIER_PRIVATE_KEY` virou opcional (modo legado). `api/setup.js` aceita sem ela.
- `CampaignEscrow.sol`: teto diário por atestador (`attesterDailyCap`, padrão $100,
  `setAttesterDailyCap` só admin, parceiro na própria campanha sem teto) + 4 testes.
  `api/_campaign.js` confere o teto antes de gastar gás.
- `DeployStepless.s.sol`: exige `ATTESTER != VERIFIER`.

**Falta (configuração, na mainnet):** registrar como verificador só carteiras de revisores
humanos (ou Safe) e **não** colocar `VERIFIER_PRIVATE_KEY` na Vercel. A carteira do revisor
precisa de alguns centavos de USDC para o gás. O CampaignEscrow com teto só vale no próximo
deploy (o da testnet atual não tem).

### A2 ✅ XSS armazenado no painel (nome do local)
`dashboard.js` colocava o nome do local (texto livre do usuário) no log de eventos com
`innerHTML` sem escapar, e o endereço do Nominatim (dado editável do OpenStreetMap) também.
Com a CSP atual (`unsafe-inline`), um nome como `<img onerror=…>` rodaria script na sessão
de quem abre o painel — inclusive do revisor com a carteira conectada.
Corrigido: `escapeHtml` nos dois pontos + `cleanPlaceName()` no `api/relay.js`
(máx. 120 caracteres, sem `< >` e caracteres de controle).

## MÉDIO

### M1 ✅ (código, fase 1) O endereço do usuário não é autenticado no envio
`/api/upload` e `/api/relay` aceitam `userAddress` sem assinatura. Efeitos: cota diária e
reputação "por carteira" são contornadas trocando de endereço; alguém pode enviar lixo em
nome de outra carteira e **baixar a reputação dela** quando for rejeitado.
Correção: exigir assinatura curta da carteira (a do app e a do Dynamic assinam sem custo).

**Feito em 31/12/2026 (fase 1):** site e app 1.6.2 assinam o envio da foto
(`buildUploadMessage`, válido 10 min). O servidor confere; assinatura errada é
recusada. Sem assinatura (APKs antigos) o envio ainda passa, mas soma risco
(`USER_UNSIGNED`) e **rejeição não baixa a reputação** dessa carteira.
**Fase 2:** quando a maioria estiver no app novo, ligar `REQUIRE_USER_SIGNATURE=true` na Vercel.

### M2 ✅ Promessa ao parceiro precisa de ajuste
"Nem o Stepless consegue mexer no seu dinheiro" é verdade para saque direto (não existe
saque do admin no CampaignEscrow), mas as chaves de serviço do Stepless juntas podem
aprovar contribuições falsas (A1). Até A1 ser resolvido, dizer isso na página de parceiros
ou oferecer campanha em que **só o próprio parceiro atesta** (sem atestador do Stepless).

**Feito em 02/01/2027:** `parceiros.html` (pt/en/es) agora diz que a aprovação é de uma pessoa revisora com a própria carteira, mostra a garantia "Risco limitado" (teto diário no contrato, pausa sem bloquear a devolução) e admite que uma aprovação errada paga aquele envio.

### M3 ⏳ CSP fraca
`script-src 'unsafe-inline' 'unsafe-eval'` não segura XSS. Plano: mover scripts inline para
arquivos e usar nonce/hash; remover `unsafe-eval` se o SDK do Dynamic permitir.

### M4 ⏳/✅ Carteira do app só existe no celular
A chave fica no SecureStore. "Desconectar" apaga a chave — ✅ o aviso agora diz claramente
que o dinheiro pode ser perdido sem backup (pt/en/es). ⏳ Falta: pedir o backup quando
chegar o primeiro USDC; lembrar que app e site (login Google) são carteiras diferentes.

### M5 ⏳ Chave do Google Maps pública no repositório
É normal estar no APK, mas confirme no Google Cloud que ela está **restrita ao app
Android `xyz.stepless.app` + SHA-1 do keystore** e só à Maps SDK for Android.

## BAIXO

- **B1** ⏳ `RewardDistributor.executeWithdrawal` não desconta `totalFailedPending`: o admin
  pode sacar dinheiro reservado para reenvio de recompensas que falharam.
- **B2** ⏳ `X402API.purchaseSubscription` sobrescreve assinatura ativa (perde os dias que
  restavam); `setPlan` muda o limite de quem já assinou.
- **B3** ⏳ Rate limit cai para memória local se o Redis falhar (vale por instância);
  `clientIp` usa o 1º item de `x-forwarded-for` — preferir `x-vercel-forwarded-for`/`x-real-ip`.
- **B4** ℹ️ Aprovação aceita só carteira comum (EOA), não Safe (ERC-1271). OK hoje; anotar.
- **B5** ✅ Permissão de microfone (`RECORD_AUDIO`) não era usada: removida e bloqueada no `app.json`.
- **B6** ⏳ `frontend/ipfs-upload.js` não é usado e tem fluxo com chave da Pinata no navegador: apagar.
- **B7** ℹ️ `maxPerContributor` não impede várias carteiras da mesma pessoa (documentado no contrato).

## O que está bem feito
- CampaignEscrow: sem saque do admin; reembolso funciona mesmo pausado; destino do pagamento
  vem do Oracle; cada contribuição paga uma vez; só conta verificação feita depois da campanha;
  confere saldo antes/depois em toda transferência; reentrância protegida.
- Oracle/Distributor v5: verificador ≠ contribuidor, relayer não verifica, cooldown, admin em 2 fases,
  deploy revoga o deployer e entrega o admin ao multisig.
- API: anti-fraude usa a foto real (não dados do cliente), allowlist no proxy RPC, segredo
  administrativo desligado por padrão e comparado em tempo constante, CORS por lista.
- Site: cabeçalhos HSTS, nosniff, frame, referrer e permissions configurados.

## Antes da mainnet (ordem sugerida)
1. A1 (verificador assina on-chain + limite por atestador) e M2.
2. M1 (assinatura do usuário no envio).
3. Auditoria externa do CampaignEscrow (ver `docs/REVISAO-CAMPAIGNESCROW.md`).
4. M5, B6 e o resto dos itens baixos.
