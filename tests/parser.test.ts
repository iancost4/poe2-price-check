import { describe, expect, it } from 'vitest';
import { parseItem } from '../src/core/parser';
import * as f from './fixtures/items';

function ok(text: string) {
  const r = parseItem(text);
  if (!r.ok) throw new Error(`esperava sucesso, veio ${r.reason}`);
  return r.item;
}

describe('parseItem', () => {
  it('lê currency com tamanho da pilha', () => {
    const i = ok(f.exaltedOrb);
    expect(i).toMatchObject({ kind: 'currency', name: 'Exalted Orb', stackSize: 5, hint: 'currency' });
  });

  it('lê pilhas com separador de milhar', () => {
    expect(ok(f.divineOrbBig).stackSize).toBe(1234);
  });

  it('aceita quebras de linha CRLF do Windows', () => {
    expect(ok(f.windowsCrlf).name).toBe('Exalted Orb');
  });

  it('classifica runas, soul cores e omens', () => {
    expect(ok(f.ironRune)).toMatchObject({ name: 'Iron Rune', hint: 'rune', stackSize: 1 });
    expect(ok(f.soulCore)).toMatchObject({ name: 'Soul Core of Tacati', hint: 'soul-core', stackSize: 1 });
    expect(ok(f.omen)).toMatchObject({ name: 'Omen of Light', hint: 'omen', stackSize: 2 });
  });

  it('lê único identificado (nome + tipo-base)', () => {
    expect(ok(f.uniqueIdentified)).toMatchObject({
      kind: 'unique',
      name: "Kaoru's Overcoat",
      baseType: 'Sleek Jacket',
      itemLevel: 68,
      corrupted: false,
    });
  });

  it('detecta item corrompido', () => {
    expect(ok(f.corruptedUnique).corrupted).toBe(true);
  });

  it('rejeita único não identificado com mensagem clara', () => {
    const r = parseItem(f.uniqueUnidentified);
    expect(r).toMatchObject({ ok: false, reason: 'unidentified' });
  });

  it('lê gema com nível', () => {
    expect(ok(f.skillGem)).toMatchObject({ kind: 'gem', name: 'Fireball', gemLevel: 14 });
  });

  it('rejeita raros (fora do escopo da v1)', () => {
    expect(parseItem(f.rareItem)).toMatchObject({ ok: false, reason: 'rare' });
  });

  it('rejeita itens mágicos como não suportados', () => {
    expect(parseItem(f.magicItem)).toMatchObject({ ok: false, reason: 'unsupported' });
  });

  it('rejeita clipboard vazio e texto qualquer', () => {
    expect(parseItem('')).toMatchObject({ ok: false, reason: 'empty' });
    expect(parseItem('   \n ')).toMatchObject({ ok: false, reason: 'empty' });
    expect(parseItem('olá mundo')).toMatchObject({ ok: false, reason: 'not-an-item' });
  });
});
