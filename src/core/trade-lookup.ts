import type { ParsedGear } from './gear';
import type { NinjaPrices } from './ninja';
import { buildTradeQuery, WIDE_LEVEL, type BuiltQuery, type RelaxLevel } from './trade-query';
import { assess, isBetter, scoringMods, type Assessment } from './trade-similarity';
import { progressView, summarize, tradeView, TRADE_CURRENCY_NAMES } from './trade-price';
import { TradeRateLimitError, type TradeClient } from './trade-client';
import { StatCatalog } from './trade-stats';
import { PanelSession, type PanelState } from './trade-panel';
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
/** Níveis tentados (do mais para o menos exigente) quando a busca larga não acha anúncios. */
const FALLBACK_LEVELS = [3, 4, 5];

export interface PriceHooks {
  /** Chamado com o primeiro preço (e a cada melhora) enquanto o app ainda refina. */
  onUpdate?: (v: OverlayView) => void;
  /** Marque `cancelled = true` para parar o refinamento (ex.: novo atalho). */
  token?: { cancelled: boolean };
}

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

  async loadCatalog(): Promise<StatCatalog> {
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
   * Preço rápido + refinamento em segundo plano:
   *  1. UMA busca larga (base/categoria + mods principais, mínimos folgados) → mostra o preço na hora
   *     (`hooks.onUpdate`), com a confiança calculada pontuando localmente os anúncios por semelhança;
   *  2. refina com buscas mais estritas (níveis 1 e 2), mostrando "buscando mais parecidos…", e
   *     atualiza preço/confiança se vier um resultado melhor; para ao chegar em confiança alta;
   *  3. se a busca larga não achar nada, relaxa (níveis 4, 5 e o piso da base) até achar algo.
   * Cuidados com o limite do trade: série, espaçamento, cache, parada quando o limite está perto,
   * e cancelamento (`hooks.token.cancelled`) se o jogador apertar o atalho de novo.
   */
  async price(gear: ParsedGear, hooks: PriceHooks = {}): Promise<OverlayView> {
    const fail = (footer: string): OverlayView => ({ kind: 'error', title: gear.name, subtitle: '', rows: [], footer });
    try {
      const catalog = await this.loadCatalog();
      const conv = await this.ninja.currencyConverter();
      const toDivine = (amount: number, id: string) => {
        const name = TRADE_CURRENCY_NAMES[id];
        return name && conv ? conv.toDivine(amount, name) : undefined;
      };
      const ours = scoringMods(gear, catalog);
      const seen = new Set<string>();
      let tried = 0;

      /** Faz (no máximo) uma busca do nível; null se pulada (mesma busca já feita / não monta). */
      const attempt = async (
        level: number | RelaxLevel,
        refining?: string,
      ): Promise<{ q: BuiltQuery; a: Assessment | null } | 'stop' | null> => {
        const built = buildTradeQuery(gear, catalog, level);
        if (!built.ok) return null;
        const body = JSON.stringify(built.query.body);
        if (seen.has(body)) return null;
        seen.add(body);
        const wait = this.trade.blockedForMs();
        if (wait > MAX_WAIT_MS) {
          this.limitNote = `Limite do trade próximo: tente de novo em ${Math.ceil(wait / 1000)}s.`;
          return 'stop';
        }
        if (!refining) hooks.onUpdate?.(progressView(gear, built.query));
        else if (hooks.token?.cancelled) return 'stop';
        tried++;
        const res = await this.trade.search(built.query.body);
        const levelConf = built.query.confidence;
        const a = assess(res.listings, ours, levelConf, (ls) => summarize(ls, res.total, toDivine, conv?.exaltedPerDivine));
        return { q: built.query, a };
      };

      this.limitNote = '';
      const first = buildTradeQuery(gear, catalog, WIDE_LEVEL);
      if (!first.ok) {
        this.onDebug?.({ gear, catalogSize: catalog.size, used: [], skipped: gear.mods.map((m) => m.text), error: first.message });
        return fail(`${first.message} (${gear.mods.length} linhas lidas, catálogo com ${catalog.size} stats)`);
      }
      this.onDebug?.({ gear, catalogSize: catalog.size, used: first.query.used, skipped: first.query.skipped });

      const wide = await attempt(WIDE_LEVEL);
      if (wide === 'stop') return fail(this.limitNote);
      if (wide && wide.a) {
        let best = { q: wide.q, a: wide.a };
        // Mostra já; refina em seguida.
        const refineLevels = [0, 1];
        const keepLooking = best.a.confidence !== 'alta';
        hooks.onUpdate?.(tradeView(gear, best.a, best.q, { tried, refining: keepLooking ? 'buscando mais parecidos…' : undefined }));
        if (keepLooking) {
          for (const lvl of refineLevels) {
            if (hooks.token?.cancelled) break;
            const r = await attempt(lvl, 'refine');
            if (r === 'stop') break;
            if (!r || !r.a) continue;
            if (isBetter(r.a, best.a)) {
              best = { q: r.q, a: r.a };
              hooks.onUpdate?.(tradeView(gear, best.a, best.q, { tried, refining: best.a.confidence === 'alta' ? undefined : 'buscando mais parecidos…' }));
            }
            if (best.a.confidence === 'alta') break;
          }
        }
        return tradeView(gear, best.a, best.q, { tried });
      }

      // A busca larga não achou nada: relaxa até achar algo (as estritas seriam subconjuntos dela).
      let last: BuiltQuery = first.query;
      for (const lvl of FALLBACK_LEVELS) {
        const r = await attempt(lvl);
        if (r === 'stop') return fail(this.limitNote);
        if (!r) continue;
        last = r.q;
        if (r.a) return tradeView(gear, r.a, r.q, { tried });
      }
      return tradeView(gear, null, last, { tried });
    } catch (err) {
      if (err instanceof TradeRateLimitError) return fail(err.message);
      return fail(`Falha no trade: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private limitNote = '';

  /** Painel interativo (estilo Awakened/Exiled Exchange): a sessão ainda não buscou; chame `search()`. */
  async openPanel(gear: ParsedGear, onState: (s: PanelState) => void, onLog?: (line: string) => void): Promise<PanelSession> {
    const catalog = await this.loadCatalog();
    const conv = await this.ninja.currencyConverter();
    const toDivine = (amount: number, id: string) => {
      const name = TRADE_CURRENCY_NAMES[id];
      return name && conv ? conv.toDivine(amount, name) : undefined;
    };
    const session = new PanelSession({ gear, catalog, trade: this.trade, toDivine, exaltedPerDivine: conv?.exaltedPerDivine, onState, onLog });
    const mods = session.snapshot().mods;
    const ids = new Set(mods.map((m) => m.text));
    this.onDebug?.({
      gear,
      catalogSize: catalog.size,
      used: mods.map((m) => `${m.enabled ? 'ligado' : 'desligado'} · ${m.text} · mín ${m.min ?? '—'} · ${m.id}`),
      skipped: gear.mods.filter((m) => !ids.has(m.text)).map((m) => `${m.section}: ${m.text}`),
    });
    return session;
  }
}
