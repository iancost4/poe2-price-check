import type { ModSection, ParsedMod } from './gear';

/** Entrada do catálogo de stats do trade (GET /api/trade2/data/stats). */
export interface StatEntry {
  id: string; // ex.: "explicit.stat_3299347043"
  text: string; // ex.: "+# to maximum Life"
  type: string; // explicit | implicit | rune | enchant | ...
}

/** Troca números e faixas por "#" para comparar o texto do item com o do trade. */
export function normalizeModText(text: string): string {
  return text
    // "73(60-80)" (valor + faixa, como no Ctrl+Alt+C) e "(60-80)" sozinho viram um único "#"
    .replace(/\d+(?:\.\d+)?\s*\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, '#')
    .replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, '#')
    .replace(/\d+(?:\.\d+)?/g, '#')
    .replace(/[+-]#/g, '#') // o sinal varia com o valor (+5 / -5) mas o stat é o mesmo
    .replace(/\(augmented\)/gi, '')
    .replace(/\[([^\]|]*\|)?([^\]]*)\]/g, '$2') // marcação [Link|texto] do trade
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const FALLBACK_TYPES = ['implicit', 'rune', 'enchant', 'desecrated', 'fractured', 'crafted', 'pseudo'];

const TOKEN = /#|\d+(?:\.\d+)?/g;

/**
 * Valores "variáveis" da linha do item: os números que correspondem a "#" no texto do trade.
 * Ex.: item "25% chance ... fire 2 additional Projectiles" x trade "#% chance ... fire 2 additional ..."
 * -> [25] (o 2 é constante). Se as contagens não baterem, devolve os valores como estão.
 */
export function variableValues(values: number[], statText: string): number[] {
  const tokens = statText.match(TOKEN) ?? [];
  if (tokens.length !== values.length) return values;
  return values.filter((_, i) => tokens[i] === '#');
}

export class StatCatalog {
  private byKey = new Map<string, StatEntry>();

  constructor(entries: StatEntry[]) {
    for (const e of entries) {
      const key = `${e.type}|${normalizeModText(e.text)}`;
      if (!this.byKey.has(key)) this.byKey.set(key, e);
    }
  }

  static fromResponse(raw: any): StatCatalog {
    const entries: StatEntry[] = [];
    for (const group of raw?.result ?? []) {
      for (const e of group?.entries ?? []) {
        if (e?.id && e?.text) entries.push({ id: e.id, text: e.text, type: e.type ?? group.id ?? 'explicit' });
      }
    }
    return new StatCatalog(entries);
  }

  get size(): number {
    return this.byKey.size;
  }

  /** Acha o stat do trade para uma linha de mod; tenta o tipo da seção e depois "explicit". */
  match(mod: ParsedMod): StatEntry | undefined {
    const n = normalizeModText(mod.text);
    // Tipo da seção primeiro, depois "explicit" e os demais tipos (o sufixo do jogo nem sempre
    // coincide com o tipo do trade: desecrated, fractured, crafted...).
    const order = [mod.section, 'explicit', ...FALLBACK_TYPES];
    for (const t of order) {
      const hit = this.byKey.get(`${t}|${n}`);
      if (hit) return hit;
    }
    return undefined;
  }
}
