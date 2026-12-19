import { extractNumbers, SEARCHABLE_SECTIONS, type ParsedGear } from './gear';
import type { TradeListing } from './trade-client';
import type { PriceSummary } from './trade-price';
import type { Confidence } from './trade-query';
import { normalizeModText, type StatCatalog } from './trade-stats';
import { modWeight } from './trade-weights';

/** Mod do nosso item usado para pontuar a semelhança dos anúncios. */
export interface ScoringMod {
  key: string; // texto normalizado (com #)
  value?: number; // valor do item, quando o mod tem um só número
  weight: number;
}

/** Só mods que o trade reconhece entram: os outros nunca poderiam aparecer nos anúncios. */
export function scoringMods(gear: ParsedGear, catalog: StatCatalog): ScoringMod[] {
  return gear.mods
    .filter((m) => SEARCHABLE_SECTIONS.includes(m.section) && modWeight(m) > 0 && catalog.match(m))
    .map((m) => ({ key: normalizeModText(m.text), value: m.values.length === 1 ? m.values[0] : undefined, weight: modWeight(m) }));
}

/** Crédito de um mod: 1 se o anúncio tem o mod com valor igual/maior (≥90%), parcial se mais baixo, 0 se ausente. */
function credit(ours: ScoringMod, listingMods: string[]): number {
  const line = listingMods.find((l) => normalizeModText(l) === ours.key);
  if (line === undefined) return 0;
  const nums = extractNumbers(line);
  if (ours.value === undefined || nums.length !== 1) return 1; // só presença
  const ratio = nums[0] / ours.value;
  return ratio >= 0.9 ? 1 : ratio >= 0.75 ? 0.7 : ratio >= 0.6 ? 0.4 : 0.2;
}

/** 0–1: quanto do que importa no NOSSO item o anúncio tem (peso dos mods principais = 3). */
export function scoreListing(ours: ScoringMod[], listingMods: string[]): number {
  const total = ours.reduce((a, m) => a + m.weight, 0);
  if (!total) return 0;
  return ours.reduce((a, m) => a + m.weight * credit(m, listingMods), 0) / total;
}

export interface Assessment {
  summary: PriceSummary;
  confidence: Confidence;
  /** Anúncios com semelhança ≥ 0,75 (só quando os anúncios trazem os mods). */
  similar: number;
  /** Anúncios considerados na busca. */
  count: number;
  /** true se a confiança veio da pontuação local dos anúncios; false se só do nível da busca. */
  scored: boolean;
}

const RANK: Record<Confidence, number> = { baixa: 0, média: 1, alta: 2 };

/** O resultado `a` é melhor que `b`? (confiança maior; empate: mais anúncios parecidos). */
export function isBetter(a: Assessment, b: Assessment): boolean {
  return RANK[a.confidence] > RANK[b.confidence] || (a.confidence === b.confidence && a.similar > b.similar);
}

/**
 * Pontua localmente os anúncios por semelhança com o item e calcula preço + confiança:
 * alta = ≥3 anúncios muito parecidos; média = 1+ muito parecido ou 3+ razoáveis; baixa = o resto.
 * Se os anúncios não trazem os mods, a confiança vem só do nível da busca (rebaixada com < 3 anúncios).
 */
export function assess(
  listings: TradeListing[],
  ours: ScoringMod[],
  levelConfidence: Confidence,
  summarize: (ls: TradeListing[]) => PriceSummary | null,
): Assessment | null {
  const scored = listings.length > 0 && listings.every((l) => l.mods !== undefined) && ours.length > 0;
  if (!scored) {
    const summary = summarize(listings);
    if (!summary) return null;
    const confidence: Confidence = summary.count >= 3 ? levelConfidence : levelConfidence === 'alta' ? 'média' : 'baixa';
    return { summary, confidence, similar: 0, count: summary.count, scored: false };
  }
  const withScore = listings.map((l) => ({ l, s: scoreListing(ours, l.mods ?? []) }));
  const similar = withScore.filter((x) => x.s >= 0.75);
  const decent = withScore.filter((x) => x.s >= 0.5);
  let confidence: Confidence;
  let pool: TradeListing[];
  if (similar.length >= 3) {
    confidence = 'alta';
    pool = similar.map((x) => x.l);
  } else if (similar.length >= 1 || decent.length >= 3) {
    confidence = 'média';
    pool = decent.map((x) => x.l);
  } else {
    confidence = 'baixa';
    pool = listings;
  }
  const summary = summarize(pool);
  if (!summary) return null;
  return { summary, confidence, similar: similar.length, count: listings.length, scored: true };
}
