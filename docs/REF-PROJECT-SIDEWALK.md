# Referência: Project Sidewalk (Univ. of Washington)

Site: https://sidewalk-dc.cs.washington.edu/ · São Paulo: https://sidewalk-sao-paulo.cs.washington.edu
Código: https://github.com/ProjectSidewalk/SidewalkWebpage · API pública: /api em cada cidade
Analisado em 23/12/2026 (versão 11.24.0 do site).

## O que é
Mapeamento colaborativo de **calçadas** feito de casa: o voluntário "anda" pelo
Street View e marca problemas (falta de rampa, buraco, obstáculo, calçada
inexistente) e dá uma nota de gravidade. Outros voluntários validam. Os rótulos
treinam IA que já encontra problemas sozinha (DC: 96% mapeado, ~1.711 km,
~249 mil rótulos, +51 mil validações por IA).

- Feito pelo Makeability Lab (UW) com UIC; financiado por NSF, Google, Sloan.
- ~50 cidades: EUA, Brasil (São Paulo), Chile, México, Holanda, França, Índia, NZ…
- Ferramentas: Explorar, Validar, Mapa de rótulos, AccessScore (nota do bairro),
  Relatórios, Ranking, Histórias, Rotas/RouteBuilder, API.

## Diferença para o Stepless
| | Project Sidewalk | Stepless |
|---|---|---|
| Foco | Calçada (o caminho) | Entrada do lugar (degrau, rampa, banheiro) |
| Como coleta | Remoto, Street View | No local, foto + GPS |
| Prova | Validação por outros voluntários | Foto no local + IA antifraude + verificador + on-chain |
| Incentivo | Ranking (voluntário) | Recompensa em USDC por parceiros |
| Dados | Pesquisa acadêmica, aberta | Aberta + registro na Arc |

São **complementares**: eles dizem se dá para chegar; o Stepless diz se dá para entrar.

## Ideias para aproveitar (por ordem de esforço)
1. **Validar no estilo deles** — tela rápida "isso está certo? sim/não" com a
   foto. Já temos "reconfirmar/mudou"; dá para virar um modo "Validar" contínuo.
2. **Nota do bairro (como AccessScore)** — % de lugares acessíveis por região na
   busca e no painel de parceiros. Ótimo argumento para campanhas.
3. **Ranking e histórias** — mapeadores do mês (combina com os selos não transferíveis).
4. **Usar a API deles em São Paulo** — mostrar problemas de calçada perto do
   lugar ("chegada difícil"), separado dos dados do Stepless, com crédito.
   Antes: conferir a licença dos dados na página /api.
5. **Contato acadêmico** — eles abrem novas cidades ("Your city here" em
   accessiblecommunities.org). Um contato com o time (sidewalk@cs.uw.edu) pode
   render parceria, citação ou dados. Não sugerir parceria publicamente sem acordo.
