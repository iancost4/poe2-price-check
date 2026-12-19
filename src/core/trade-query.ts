import { SEARCHABLE_SECTIONS, type ParsedGear } from './gear';
import { variableValues, type StatCatalog } from './trade-stats';
import { byImportance, modWeight } from './trade-weights';

/** Classe de item (texto do jogo) -> categoria do trade. NÃO verificado contra a API real. */
const CATEGORY_BY_CLASS: Record<string, string> = {
  'body armours': 'armour.chest', helmets: 'armour.helmet', gloves: 'armour.gloves', boots: 'armour.boots',
  shields: 'armour.shield', bucklers: 'armour.buckler', foci: 'armour.focus', quivers: 'armour.quiver',
  waystones: 'map.waystone', rings: 'accessory.ring', amulets: 'accessory.amulet', belts: 'accessory.belt',
  bows: 'weapon.bow', crossbows: 'weapon.crossbow', wands: 'weapon.wand', staves: 'weapon.staff',
  quarterstaves: 'weapon.warstaff', sceptres: 'weapon.sceptre', spears: 'weapon.spear',
  'one hand maces': 'weapon.onemace', 'two hand maces': 'weapon.twomace', flails: 'weapon.flail',
};

/**
 * Níveis de relaxamento da busca de itens parecidos, do mais exato ao mais amplo. A busca
 * percorre os níveis em sequência (GearPricer) até achar anúncios.
 */
export interface RelaxLevel {
  name: string;
  /** Valor mínimo = fator * valor do item. */
  minFactor: number;
  /** Fração dos mods que precisam estar presentes (grupo count). */
  countFraction: number;
  /** Quais mods entram: todos exceto fracos, só os principais, ou os N melhores. */
  pool: 'all' | 'strong' | 'top' | 'none';
  /** Limite de mods no nível "top". */
  top?: number;
  /** Confiança do preço encontrado neste nível. */
  confidence: Confidence;
  /** Observação mostrada junto da confiança (ex.: "estimativa"). */
  note?: string;
}

export type Confidence = 'alta' | 'média' | 'baixa';

export const LEVELS: RelaxLevel[] = [
  { name: 'Parecido', minFactor: 0.85, countFraction: 0.6, pool: 'all', confidence: 'alta' },
  { name: 'Amplo', minFactor: 0.75, countFraction: 0.5, pool: 'all', confidence: 'média' },
  { name: 'Só mods principais', minFactor: 0.7, countFraction: 0.5, pool: 'strong', confidence: 'média' },
  { name: 'Base + 3 melhores mods', minFactor: 0.6, countFraction: 0.66, pool: 'top', top: 3, confidence: 'baixa' },
  { name: 'Estimativa: base + 1 mod principal', minFactor: 0.5, countFraction: 1, pool: 'top', top: 1, confidence: 'baixa', note: 'estimativa' },
  { name: 'Piso: só o tipo-base', minFactor: 0, countFraction: 0, pool: 'none', confidence: 'baixa', note: 'só o piso da base, ignora os mods' },
];

/**
 * Busca larga e única que abre a cascata: base/categoria + mods principais com mínimos folgados.
 * Dá um preço rápido; a semelhança real é medida localmente nos anúncios (trade-similarity).
 */
export const WIDE_LEVEL: RelaxLevel = { name: 'Busca larga', minFactor: 0.6, countFraction: 0.5, pool: 'strong', confidence: 'média' };

/** Confiança final: a do nível, rebaixada um passo se houver menos de 3 anúncios (amostra pequena). */
export function confidenceFor(level: number, listings: number): Confidence {
  const base = LEVELS[Math.min(Math.max(level, 0), LEVELS.length - 1)].confidence;
  if (listings >= 3) return base;
  return base === 'alta' ? 'média' : 'baixa';
}

export interface BuiltQuery {
  body: unknown;
  /** Mods que viraram filtros. */
  used: string[];
  /** Mods sem correspondência no catálogo de stats ou fora do nível (ficam de fora da busca). */
  skipped: string[];
  level: number;
  levelName: string;
  /** Texto curto do nível para o overlay ("nível 2/6 · Amplo" ou "busca larga"). */
  label: string;
  confidence: Confidence;
  note?: string;
  /** Explicação curta do que o nível exige, para o overlay. */
  levelDetail: string;
}

export type BuildResult = { ok: true; query: BuiltQuery } | { ok: false; message: string };

/** Parte fixa da busca: tipo-base (ou categoria; Waystone: categoria + tier) e filtro de corrompido. */
export function baseSearch(gear: ParsedGear): { ok: true; query: Record<string, any>; waystone: boolean } | { ok: false; message: string } {
  const waystone = /^waystones?$/i.test(gear.itemClass);
  const query: Record<string, any> = {
    filters: { misc_filters: { filters: { corrupted: { option: String(gear.corrupted) } } } },
  };
  if (waystone) {
    // O tipo-base de Waystone inclui o tier ("Waystone (Tier 15)"), então busca por categoria + tier.
    query.filters.type_filters = { filters: { category: { option: 'map.waystone' } } };
    if (gear.tier) query.filters.map_filters = { filters: { map_tier: { min: gear.tier, max: gear.tier } } };
  } else if (gear.baseType) {
    query.type = gear.baseType;
  } else {
    const category = CATEGORY_BY_CLASS[gear.itemClass.toLowerCase()];
    if (!category) return { ok: false, message: `Classe "${gear.itemClass}" ainda não é suportada.` };
    query.filters.type_filters = { filters: { category: { option: category } } };
  }
  return { ok: true, query, waystone };
}

/** Escolhe quais mods entram no nível, do mais importante ao menos. */
function pick<T extends { text: string; tier?: number }>(mods: T[], lvl: RelaxLevel): T[] {
  const ranked = byImportance(mods).filter((m) => modWeight(m) > 0); // fracos nunca entram
  if (lvl.pool === 'all') return ranked;
  const strong = ranked.filter((m) => modWeight(m) === 3);
  if (lvl.pool === 'strong') return strong.length >= 2 ? strong : ranked.slice(0, Math.max(2, strong.length));
  return ranked.slice(0, lvl.top ?? 3);
}

/**
 * Monta a busca "itens parecidos" no nível de relaxamento dado: mesmo tipo-base (ou categoria),
 * mods ponderados por importância, valores mínimos folgados e grupo count com fração dos mods.
 */
export function buildTradeQuery(gear: ParsedGear, catalog: StatCatalog, level: number | RelaxLevel = 0): BuildResult {
  const lvl = typeof level === 'object' ? level : LEVELS[Math.min(Math.max(level, 0), LEVELS.length - 1)];
  const lvlIdx = LEVELS.indexOf(lvl); // -1 para a busca larga
  const filters: { id: string; value?: { min: number }; disabled: false }[] = [];
  const used: string[] = [];
  const skipped: string[] = [];

  const searchable = gear.mods.filter((m) => SEARCHABLE_SECTIONS.includes(m.section));
  const ranked = lvl.pool === 'none' ? [] : pick(searchable, lvl); // já em ordem de importância
  const chosen = new Set(ranked);
  for (const mod of searchable) if (!chosen.has(mod)) skipped.push(mod.text);
  for (const mod of ranked) {
    const stat = catalog.match(mod);
    if (!stat) {
      skipped.push(mod.text);
      continue;
    }
    const f: { id: string; value?: { min: number }; disabled: false } = { id: stat.id, disabled: false };
    // Mods com 2+ valores variáveis ("Adds # to #") entram só como presença, sem valor mínimo.
    const vars = variableValues(mod.values, stat.text);
    if (vars.length === 1) {
      const min = vars[0] * lvl.minFactor;
      f.value = { min: Number.isInteger(vars[0]) ? Math.floor(min) : Math.floor(min * 10) / 10 };
    }
    filters.push(f);
    used.push(mod.text);
  }

  const base = baseSearch(gear);
  if (!base.ok) return base;
  const waystone = base.waystone;
  // Waystones valem sobretudo pelo tier: a busca por tier funciona mesmo sem mods reconhecidos.
  if (!filters.length && lvl.pool !== 'none' && !(waystone && gear.tier)) {
    return { ok: false, message: 'Nenhum mod do item foi reconhecido no trade.' };
  }

  const countMin = Math.max(1, Math.ceil(filters.length * lvl.countFraction));
  const query: Record<string, any> = {
    status: { option: 'online' },
    stats: filters.length ? [{ type: 'count', filters, value: { min: countMin } }] : [],
    ...base.query,
  };
  return {
    ok: true,
    query: {
      body: { query, sort: { price: 'asc' } },
      used,
      skipped,
      level: lvlIdx,
      levelName: lvl.name,
      label: lvlIdx >= 0 ? `nível ${lvlIdx + 1}/${LEVELS.length} · ${lvl.name}` : lvl.name.toLowerCase(),
      confidence: lvl.confidence,
      levelDetail: filters.length
        ? `≥${countMin} de ${filters.length} mods, mín. ${Math.round(lvl.minFactor * 100)}%`
        : 'sem filtro de mods',
      note: lvl.note,
    },
  };
}
