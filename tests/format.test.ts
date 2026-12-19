import { describe, expect, it } from 'vitest';
import { buildView, fmt } from '../src/core/format';
import type { ParsedItem, PriceQuote } from '../src/core/types';

const item: ParsedItem = { kind: 'currency', name: 'Exalted Orb', itemClass: 'Stackable Currency', rarity: 'Currency', hint: 'currency', stackSize: 10, corrupted: false };
const quote: PriceQuote = { name: 'Exalted Orb', category: 'Currency', divine: 0.00373, exalted: 1, chaos: 0.072, fetchedAt: 0, stale: false };

describe('format', () => {
  it('formata números no padrão pt-BR', () => {
    expect(fmt(1234.5)).toBe((1235).toLocaleString('pt-BR'));
    expect(fmt(12.34)).toBe('12,3');
    expect(fmt(1.234)).toBe('1,23');
  });

  it('mostra total e unitário para pilhas', () => {
    const v = buildView(item, { found: true, quote }, 5 * 60_000);
    expect(v.subtitle).toBe('Pilha de 10');
    expect(v.rows[0]).toMatchObject({ label: 'Exalted (total)', value: '10,0', main: true });
    expect(v.footer).toContain('há 5 min');
  });

  it('avisa quando os dados estão antigos e quando não há preço', () => {
    const stale = buildView(item, { found: true, quote: { ...quote, stale: true } }, 0);
    expect(stale.footer).toContain('dados antigos');
    const none = buildView(item, { found: false, reason: 'not-listed', message: 'nada' });
    expect(none).toMatchObject({ kind: 'error', footer: 'nada' });
  });
});
