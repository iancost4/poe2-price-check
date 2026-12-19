import type { ParsedGear } from './gear';
import { TradeRateLimitError, type TradeClient } from './trade-client';
import {
  applyMode, buildManualQuery, initialFilters, listingRows, reliability,
  type ListingRow, type ModFilter, type SearchMode,
} from './trade-manual';
import { summarize } from './trade-price';
import type { StatCatalog } from './trade-stats';

/** Estado do painel interativo de raros/mágicos, enviado inteiro ao renderer a cada mudança. */
export interface PanelState {
  title: string;
  subtitle: string;
  mode: SearchMode;
  instantBuyout: boolean;
  mods: ModFilter[];
  status: 'searching' | 'done' | 'error';
  message?: string;
  /** Total de anúncios que o trade encontrou (os mostrados são só os primeiros). */
  total: number;
  listings: ListingRow[];
  estimate?: { median: string; min: string; max: string; reliability: 'baixa' | 'média' | 'alta' };
}

export interface PanelDeps {
  gear: ParsedGear;
  catalog: StatCatalog;
  trade: TradeClient;
  toDivine: (amount: number, currency: string) => number | undefined;
  exaltedPerDivine?: number;
  onState: (s: PanelState) => void;
  now?: () => number;
}

const fmtNum = (n: number) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)).replace(/\.?0+$/, '');

/**
 * Painel de preço no estilo Awakened PoE Trade / Exiled Exchange 2: UMA busca com os mods que o jogador
 * deixou ligados (mínimos editáveis), lista de anúncios reais, sem relaxar nada sozinho. Cada mudança
 * do jogador refaz a busca (uma por vez; se mudar de novo no meio, só a última vale).
 */
export class PanelSession {
  private state: PanelState;
  private seq = 0;
  private readonly now: () => number;

  constructor(private readonly d: PanelDeps) {
    this.now = d.now ?? Date.now;
    const g = d.gear;
    this.state = {
      title: g.name,
      subtitle: `${g.rarity === 'Rare' ? 'Raro' : g.rarity === 'Magic' ? 'Mágico' : 'Normal'} · ${g.tier ? `Tier ${g.tier}` : g.baseType ?? g.itemClass}`,
      mode: 'broad',
      instantBuyout: true,
      mods: initialFilters(g, d.catalog, 'broad'),
      status: 'searching',
      total: 0,
      listings: [],
    };
  }

  snapshot(): PanelState {
    return this.state;
  }

  private emit(patch: Partial<PanelState>): void {
    this.state = { ...this.state, ...patch };
    this.d.onState(this.state);
  }

  setMode(mode: SearchMode): Promise<void> {
    this.state = { ...this.state, mode, mods: applyMode(this.state.mods, mode) };
    return this.search();
  }

  setInstant(on: boolean): Promise<void> {
    this.state = { ...this.state, instantBuyout: on };
    return this.search();
  }

  setMod(index: number, patch: { enabled?: boolean; min?: number | null }): Promise<void> {
    const mods = this.state.mods.map((m, i) => {
      if (i !== index) return m;
      const next = { ...m };
      if (patch.enabled !== undefined) next.enabled = patch.enabled;
      if (patch.min !== undefined) next.min = patch.min === null || !Number.isFinite(patch.min) ? undefined : patch.min;
      return next;
    });
    this.state = { ...this.state, mods };
    return this.search();
  }

  /** Faz a busca com o estado atual e publica o resultado; respostas de buscas antigas são descartadas. */
  async search(): Promise<void> {
    const id = ++this.seq;
    const q = buildManualQuery(this.d.gear, this.state.mods, { instantBuyout: this.state.instantBuyout });
    if (!q.ok) return this.emit({ status: 'error', message: q.message, listings: [], estimate: undefined, total: 0 });
    this.emit({ status: 'searching', message: undefined });
    try {
      const res = await this.d.trade.search(q.body);
      if (id !== this.seq) return;
      const sum = summarize(res.listings, res.total, this.d.toDivine, this.d.exaltedPerDivine);
      const both = (div: number) => (this.d.exaltedPerDivine && div < 1 ? `${fmtNum(div * this.d.exaltedPerDivine)} ex` : `${fmtNum(div)} div`);
      this.emit({
        status: 'done',
        total: res.total,
        listings: listingRows(res.listings, this.now()),
        message: res.listings.length ? undefined : 'Nenhum anúncio com esses filtros. Desligue um mod ou use a busca ampla.',
        estimate: sum
          ? { median: both(sum.medianDivine), min: both(sum.minDivine), max: both(sum.maxDivine), reliability: reliability(sum.count) }
          : undefined,
      });
    } catch (err) {
      if (id !== this.seq) return;
      this.emit({
        status: 'error',
        message: err instanceof TradeRateLimitError ? err.message : `Falha no trade: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }
}

