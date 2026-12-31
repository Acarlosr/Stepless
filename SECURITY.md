# Política de segurança — Stepless

Obrigado por ajudar a manter o Stepless seguro. O projeto lida com dinheiro de
parceiros (campanhas em USDC na Arc) e com dados de pessoas, então levamos
relatos de falha a sério.

## Como reportar uma falha

**Não abra uma issue pública.** Use um destes caminhos privados:

1. **GitHub — Report a vulnerability** (aba *Security* deste repositório).
2. **E-mail:** steplesslat@gmail.com — assunto começando com `[SECURITY]`.

Inclua, se puder:
- o que é afetado (contrato, API, site ou app) e a versão/commit;
- passos para reproduzir ou prova de conceito;
- o impacto que você imagina (ex.: perda de fundos, vazamento de dados).

**Nunca** envie chaves privadas, senhas ou dados pessoais de terceiros no relato.

## O que esperar

- Confirmação de recebimento em até **3 dias úteis**.
- Avaliação inicial e severidade em até **10 dias úteis**.
- Correção priorizada pela severidade; avisamos quando estiver no ar.
- Crédito público no aviso de segurança, se você quiser.

## Escopo

| No escopo | Fora do escopo |
|---|---|
| Contratos em `contracts/src` (CampaignEscrow, SteplessOracle, RewardDistributor, X402API) | Ataques que exigem a chave privada da própria vítima |
| API em `api/` (www.stepless.lat/api/*) | Engenharia social, phishing, ataques físicos |
| Site em `frontend/` (www.stepless.lat) | Negação de serviço por volume (DDoS) |
| App Android (`mobile/`, releases do GitHub) | Falhas em serviços de terceiros (Arc, Circle, Dynamic, Vercel) — reporte a eles |

Teste apenas na **Arc Testnet** ou com as suas próprias contas. Não acesse dados
de outras pessoas nem mova fundos que não são seus.

## Versões com suporte

Só a versão em produção (branch `main` e o release mais recente do app) recebe
correções de segurança.
