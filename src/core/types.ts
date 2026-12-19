/** Tipos compartilhados entre parser, lookup e UI. */

export type ItemKind = 'currency' | 'unique' | 'gem';

/** Dica de categoria usada para escolher onde procurar na poe.ninja. */
export type CurrencyHint =
  | 'currency'
  | 'rune'
  | 'soul-core'
  | 'omen'
  | 'essence'
  | 'talisman'
  | 'uncut-gem'
  | 'fragment'
  | 'other';

export interface ParsedItem {
  kind: ItemKind;
  /** Nome que identifica o item (ex.: "Exalted Orb", "Kaoru's Overcoat", "Fireball"). */
  name: string;
  /** Tipo-base (só para únicos). */
  baseType?: string;
  itemClass: string;
  rarity: string;
  hint: CurrencyHint;
  /** Quantidade na pilha (1 se não for empilhável). */
  stackSize: number;
  itemLevel?: number;
  gemLevel?: number;
  corrupted: boolean;
}

export type ParseFailureReason =
  | 'empty'
  | 'not-an-item'
  | 'rare'
  | 'unidentified'
  | 'unsupported';

export type ParseResult =
  | { ok: true; item: ParsedItem }
  | { ok: false; reason: ParseFailureReason; message: string };

/** Preço unitário de um item, em várias moedas (as que a poe.ninja informar). */
export interface PriceQuote {
  name: string;
  /** Categoria da poe.ninja onde o preço foi achado (ex.: "Currency"). */
  category: string;
  exalted?: number;
  divine?: number;
  chaos?: number;
  /** Volume negociado (quando a poe.ninja informar), útil como indicador de liquidez. */
  volume?: number;
  /** Anúncios ativos (só para únicos). */
  listings?: number;
  /** Momento (ms) em que os dados foram baixados da poe.ninja. */
  fetchedAt: number;
  /** true se os dados vieram do cache vencido porque a rede falhou. */
  stale: boolean;
}

export type LookupResult =
  | { found: true; quote: PriceQuote }
  | { found: false; reason: 'not-listed' | 'network'; message: string };

/** O que o renderer precisa para desenhar o overlay. */
export interface OverlayView {
  kind: 'price' | 'error' | 'info';
  title: string;
  subtitle: string;
  rows: { label: string; value: string; main?: boolean }[];
  footer: string;
}
