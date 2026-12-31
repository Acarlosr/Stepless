# Stepless — Roteiro até a Arc Mainnet

Checklist do que falta para o dApp sair da testnet e ir para a mainnet com
dinheiro real. Marque `[x]` ao concluir. Ordem importa: cada fase depende da
anterior.

**Legenda:** 👤 você faz · 🤖 Claude faz · 🤝 juntos

Estado em 07/12/2026: Fase 1 concluída (campanha #2 pagou na testnet), site e
app v1.3.1 no ar. Próximo: Fase 2, começando pelo Safe.

---

## Fase 1 — Terminar o ensaio na testnet ✅ (concluída em 02/12/2026)

O objetivo é provar o ciclo completo antes de qualquer dinheiro real.

- [x] 👤 Enviar o commit pendente (`frontend/admin.html`, `frontend/campanhas.js`)
- [x] 👤 Registrar um local dentro da zona de uma campanha ("Drogaria São Paulo",
      campanha #2, app v1.3.1, prova pela localização do celular)
- [x] 👤 Aprovar o local em `dashboard.html` com a carteira pessoal `0xfbBE…9686`
- [x] 🤝 Conferir:
  - [x] USDC chegou na carteira de quem mapeou (0,25 USDC, tx `0x718ec4b4…e1ca`)
  - [x] `campanhas.html` mostra "1 de 100 locais pagos"
  - [x] A busca mostra o aviso "💰 Campanha ativa perto daqui"
- [x] 👤 Devolução de saldo testada (campanha #1, 10 USDC de volta, tx `0xb788…9d35`)
- [x] 🤝 Sobra voltou para a conta Admin (`0x828D…12b4`)

> Se algo falhar aqui, corrigimos na testnet. **Não avance para a Fase 4 com
> pendência nesta fase.**

---

## Fase 2 — Segurança

Na mainnet, uma chave vazada ou perdida significa dinheiro perdido. O projeto
já perdeu contratos uma vez por chave perdida (v1) e teve chave vazada no git.

- [ ] 👤 **Criar um multisig (Safe)** em app.safe.global, rede **Arc mainnet**
  - Conferido em 07/12/2026: o Safe suporta oficialmente a **Arc** (chainId
    `5042`, nome curto `arc`) e a **Arc Testnet** (`5042002`). Gás pago em USDC.
  - Na Arc, o Safe **desativa WalletConnect, Ledger e Trezor**: conectar com
    extensão de navegador (MetaMask ou Rabby). Deixar só UMA extensão de
    carteira ativa na hora, para evitar briga por `window.ethereum`.
  - [ ] **Ensaio grátis antes:** criar um Safe 2-de-3 na **Arc Testnet** com
        os mesmos três donos e mandar uma transação de teste (ex.: 1 USDC de
        volta para você). Assim todo mundo aprende a assinar sem risco.
  - [ ] Regra **2 de 3 assinaturas**
  - [ ] Donos: sua carteira principal, uma carteira **reserva** (guardada
        separada, ex.: seed em papel) e uma pessoa de confiança
  - [ ] Anotar o endereço do Safe — ele será o **admin** dos contratos
  - O Safe precisa de um pouco de USDC (~$1–2) para pagar o gás das
    assinaturas (`acceptAdmin` × 4, `setVerifier`)
- [ ] 👤 **Criar contas novas só para a mainnet** (nunca reaproveitar chaves da testnet):
  - [ ] Deployer (só para o deploy; depois é descartada)
  - [ ] Relayer (registra os locais)
  - [ ] Verificador do servidor (envia as aprovações on-chain)
  - [ ] Attester (paga as campanhas)
- [ ] 🤖 **Separar os ambientes na Vercel**: um projeto para a mainnet, com
      chaves próprias, e o atual continua como testnet
- [ ] 🤖 Conferir que nenhuma chave aparece no código (Secret Scan do CI)

---

## Fase 3 — Conteúdo e jurídico

- [x] 🤖 Rascunho de **Termos de Uso** (`frontend/termos.html`) (o que é o Stepless, responsabilidades,
      campanhas, sem promessa de pagamento fora de campanha)
- [x] 🤖 Rascunho de **Política de Privacidade (LGPD)** (`frontend/privacidade.html`): fotos e localização
      são dados pessoais; o que fica público na blockchain e no IPFS não pode
      ser apagado — isso precisa estar claro antes do envio
- [ ] 👤 Revisão dos termos por um advogado (recomendado)
- [~] 🤖 Caixa de **aceite dos termos** antes do primeiro envio — site ✅ (envio e criação de campanha); app ⏳ no próximo APK
- [x] 👤 Preencher os campos `[colchetes]` (Antonio Sena, São Paulo/SP, steplesslat@gmail.com, 07/12/2026; sem CPF publicado)
- [ ] 🤖 Trocar os textos de "fase de testes / testnet / USDC de teste" pelos
      da mainnet (site, app, `como-sacar-recompensas.html`)
- [ ] 🤝 **Revisão do contrato `CampaignEscrow`** por outra pessoa (guia pronto em `docs/REVISAO-CAMPAIGNESCROW.md`; opção: auditoria "max preset" no Arc Studio)
  - Opções: revisão na comunidade Arc, programa de grants da Circle, auditor
  - Até lá: **campanhas pequenas** (até ~$200 cada)
- [x] 🤖 Página/seção explicando para **parceiros** como funciona a campanha (`frontend/parceiros.html`, 07/12)
      (garantias: só paga verificado, sobra volta, ninguém saca)

---

## Fase 4 — Deploy na mainnet

- [ ] 🤖 Conferir as diferenças da Arc (docs.arc.io/arc/references/evm-differences): piso de 20 Gwei no `maxFeePerGas`, revert de blocklist sem recibo; usar **Arc Foundry** (arc-forge) no deploy
- [ ] 👤 **Vercel Pro** no projeto da mainnet (Hobby não permite uso comercial)
- [ ] 👤 Colocar **USDC real**:
  - [ ] Deployer: ~$2–5 (gás do deploy)
  - [ ] Relayer, Verificador e Attester: ~$5 cada (gás das transações)
- [ ] 👤 Cadastrar no GitHub o segredo `DEPLOYER_PRIVATE_KEY_MAINNET`
- [ ] 👤 Rodar **Actions → Deploy contratos**:
  - Rede: `arc-mainnet`
  - Admin: **endereço do Safe**
  - Relayer, Verificador, Atestador: as contas novas da mainnet
  - Confirmação: `sim`
- [ ] 👤 Pelo Safe, chamar `acceptAdmin()` nos **4 contratos**
- [ ] 👤 Pelo Safe, dar o papel de **verificador** às carteiras dos revisores humanos
- [ ] 🤖 Atualizar `config/networks.json` (mainnet), regenerar a config de rede
- [ ] 👤 Variáveis no projeto Vercel da mainnet:
      `STEPLESS_NETWORK=arc-mainnet`, `ORACLE_ADDRESS`, `DISTRIBUTOR_ADDRESS`,
      `X402_ADDRESS`, `CAMPAIGN_ESCROW_ADDRESS`, `RELAYER_PRIVATE_KEY`,
      `ATTESTER_PRIVATE_KEY` (**sem** `VERIFIER_PRIVATE_KEY`: o revisor assina on-chain com a própria carteira — auditoria A1), Upstash, OpenRouter
- [ ] 👤 Apontar o domínio `stepless.lat` para o projeto da mainnet
- [ ] 🤝 Conferir `stepless.lat/api/setup` → **8/8 verdes**, sem alerta crítico
- [ ] 🤖👤 **APK novo** apontando para a mainnet + release no GitHub
- [ ] 👤 Queimar/descartar a chave do Deployer

---

## Fase 5 — Lançamento

- [ ] 🤝 Primeiro teste real com **valor mínimo** (registrar, aprovar)
- [ ] 👤 **Primeiro parceiro real** (associação, comércio, secretaria de turismo)
- [ ] 👤 Primeira campanha **pequena** (até ~$200), numa cidade brasileira
- [ ] 🤖 Mural mostrar as **marcas que patrocinam campanhas**
- [ ] 👤 Post no **grupo USDC** do Arc House (resposta ao post do Pi Edra sobre escrow)
- [x] 👤 **Vídeo** para o capítulo Brasil (apresentado no meetup da Arc no RJ, 29/11)
- [ ] 👤 Atualizar a candidatura ao **Circle Developer Grant** com o modelo de campanhas

---

## Depois do lançamento (acompanhamento)

- Saldo de gás do Relayer, Verificador e Attester (alerta quando baixo)
- `/api/setup` periodicamente
- Campanhas vencidas com saldo → lembrar o parceiro de clicar em "Devolver"
- Revisar avisos novos do forge-lint a cada mudança em contrato
