import type { ParsedGear } from './gear';
import type { NinjaPrices } from './ninja';
import { buildTradeQuery } from './trade-query';
import { summarize, tradeView, TRADE_CURRENCY_NAMES } from './trade-price';
import { TradeRateLimitError, type TradeClient } from './trade-client';
import { StatCatalog } from './trade-stats';
import type { OverlayView } from './types';

export interface CatalogStore {
  read(): { fetchedAt: number; raw: unknown } | null;
  write(v: { fetchedAt: number; raw: unknown }): void;
}

const CATALOG_TTL_MS = 24 * 3600_000;

/** Orquestra v2: catálogo de stats -> query -> 1 busca no trade -> preço em Divine/Exalted. */
export class GearPricer {
  private catalog: StatCatalog | null = null;
  private catalogAt = 0;

  constructor(
    private readonly trade: TradeClient,
    private readonly ninja: NinjaPrices,
    private readonly store?: CatalogStore,
    private readonly now: () => number = Date.now,
  ) {}

  private async loadCatalog(): Promise<StatCatalog> {
    if (this.catalog && this.now() - this.catalogAt < CATALOG_TTL_MS) return this.catalog;
    const disk = this.store?.read();
    if (disk && this.now() - disk.fetchedAt < CATALOG_TTL_MS) {
      this.catalog = StatCatalog.fromResponse(disk.raw);
      this.catalogAt = disk.fetchedAt;
      return this.catalog;
    }
    const raw = await this.trade.stats();
    this.catalog = StatCatalog.fromResponse(raw);
    this.catalogAt = this.now();
    this.store?.write({ fetchedAt: this.catalogAt, raw });
    return this.catalog;
  }

  async price(gear: ParsedGear): Promise<OverlayView> {
    const fail = (footer: string): OverlayView => ({ kind: 'error', title: gear.name, subtitle: '', rows: [], footer });
    try {
      const catalog = await this.loadCatalog();
      const built = buildTradeQuery(gear, catalog);
      if (!built.ok) return fail(built.message);
      const res = await this.trade.search(built.query.body);
      const conv = await this.ninja.currencyConverter();
      const toDivine = (amount: number, id: string) => {
        const name = TRADE_CURRENCY_NAMES[id];
        return name && conv ? conv.toDivine(amount, name) : undefined;
      };
      const summary = summarize(res.listings, res.total, toDivine, conv?.exaltedPerDivine);
      return tradeView(gear, summary, built.query.used.length, built.query.skipped.length);
    } catch (err) {
      if (err instanceof TradeRateLimitError) return fail(err.message);
      return fail(`Falha no trade: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
