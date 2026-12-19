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
    .replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, '#')
    .replace(/\d+(?:\.\d+)?/g, '#')
    .replace(/\[([^\]|]*\|)?([^\]]*)\]/g, '$2') // marcação [Link|texto] do trade
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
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
    const order: ModSection[] = [mod.section, 'explicit'];
    for (const t of order) {
      const hit = this.byKey.get(`${t}|${n}`);
      if (hit) return hit;
    }
    return undefined;
  }
}
