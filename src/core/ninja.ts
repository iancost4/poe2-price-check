import type { LookupResult, ParsedItem, PriceQuote } from './types';

/** Datasets "exchange": itens fungíveis (currency e afins). Preço base = Divine. */
export const EXCHANGE_TYPES = [
  'Currency', 'Fragments', 'Abyss', 'UncutGems', 'LineageSupportGems', 'Essences',
  'SoulCores', 'Idols', 'Runes', 'Ritual', 'Expedition', 'Delirium', 'Breach',
] as const;

/** Datasets "stash": únicos. Preço base = Divine. */
export const UNIQUE_TYPES = [
  'UniqueWeapons', 'UniqueArmours', 'UniqueAccessories', 'UniqueFlasks', 'UniqueJewels', 'UniqueTablets',
] as const;

export type DatasetType = (typeof EXCHANGE_TYPES)[number] | (typeof UNIQUE_TYPES)[number];

const BASE = 'https://poe.ninja/poe2/api/economy';

export function datasetUrl(league: string, type: DatasetType): string {
  const path = (UNIQUE_TYPES as readonly string[]).includes(type) ? 'stash/current/item' : 'exchange/current';
  return `${BASE}/${path}/overview?league=${encodeURIComponent(league)}&type=${type}`;
}

/** Entrada normalizada: o resto do app não depende do formato bruto da poe.ninja. */
export interface PriceEntry {
  name: string;
  baseType?: string;
  corrupted?: boolean;
  divine: number;
  exalted: number;
  chaos: number;
  /** Volume negociado (exchange). */
  volume?: number;
  /** Anúncios ativos (únicos). */
  listings?: number;
}

interface Rates { exalted?: number; chaos?: number }

/** Converte a resposta bruta da poe.ninja em entradas normalizadas. */
export function normalize(type: DatasetType, raw: any): PriceEntry[] {
  const rates: Rates = raw?.core?.rates ?? {};
  const toEntry = (divine: number) => ({
    divine,
    exalted: divine * (rates.exalted ?? NaN),
    chaos: divine * (rates.chaos ?? NaN),
  });
  const clean = <T extends PriceEntry>(e: T): T => {
    if (!Number.isFinite(e.exalted)) delete (e as Partial<PriceEntry>).exalted;
    if (!Number.isFinite(e.chaos)) delete (e as Partial<PriceEntry>).chaos;
    return e;
  };

  if ((UNIQUE_TYPES as readonly string[]).includes(type)) {
    return (raw?.lines ?? [])
      .filter((l: any) => typeof l?.primaryValue === 'number' && l?.name)
      .map((l: any) =>
        clean({
          name: l.name as string,
          baseType: l.baseType as string | undefined,
          corrupted: Boolean(l.corrupted),
          listings: l.listingCount as number | undefined,
          ...toEntry(l.primaryValue),
        }),
      );
  }
  const names = new Map<string, string>();
  for (const it of raw?.items ?? []) names.set(it.id, it.name);
  return (raw?.lines ?? [])
    .filter((l: any) => typeof l?.primaryValue === 'number' && names.has(l.id))
    .map((l: any) =>
      clean({
        name: names.get(l.id)!,
        volume: l.volumePrimaryValue as number | undefined,
        ...toEntry(l.primaryValue),
      }),
    );
}

export interface DiskStore {
  read(key: string): { fetchedAt: number; entries: PriceEntry[] } | null;
  write(key: string, value: { fetchedAt: number; entries: PriceEntry[] }): void;
}

export interface NinjaOptions {
  league: string;
  ttlMs: number;
  fetchJson: (url: string) => Promise<unknown>;
  now?: () => number;
  disk?: DiskStore;
}

interface CacheSlot {
  fetchedAt: number;
  entries: PriceEntry[];
  byName: Map<string, PriceEntry[]>;
  stale: boolean;
}

const norm = (s: string) => s.trim().toLowerCase();

const EXCHANGE_BY_HINT: Record<string, DatasetType[]> = {
  currency: ['Currency', 'Fragments', 'Abyss', 'Delirium', 'Breach', 'Expedition', 'Ritual'],
  rune: ['Runes'],
  'soul-core': ['SoulCores'],
  omen: ['Ritual'],
  essence: ['Essences'],
  talisman: ['Abyss'],
  'uncut-gem': ['UncutGems'],
  fragment: ['Fragments', 'Breach'],
  other: [],
};

const UNIQUE_BY_CLASS: [RegExp, DatasetType][] = [
  [/body armour|helmet|glove|boot|shield|buckler|focus|foci/i, 'UniqueArmours'],
  [/ring|amulet|belt|quiver/i, 'UniqueAccessories'],
  [/bow|staff|staves|wand|sceptre|spear|mace|flail|crossbow|talisman|dagger|sword|axe|claw/i, 'UniqueWeapons'],
  [/flask|charm/i, 'UniqueFlasks'],
  [/jewel/i, 'UniqueJewels'],
  [/tablet/i, 'UniqueTablets'],
];

export class NinjaPrices {
  private slots = new Map<DatasetType, CacheSlot>();
  private inflight = new Map<DatasetType, Promise<CacheSlot | null>>();
  private readonly now: () => number;

  constructor(private readonly opts: NinjaOptions) {
    this.now = opts.now ?? Date.now;
  }

  clearCache(): void {
    this.slots.clear();
  }

  private build(entries: PriceEntry[], fetchedAt: number, stale: boolean): CacheSlot {
    const byName = new Map<string, PriceEntry[]>();
    for (const e of entries) {
      const k = norm(e.name);
      byName.set(k, [...(byName.get(k) ?? []), e]);
    }
    return { fetchedAt, entries, byName, stale };
  }

  /** Devolve o dataset do cache (válido), da rede, ou do cache vencido se a rede falhar. */
  private async dataset(type: DatasetType): Promise<CacheSlot | null> {
    const key = `${this.opts.league}:${type}`;
    let slot = this.slots.get(type);
    if (!slot && this.opts.disk) {
      const d = this.opts.disk.read(key);
      if (d) {
        slot = this.build(d.entries, d.fetchedAt, false);
        this.slots.set(type, slot);
      }
    }
    if (slot && this.now() - slot.fetchedAt < this.opts.ttlMs) return slot;

    const running = this.inflight.get(type);
    if (running) return running;

    const p = (async () => {
      try {
        const raw = await this.opts.fetchJson(datasetUrl(this.opts.league, type));
        const entries = normalize(type, raw);
        const fresh = this.build(entries, this.now(), false);
        this.slots.set(type, fresh);
        this.opts.disk?.write(key, { fetchedAt: fresh.fetchedAt, entries });
        return fresh;
      } catch {
        if (slot) {
          const old = { ...slot, stale: true };
          this.slots.set(type, old);
          return old;
        }
        return null;
      } finally {
        this.inflight.delete(type);
      }
    })();
    this.inflight.set(type, p);
    return p;
  }

  private quote(e: PriceEntry, type: DatasetType, slot: CacheSlot): PriceQuote {
    return {
      name: e.name,
      category: type,
      divine: e.divine,
      exalted: e.exalted,
      chaos: e.chaos,
      volume: e.volume,
      listings: e.listings,
      fetchedAt: slot.fetchedAt,
      stale: slot.stale,
    };
  }

  private async search(
    types: DatasetType[],
    pick: (c: PriceEntry[]) => PriceEntry | undefined,
    name: string,
  ): Promise<{ quote?: PriceQuote; networkFailed: boolean }> {
    let networkFailed = false;
    for (const type of types) {
      const slot = await this.dataset(type);
      if (!slot) {
        networkFailed = true;
        continue;
      }
      const cands = slot.byName.get(norm(name));
      const hit = cands && pick(cands);
      if (hit) return { quote: this.quote(hit, type, slot), networkFailed };
    }
    return { networkFailed };
  }

  /** Conversão de moedas do trade para Divine usando os preços da poe.ninja (null se indisponível). */
  async currencyConverter(): Promise<{
    toDivine: (amount: number, name: string) => number | undefined;
    exaltedPerDivine?: number;
  } | null> {
    const slot = await this.dataset('Currency');
    if (!slot) return null;
    const unit = (name: string) => slot.byName.get(norm(name))?.[0]?.divine;
    return {
      toDivine: (amount, name) => {
        const u = unit(name);
        return u === undefined ? undefined : amount * u;
      },
      exaltedPerDivine: slot.byName.get('divine orb')?.[0]?.exalted,
    };
  }

  async lookup(item: ParsedItem): Promise<LookupResult> {
    let types: DatasetType[];
    let pick: (c: PriceEntry[]) => PriceEntry | undefined = (c) => c[0];

    if (item.kind === 'unique') {
      const byClass = UNIQUE_BY_CLASS.find(([re]) => re.test(item.itemClass))?.[1];
      types = [...(byClass ? [byClass] : []), ...UNIQUE_TYPES.filter((t) => t !== byClass)];
      // Mesmo nome pode ter vários tipos-base (ex.: "Silk Robe" vs "Runemastered Silk Robe").
      pick = (c) => {
        const sameBase = c.filter((e) => !item.baseType || norm(e.baseType ?? '') === norm(item.baseType));
        const pool = sameBase.length ? sameBase : c;
        return (
          pool.find((e) => Boolean(e.corrupted) === item.corrupted) ??
          [...pool].sort((a, b) => (b.listings ?? 0) - (a.listings ?? 0))[0]
        );
      };
    } else if (item.kind === 'gem') {
      types = ['LineageSupportGems'];
    } else {
      const hinted = EXCHANGE_BY_HINT[item.hint] ?? [];
      types = [...hinted, ...EXCHANGE_TYPES.filter((t) => !hinted.includes(t))];
    }

    const { quote, networkFailed } = await this.search(types, pick, item.name);
    if (quote) return { found: true, quote };
    if (networkFailed) {
      return { found: false, reason: 'network', message: 'Sem conexão com a poe.ninja e sem cache disponível.' };
    }
    const why =
      item.kind === 'gem'
        ? 'A poe.ninja não tem preços para gemas comuns do PoE2 (só Lineage e Uncut).'
        : 'Item não encontrado na poe.ninja desta liga.';
    return { found: false, reason: 'not-listed', message: why };
  }
}
