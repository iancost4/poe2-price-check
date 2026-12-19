import type { ParsedGear } from './gear';
import type { NinjaPrices } from './ninja';
import { buildTradeQuery, LEVELS, type BuiltQuery } from './trade-query';
import { progressView, summarize, tradeView, TRADE_CURRENCY_NAMES } from './trade-price';
import { TradeRateLimitError, type TradeClient } from './trade-client';
import { StatCatalog } from './trade-stats';
import type { OverlayView } from './types';

export interface GearDebug {
  gear: ParsedGear;
  catalogSize: number;
  used: string[];
  skipped: string[];
  error?: string;
}

export interface CatalogStore {
  read(): { fetchedAt: number; raw: unknown } | null;
  write(v: { fetchedAt: number; raw: unknown }): void;
}

const CATALOG_TTL_MS = 24 * 3600_000;
/** Se o limite do trade exigir espera maior que isto, a cascata para em vez de esperar. */
const MAX_WAIT_MS = 4_000;

/** Orquestra v2: catálogo de stats -> query -> 1 busca no trade -> preço em Divine/Exalted. */
export class GearPricer {
  private catalog: StatCatalog | null = null;
  private catalogAt = 0;

  constructor(
    private readonly trade: TradeClient,
    private readonly ninja: NinjaPrices,
    private readonly store?: CatalogStore,
    private readonly now: () => number = Date.now,
    /** Diagnóstico: chamado a cada consulta com o que foi lido e o que casou. */
    private readonly onDebug?: (info: GearDebug) => void,
  ) {}

  private async loadCatalog(): Promise<StatCatalog> {
    if (this.catalog && this.now() - this.catalogAt < CATALOG_TTL_MS) return this.catalog;
    const disk = this.store?.read();
    if (disk && this.now() - disk.fetchedAt < CATALOG_TTL_MS) {
      const cached = StatCatalog.fromResponse(disk.raw);
      // Cache em disco vazio/corrompido (ex.: resposta inesperada de uma execução anterior) é ignorado.
      if (cached.size > 0) {
        this.catalog = cached;
        this.catalogAt = disk.fetchedAt;
        return cached;
      }
    }
    const raw = await this.trade.stats();
    const fresh = StatCatalog.fromResponse(raw);
    if (fresh.size === 0) {
      throw new Error('o catálogo de stats do trade veio vazio ou em formato inesperado');
    }
    this.catalog = fresh;
    this.catalogAt = this.now();
    this.store?.write({ fetchedAt: this.catalogAt, raw });
    return fresh;
  }

  /**
   * Cascata automática: uma pressão do atalho percorre os níveis, do mais exato ao mais amplo, até
   * achar anúncios. Cuidados com o limite do trade: buscas em série (o limitador espaça cada
   * requisição), buscas idênticas vêm do cache, níveis que gerariam a mesma busca são pulados
   * e a cascata PARA se o limite estiver perto (espera maior que MAX_WAIT_MS).
   */
  async price(gear: ParsedGear, onProgress?: (v: OverlayView) => void): Promise<OverlayView> {
    const fail = (footer: string): OverlayView => ({ kind: 'error', title: gear.name, subtitle: '', rows: [], footer });
    try {
      const catalog = await this.loadCatalog();
      const conv = await this.ninja.currencyConverter();
      const toDivine = (amount: number, id: string) => {
        const name = TRADE_CURRENCY_NAMES[id];
        return name && conv ? conv.toDivine(amount, name) : undefined;
      };

      let tried = 0;
      let previousBody = '';
      let last: BuiltQuery | undefined;
      for (let level = 0; level < LEVELS.length; level++) {
        const built = buildTradeQuery(gear, catalog, level);
        if (!built.ok) {
          if (level === 0) {
            this.onDebug?.({ gear, catalogSize: catalog.size, used: [], skipped: gear.mods.map((m) => m.text), error: built.message });
            return fail(`${built.message} (${gear.mods.length} linhas lidas, catálogo com ${catalog.size} stats)`);
          }
          continue;
        }
        const body = JSON.stringify(built.query.body);
        if (body === previousBody) continue; // este nível geraria a mesma busca do anterior
        previousBody = body;
        last = built.query;
        if (level === 0) this.onDebug?.({ gear, catalogSize: catalog.size, used: built.query.used, skipped: built.query.skipped });

        const wait = this.trade.blockedForMs();
        if (wait > MAX_WAIT_MS) {
          return fail(
            `Limite do trade próximo: parei no nível ${level}/${LEVELS.length} sem anúncios. Tente de novo em ${Math.ceil(wait / 1000)}s.`,
          );
        }
        onProgress?.(progressView(gear, built.query));
        tried++;
        const res = await this.trade.search(built.query.body);
        const summary = summarize(res.listings, res.total, toDivine, conv?.exaltedPerDivine);
        if (summary) return tradeView(gear, summary, built.query, tried);
      }
      return tradeView(gear, null, last!, tried);
    } catch (err) {
      if (err instanceof TradeRateLimitError) return fail(err.message);
      return fail(`Falha no trade: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
