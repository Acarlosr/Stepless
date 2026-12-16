/**
 * Tipos de navegação compartilhados.
 *
 * Ficam aqui (e não em App.tsx) para as telas importarem sem criar import
 * circular com App.tsx — o mesmo problema que já derrubou o app no Hermes
 * (ver src/config/colors.ts).
 */

/** Ação pedida ao abrir o mapa a partir da tela inicial simples. */
export type MapAction = 'search' | 'add';

export type TabParamList = {
  Home: undefined;
  /** Busca em lista (modo simples) — aba escondida, aberta pela tela inicial. */
  Search: undefined;
  Map: { action?: MapAction; nonce?: number } | undefined;
  Rewards: undefined;
  Profile: undefined;
};
