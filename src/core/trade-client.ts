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
}

export interface TradeSearchResult {
  searchId: string;
  total: number;
  listings: TradeListing[];
}

export interface TradeClientOptions {
  http: Http;
  league: string;
  limiter: RateLimiter;
  now?: () => number;
  /** Cache de buscas idênticas (ms). */
  cacheMs?: number;
}

const BASE = 'https://www.pathofexile.com/api/trade2';
const MAX_FETCH = 10;

export class TradeClient {
  private cache = new Map<string, { at: number; value: TradeSearchResult }>();
  private readonly now: () => number;

  constructor(private readonly o: TradeClientOptions) {
    this.now = o.now ?? Date.now;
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
  async search(body: unknown): Promise<TradeSearchResult> {
    const key = JSON.stringify(body);
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < (this.o.cacheMs ?? 300_000)) return hit.value;

    const found = (await this.call({
      method: 'POST',
      url: `${BASE}/search/poe2/${encodeURIComponent(this.o.league)}`,
      headers: { 'Content-Type': 'application/json' },
      body: key,
    })) as { id?: string; result?: string[]; total?: number };

    const ids = (found.result ?? []).slice(0, MAX_FETCH);
    let listings: TradeListing[] = [];
    if (found.id && ids.length) {
      const fetched = (await this.call({
        method: 'GET',
        url: `${BASE}/fetch/${ids.join(',')}?query=${encodeURIComponent(found.id)}`,
        headers: {},
      })) as { result?: any[] };
      listings = (fetched.result ?? [])
        .filter((r) => r?.listing?.price)
        .map((r) => ({ price: { amount: r.listing.price.amount, currency: r.listing.price.currency }, account: r.listing.account?.name }));
    }
    const value = { searchId: found.id ?? '', total: found.total ?? listings.length, listings };
    this.cache.set(key, { at: this.now(), value });
    return value;
  }
}
