import type { TradeListing } from './trade-client';
import type { OverlayView } from './types';
import { fmt } from './format';
import type { ParsedGear } from './gear';
import { confidenceFor, LEVELS, type BuiltQuery } from './trade-query';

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

export function tradeView(gear: ParsedGear, s: PriceSummary | null, q: BuiltQuery): OverlayView {
  const title = gear.name;
  const rarity = gear.rarity === 'Rare' ? 'Raro' : gear.rarity === 'Magic' ? 'Mágico' : 'Normal';
  const subtitle = `${rarity} · ${gear.tier ? `Tier ${gear.tier}` : gear.baseType ?? gear.itemClass}`;
  const lvl = `nível ${q.level + 1}/${LEVELS.length} · ${q.levelName} (${q.levelDetail})`;
  const more = q.level < LEVELS.length - 1 ? 'aperte o atalho de novo para relaxar a busca' : 'aperte de novo para voltar ao nível mais exato';
  if (!s) {
    const last = q.level === LEVELS.length - 1;
    const msg = last
      ? `Sem estimativa: nem a busca mais ampla (${q.levelName.toLowerCase()}) achou anúncios.`
      : `Nenhum anúncio — ${lvl}. ${more[0].toUpperCase()}${more.slice(1)}.`;
    return { kind: 'error', title, subtitle, rows: [], footer: msg };
  }
  const conf = confidenceFor(q.level, s.count);
  const confLabel = `${conf[0].toUpperCase()}${conf.slice(1)}${q.level === LEVELS.length - 1 ? ' · estimativa' : ''}`;
  const both = (d: number) => {
    const ex = s.exaltedPerDivine ? ` ≈ ${fmt(d * s.exaltedPerDivine)} ex` : '';
    return `${fmt(d)} div${ex}`;
  };
  return {
    kind: 'price',
    title,
    subtitle,
    rows: [
      { label: 'Mediana', value: both(s.medianDivine), main: true },
      { label: 'Menor', value: both(s.minDivine) },
      { label: 'Maior', value: both(s.maxDivine) },
      { label: 'Confiança', value: confLabel },
    ],
    footer: `trade · ${lvl} · ${s.count} de ${s.total} anúncios · ${more}`,
  };
}
