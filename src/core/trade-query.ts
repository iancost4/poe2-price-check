import { SEARCHABLE_SECTIONS, type ParsedGear } from './gear';
import { variableValues, type StatCatalog } from './trade-stats';

/** Classe de item (texto do jogo) -> categoria do trade. NÃO verificado contra a API real. */
const CATEGORY_BY_CLASS: Record<string, string> = {
  'body armours': 'armour.chest', helmets: 'armour.helmet', gloves: 'armour.gloves', boots: 'armour.boots',
  shields: 'armour.shield', bucklers: 'armour.buckler', foci: 'armour.focus', quivers: 'armour.quiver',
  waystones: 'map.waystone', rings: 'accessory.ring', amulets: 'accessory.amulet', belts: 'accessory.belt',
  bows: 'weapon.bow', crossbows: 'weapon.crossbow', wands: 'weapon.wand', staves: 'weapon.staff',
  quarterstaves: 'weapon.warstaff', sceptres: 'weapon.sceptre', spears: 'weapon.spear',
  'one hand maces': 'weapon.onemace', 'two hand maces': 'weapon.twomace', flails: 'weapon.flail',
};

export const MIN_VALUE_FACTOR = 0.9;

export interface BuiltQuery {
  body: unknown;
  /** Mods que viraram filtros. */
  used: string[];
  /** Mods sem correspondência no catálogo de stats (ficam de fora da busca). */
  skipped: string[];
}

export type BuildResult = { ok: true; query: BuiltQuery } | { ok: false; message: string };

/**
 * Monta a busca "itens parecidos": mesmo tipo-base (ou categoria, para mágicos),
 * pelo menos ~60% dos mods explícitos, cada um com valor mínimo de 90% do rolado.
 */
export function buildTradeQuery(gear: ParsedGear, catalog: StatCatalog): BuildResult {
  const filters: { id: string; value?: { min: number }; disabled: false }[] = [];
  const used: string[] = [];
  const skipped: string[] = [];

  for (const mod of gear.mods.filter((m) => SEARCHABLE_SECTIONS.includes(m.section))) {
    const stat = catalog.match(mod);
    if (!stat) {
      skipped.push(mod.text);
      continue;
    }
    const f: { id: string; value?: { min: number }; disabled: false } = { id: stat.id, disabled: false };
    // Mods com 2+ valores variáveis ("Adds # to #") entram só como presença, sem valor mínimo.
    const vars = variableValues(mod.values, stat.text);
    if (vars.length === 1) {
      const min = vars[0] * MIN_VALUE_FACTOR;
      f.value = { min: Number.isInteger(vars[0]) ? Math.floor(min) : Math.floor(min * 10) / 10 };
    }
    filters.push(f);
    used.push(mod.text);
  }
  const waystone = /^waystones?$/i.test(gear.itemClass);
  // Waystones valem sobretudo pelo tier: a busca por tier funciona mesmo sem mods reconhecidos.
  if (!filters.length && !(waystone && gear.tier)) {
    return { ok: false, message: 'Nenhum mod do item foi reconhecido no trade.' };
  }

  const query: Record<string, any> = {
    status: { option: 'online' },
    stats: filters.length
      ? [{ type: 'count', filters, value: { min: Math.max(1, Math.ceil(filters.length * 0.6)) } }]
      : [],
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
  return { ok: true, query: { body: { query, sort: { price: 'asc' } }, used, skipped } };
}
