# Pedido de revisão — `CampaignEscrow.sol`

Obrigado por olhar! Este documento resume o que o contrato faz, o que ele
promete e onde vale a pena prestar atenção. Leitura de ~10 min antes do código.

- **Código:** `contracts/src/CampaignEscrow.sol` (410 linhas, Solidity ^0.8.24)
- **Dependências internas:** `contracts/src/lib/Admin2Step.sol`, `contracts/src/lib/ReentrancyGuard.sol`
- **Testes:** `contracts/test/CampaignEscrow.t.sol` — 22 testes + 1 fuzz (Foundry)
- **Testnet (Arc, chainId 5042002):** `0xfF05ef5e2D6dD0398C18688b7B3e90707424a8c8`
  (deploy anterior à regra de depósito mínimo; o código atual tem `MIN_DEPOSIT`)
- **Repositório:** https://github.com/Acarlosr/Stepless
- **Contato:** Antonio Sena · steplesslat@gmail.com · X @BrAcarlosr / @steplesslat

```bash
cd contracts && forge test --match-contract CampaignEscrow -vv
```

---

## 1. O que o contrato faz

O Stepless é um mapa aberto de acessibilidade. Um **parceiro** (loja, prefeitura,
associação) financia o mapeamento de uma região:

1. `createCampaign` — o parceiro deposita `rewardPerItem × maxItems` em USDC.
2. Alguém registra um local; um **verificador** diferente aprova no `SteplessOracle`.
3. `payContribution` — um **atestador** (serviço off-chain que confere zona e
   categoria, porque o Oracle só guarda um hash do local) atribui a contribuição
   verificada à campanha. O valor vai para o contribuidor registrado no Oracle.
4. `refund` — depois do prazo, **qualquer pessoa** dispara a devolução da sobra
   para `refundTo` (padrão = parceiro).

## 2. Promessas feitas ao parceiro (o que precisa ser verdade)

1. **Não existe saque do admin.** O dinheiro de uma campanha só sai para
   contribuidores verificados dela, ou para `refundTo` no reembolso.
2. **Pausar bloqueia pagamentos, nunca o reembolso.**
3. **Cada contribuição é paga no máximo uma vez, por uma única campanha.**
4. **Só contribuições verificadas depois da criação da campanha** (`startBlock`).
5. **O destino do pagamento nunca é escolhido por quem chama**: é sempre o
   contribuidor registrado no Oracle.
6. **`maxPerContributor` e `maxItems` são respeitados.**
7. **Contabilidade fechada:** `totalEscrowed` = soma de (depositado − pago − reembolsado)
   e bate com o saldo real (há fuzz test para isso).

## 3. Modelo de confiança

| Papel | Pode | Não pode |
|---|---|---|
| admin (multisig Safe 2-de-3 na mainnet) | liga/desliga atestadores, pausa pagamentos | sacar, mudar regras de campanha existente, bloquear reembolso |
| attester (chave do servidor) | pagar contribuição verificada a uma campanha ativa | escolher destino, pagar não verificada, pagar duas vezes, pagar histórico antigo |
| sponsor | atestar a própria campanha, trocar `refundTo` | sacar antes do prazo |
| qualquer um | disparar `refund` depois do prazo | mudar o destino do reembolso |

**Risco aceito conscientemente:** um atestador comprometido pode atribuir
contribuições verificadas *fora da zona* à campanha (a zona é off-chain). O
dano fica limitado pelas regras acima e pela pausa. Por isso: campanhas pequenas
(até ~US$200) até haver auditoria.

## 4. Onde eu mais gostaria de outro olhar

1. **`_pullExact` / `_pushExact`** — chamadas de baixo nível ao USDC com
   conferência de saldo antes/depois (a Arc tem particularidades: USDC nativo
   com 18 decimais e interface ERC-20 com 6; blocklist). A checagem de
   `_pushExact` (`afterBal + amount > before`) está certa?
2. **Ordem efeitos → interação** em `payContribution` e `refund`, mais o
   `nonReentrant`. Algum caminho de reentrância pelo Oracle (contrato nosso,
   mas externo a este)?
3. **`startBlock` com `block.number`** vs. `deadline` com `block.timestamp`
   (na Arc, timestamp não é estritamente crescente em blocos sub-segundo).
4. **`setRefundRecipient`** — o sponsor pode trocar o destino a qualquer
   momento, inclusive depois do prazo e antes de alguém chamar `refund`. Algum
   problema nisso?
5. **Limites** (`MIN_REWARD` 0,01, `MAX_REWARD` 100, `MAX_ITEMS` 100k,
   `MIN_DEPOSIT` 10 USDC, duração 1–366 dias) — algo que permita griefing
   (ex.: encher a lista de campanhas)?
6. **`Admin2Step`** — transferência de admin em duas etapas (`transferAdmin` +
   `acceptAdmin`). Vai para um Safe na mainnet.
7. Qualquer coisa que quebre as promessas da seção 2.

## 5. Fora do escopo desta revisão

- `SteplessOracle`, `RewardDistributor`, `X402API` (outros contratos do projeto).
- O servidor (Vercel) que decide zona/categoria e a prova de presença.

---

Se encontrar algo, pode abrir uma issue no GitHub ou mandar por e-mail. Se
preferir, uma conversa de 20 min por chamada também ajuda muito.
