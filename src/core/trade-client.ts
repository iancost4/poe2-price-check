export interface HttpRequest {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
}
export interface HttpResponse {
  status: number;
  headers: Record<string, string>; // chaves em minúsculas
  json: unknown;
}
export type Http = (req: HttpRequest) => Promise<HttpResponse>;

export class TradeRateLimitError extends Error {
  constructor(public readonly retryAfterSec: number) {
    super(`Limite de requisições do trade atingido. Tente de novo em ${retryAfterSec}s.`);
  }
}

interface Rule { max: number; periodSec: number; penaltySec: number }
interface State { current: number; periodSec: number; restrictedSec: number }

/** "8:10:60,15:60:120" -> regras (max:período:penalidade). */
export function parseRules(h: string | undefined): Rule[] {
  return (h ?? '').split(',').filter(Boolean).map((p) => {
    const [max, periodSec, penaltySec] = p.split(':').map(Number);
    return { max, periodSec, penaltySec };
  });
}
export function parseStates(h: string | undefined): State[] {
  return (h ?? '').split(',').filter(Boolean).map((p) => {
    const [current, periodSec, restrictedSec] = p.split(':').map(Number);
    return { current, periodSec, restrictedSec };
  });
}

/**
 * Limitador sequencial e conservador: nunca mais de uma requisição ao mesmo tempo,
 * intervalo mínimo entre elas e pausa quando os cabeçalhos X-Rate-Limit-* indicam que
 * a janela está quase cheia (sobra sempre 1 requisição de margem).
 */
export class RateLimiter {
  private blockedUntil = 0;
  private lastAt = -Infinity;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly sleep: (ms: number) => Promise<void>,
    private readonly now: () => number = Date.now,
    private readonly minGapMs = 1100,
  ) {}

  /** Executa `fn` respeitando o limite; chamadas são enfileiradas. */
  run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(async () => {
      const wait = Math.max(this.blockedUntil, this.lastAt + this.minGapMs) - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastAt = this.now();
      return fn();
    });
    this.chain = p.catch(() => undefined);
    return p;
  }

  /** Quanto tempo ainda falta (ms) para o bloqueio por limite de requisições acabar. */
  blockedForMs(): number {
    return Math.max(0, this.blockedUntil - this.now());
  }

  /** Atualiza o bloqueio a partir dos cabeçalhos de uma resposta. */
  update(headers: Record<string, string>, status: number): void {
    const t = this.now();
    if (status === 429) {
      const ra = Number(headers['retry-after'] ?? 60);
      this.blockedUntil = Math.max(this.blockedUntil, t + ra * 1000);
    }
    for (const scope of ['ip', 'account']) {
      const rules = parseRules(headers[`x-rate-limit-${scope}`]);
      const states = parseStates(headers[`x-rate-limit-${scope}-state`]);
      states.forEach((s, i) => {
        if (s.restrictedSec > 0) this.blockedUntil = Math.max(this.blockedUntil, t + s.restrictedSec * 1000);
        const rule = rules[i];
        if (rule && s.current >= rule.max - 1) this.blockedUntil = Math.max(this.blockedUntil, t + s.periodSec * 1000);
      });
    }
  }
}

export interface TradeListing {
  price?: { amount: number; currency: string };
  account?: string;
  /** Quando foi anunciado (ISO), do campo listing.indexed do trade. */
  listed?: string;
  /** Linhas de mod do item anunciado (explícitos, fractured, desecrated); undefined se o trade não as enviou. */
  mods?: string[];
}

export interface TradeSearchResult {
  searchId: string;
  total: number;
  listings: TradeListing[];
}

export interface SearchStore {
  load(): Record<string, { at: number; value: TradeSearchResult }>;
  save(entries: Record<string, { at: number; value: TradeSearchResult }>): void;
}

export interface TradeClientOptions {
  http: Http;
  league: string;
  limiter: RateLimiter;
  now?: () => number;
  /** Validade do cache de buscas idênticas (ms). Padrão: 10 min. */
  cacheMs?: number;
  /** Persistência opcional do cache (disco). */
  store?: SearchStore;
}

const MAX_CACHED = 100;

const BASE = 'https://www.pathofexile.com/api/trade2';
const MAX_FETCH = 10;

/** Linhas de mod de um item do fetch do trade (campos *Mods); undefined se nenhum campo veio. */
function modLines(item: any): string[] | undefined {
  if (!item) return undefined;
  const fields = ['explicitMods', 'fracturedMods', 'desecratedMods'];
  if (!fields.some((f) => Array.isArray(item[f]))) return undefined;
  return fields.flatMap((f) => (Array.isArray(item[f]) ? item[f].filter((x: unknown) => typeof x === 'string') : []));
}

export class TradeClient {
  private cache = new Map<string, { at: number; value: TradeSearchResult }>();
  private readonly now: () => number;

  constructor(private readonly o: TradeClientOptions) {
    this.now = o.now ?? Date.now;
    for (const [k, v] of Object.entries(o.store?.load() ?? {})) this.cache.set(k, v);
  }

  private get ttl(): number {
    return this.o.cacheMs ?? 600_000;
  }

  /** Espera (ms) até o limite de requisições do trade liberar; 0 se livre. */
  blockedForMs(): number {
    return this.o.limiter.blockedForMs();
  }

  private remember(key: string, value: TradeSearchResult): void {
    const t = this.now();
    this.cache.set(key, { at: t, value });
    for (const [k, v] of this.cache) if (t - v.at >= this.ttl) this.cache.delete(k);
    while (this.cache.size > MAX_CACHED) this.cache.delete(this.cache.keys().next().value as string);
    this.o.store?.save(Object.fromEntries(this.cache));
  }

  private async call(req: HttpRequest): Promise<unknown> {
    return this.o.limiter.run(async () => {
      const res = await this.o.http(req);
      this.o.limiter.update(res.headers, res.status);
      if (res.status === 429) throw new TradeRateLimitError(Number(res.headers['retry-after'] ?? 60));
      if (res.status < 200 || res.status >= 300) throw new Error(`Trade API respondeu HTTP ${res.status}.`);
      return res.json;
    });
  }

  /** Catálogo de stats (GET /data/stats). */
  stats(): Promise<unknown> {
    return this.call({ method: 'GET', url: `${BASE}/data/stats`, headers: {} });
  }

  /** UMA busca (POST) + UM fetch (GET, até 10 anúncios, os mais baratos). */
  async search(body: unknown, opts: { maxWaitMs?: number } = {}): Promise<TradeSearchResult> {
    /** Em vez de ficar dormindo no limitador (UI parada), falha logo dizendo quanto falta. */
    const guard = () => {
      const wait = this.o.limiter.blockedForMs();
      if (opts.maxWaitMs !== undefined && wait > opts.maxWaitMs) throw new TradeRateLimitError(Math.ceil(wait / 1000));
    };
    const key = JSON.stringify(body);
    const cacheKey = `${this.o.league}|${key}`;
    const hit = this.cache.get(cacheKey);
    if (hit && this.now() - hit.at < this.ttl) return hit.value;

    guard();
    const found = (await this.call({
      method: 'POST',
      url: `${BASE}/search/poe2/${encodeURIComponent(this.o.league)}`,
      headers: { 'Content-Type': 'application/json' },
      body: key,
    })) as { id?: string; result?: string[]; total?: number };

    const ids = (found.result ?? []).slice(0, MAX_FETCH);
    let listings: TradeListing[] = [];
    if (found.id && ids.length) {
      guard();
      const fetched = (await this.call({
        method: 'GET',
        url: `${BASE}/fetch/${ids.join(',')}?query=${encodeURIComponent(found.id)}`,
        headers: {},
      })) as { result?: any[] };
      listings = (fetched.result ?? [])
        .filter((r) => r?.listing?.price)
        .map((r) => ({
          price: { amount: r.listing.price.amount, currency: r.listing.price.currency },
          account: r.listing.account?.name,
          listed: typeof r.listing.indexed === 'string' ? r.listing.indexed : undefined,
          mods: modLines(r.item),
        }));
    }
    const value = { searchId: found.id ?? '', total: found.total ?? listings.length, listings };
    this.remember(cacheKey, value);
    return value;
  }
}
