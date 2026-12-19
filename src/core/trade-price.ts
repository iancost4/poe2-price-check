import type { TradeListing } from './trade-client';
import type { OverlayView } from './types';
import { fmt } from './format';
import type { ParsedGear } from './gear';
import type { BuiltQuery } from './trade-query';
import type { Assessment } from './trade-similarity';

export interface PriceSummary {
  /** Anúncios com preço convertível usados no cálculo. */
  count: number;
  total: number;
  minDivine: number;
  medianDivine: number;
  maxDivine: number;
  /** Quantos Exalted valem 1 Divine (para exibir também em Exalted). */
  exaltedPerDivine?: number;
}

/** Nome da moeda do trade (id) -> nome na poe.ninja. */
export const TRADE_CURRENCY_NAMES: Record<string, string> = {
  divine: 'Divine Orb', exalted: 'Exalted Orb', chaos: 'Chaos Orb', alch: 'Orb of Alchemy',
  mirror: 'Mirror of Kalandra',
};

export function median(sorted: number[]): number {
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
}

/** Converte os anúncios para Divine e resume em mín/mediana/máx. `toDivine` vem da poe.ninja. */
export function summarize(
  listings: TradeListing[],
  total: number,
  toDivine: (amount: number, currency: string) => number | undefined,
  exaltedPerDivine?: number,
): PriceSummary | null {
  const prices = listings
    .map((l) => (l.price ? toDivine(l.price.amount, l.price.currency) : undefined))
    .filter((v): v is number => v !== undefined && Number.isFinite(v))
    .sort((a, b) => a - b);
  if (!prices.length) return null;
  return {
    count: prices.length,
    total,
    minDivine: prices[0],
    medianDivine: median(prices),
    maxDivine: prices[prices.length - 1],
    exaltedPerDivine,
  };
}

function titleCase(s: string): string {
  return `${s[0].toUpperCase()}${s.slice(1)}`;
}

function subtitleOf(gear: ParsedGear): string {
  const rarity = gear.rarity === 'Rare' ? 'Raro' : gear.rarity === 'Magic' ? 'Mágico' : 'Normal';
  return `${rarity} · ${gear.tier ? `Tier ${gear.tier}` : gear.baseType ?? gear.itemClass}`;
}

/** Overlay de andamento (nenhum preço ainda). */
export function progressView(gear: ParsedGear, q: BuiltQuery): OverlayView {
  return {
    kind: 'info',
    title: gear.name,
    subtitle: subtitleOf(gear),
    rows: [],
    footer: `Buscando no trade… ${q.label} (${q.levelDetail})`,
  };
}

export interface ViewOpts {
  /** Quantas buscas foram feitas até aqui. */
  tried?: number;
  /** Texto de andamento enquanto o app refina em segundo plano (ex.: "buscando mais parecidos…"). */
  refining?: string;
}

/** Preço + confiança de um resultado avaliado; `a` null = nenhuma busca achou anúncios. */
export function tradeView(gear: ParsedGear, a: Assessment | null, q: BuiltQuery, opts: ViewOpts = {}): OverlayView {
  const { tried = 1, refining } = opts;
  const title = gear.name;
  const subtitle = subtitleOf(gear);
  if (!a) {
    return {
      kind: 'error', title, subtitle, rows: [],
      footer: `Sem preço: ${tried} busca${tried > 1 ? 's' : ''} sem anúncios, até "${q.levelName.toLowerCase()}".`,
    };
  }
  const s = a.summary;
  const confLabel = `${titleCase(a.confidence)}${q.note ? ` · ${q.note}` : ''}`;
  const both = (d: number) => {
    const ex = s.exaltedPerDivine ? ` ≈ ${fmt(d * s.exaltedPerDivine)} ex` : '';
    return `${fmt(d)} div${ex}`;
  };
  const ads = a.scored
    ? `${a.similar} parecido${a.similar === 1 ? '' : 's'} de ${a.count} anúncios`
    : `${s.count} de ${s.total} anúncios`;
  const provisional = a.confidence === 'baixa' || Boolean(refining);
  const parts = [`trade · ${q.label} (${q.levelDetail})`, ads];
  if (tried > 1) parts.push(`${tried} buscas`);
  return {
    kind: 'price',
    title,
    subtitle: refining ? `${subtitle} · ⟳` : subtitle,
    // Os anúncios vêm ordenados do mais barato (só os 10 primeiros): é sempre um piso, não o preço "justo".
    // Com confiança baixa ou ainda refinando, o número de destaque é "a partir de" (menor), não a mediana.
    rows: [
      provisional
        ? { label: 'A partir de', value: both(s.minDivine), main: true }
        : { label: 'Mediana dos mais baratos', value: both(s.medianDivine), main: true },
      ...(provisional ? [{ label: 'Mediana', value: both(s.medianDivine) }] : [{ label: 'Menor', value: both(s.minDivine) }]),
      { label: 'Maior', value: both(s.maxDivine) },
      { label: 'Confiança', value: confLabel },
    ],
    footer: `${refining ? `⟳ ${refining} · ` : ''}${parts.join(' · ')}`,
  };
}
