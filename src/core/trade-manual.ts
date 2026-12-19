import { SEARCHABLE_SECTIONS, type ParsedGear } from './gear';
import type { TradeListing } from './trade-client';
import { baseSearch } from './trade-query';
import { variableValues, type StatCatalog } from './trade-stats';
import { byImportance, modWeight } from './trade-weights';

/** Busca exata = mínimo igual ao valor do item; ampla = 10% abaixo (como o "Broad (-10%)" dos outros apps). */
export type SearchMode = 'exact' | 'broad';
const FACTOR: Record<SearchMode, number> = { exact: 1, broad: 0.9 };

/** Um mod do item como filtro editável no overlay. */
export interface ModFilter {
  /** Id do stat no trade. */
  id: string;
  text: string;
  enabled: boolean;
  /** Valor do item (mods com um só valor variável); undefined = só presença. */
  value?: number;
  /** Mínimo usado na busca; undefined = sem mínimo. */
  min?: number;
}

function minFor(value: number, mode: SearchMode): number {
  const m = value * FACTOR[mode];
  return Number.isInteger(value) ? Math.floor(m) : Math.floor(m * 10) / 10;
}

/** Filtros iniciais: todo mod reconhecido pelo trade, ligado se não for "fraco", em ordem de importância. */
export function initialFilters(gear: ParsedGear, catalog: StatCatalog, mode: SearchMode): ModFilter[] {
  const out: ModFilter[] = [];
  for (const mod of byImportance(gear.mods.filter((m) => SEARCHABLE_SECTIONS.includes(m.section)))) {
    const stat = catalog.match(mod);
    if (!stat) continue;
    const vars = variableValues(mod.values, stat.text);
    const value = vars.length === 1 ? vars[0] : undefined;
    out.push({ id: stat.id, text: mod.text, enabled: modWeight(mod) > 0, value, min: value === undefined ? undefined : minFor(value, mode) });
  }
  return out;
}

/** Aplica exata/ampla aos mínimos (sobrescreve edições manuais, como ao trocar o modo no outro app). */
export function applyMode(filters: ModFilter[], mode: SearchMode): ModFilter[] {
  return filters.map((f) => (f.value === undefined ? f : { ...f, min: minFor(f.value, mode) }));
}

export interface ManualOptions {
  /** Só anúncios com compra instantânea (status "securable"). */
  instantBuyout: boolean;
}

/** Busca exatamente o que o jogador configurou: todos os mods ligados (E), sem relaxar nada sozinho. */
export function buildManualQuery(
  gear: ParsedGear,
  filters: ModFilter[],
  opts: ManualOptions,
): { ok: true; body: unknown } | { ok: false; message: string } {
  const base = baseSearch(gear);
  if (!base.ok) return base;
  const on = filters.filter((f) => f.enabled);
  const query: Record<string, any> = {
    status: { option: opts.instantBuyout ? 'securable' : 'online' },
    stats: on.length
      ? [{
          type: 'and',
          filters: on.map((f) => ({
            id: f.id,
            disabled: false,
            ...(f.min !== undefined && Number.isFinite(f.min) ? { value: { min: f.min } } : {}),
          })),
        }]
      : [],
    ...base.query,
  };
  return { ok: true, body: { query, sort: { price: 'asc' } } };
}

/** "há 5 min", "há 3 h", "há 2 d". */
export function ago(iso: string | undefined, now: number): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 90) return 'agora';
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return `há ${Math.round(s / 86400)} d`;
}

export interface ListingRow {
  price: string;
  account: string;
  listed: string;
}

export function listingRows(listings: TradeListing[], now: number): ListingRow[] {
  return listings.map((l) => ({
    price: l.price ? `${l.price.amount} ${l.price.currency}` : '—',
    account: l.account ?? '—',
    listed: ago(l.listed, now),
  }));
}

/** Confiança só pela quantidade de anúncios (não adivinha semelhança: a busca já é a que o jogador pediu). */
export function reliability(count: number): 'baixa' | 'média' | 'alta' {
  return count >= 10 ? 'alta' : count >= 3 ? 'média' : 'baixa';
}
