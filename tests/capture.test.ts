import { describe, expect, it, vi } from 'vitest';
import { captureItemText } from '../src/core/capture';

function fakeClipboard(initial: string) {
  let text = initial;
  return {
    readText: () => text,
    writeText: (t: string) => {
      text = t;
    },
  };
}

describe('captureItemText', () => {
  it('envia exatamente um Ctrl+C, devolve o texto e restaura o clipboard', async () => {
    const clipboard = fakeClipboard('meu texto original');
    const sendCopy = vi.fn(() => {
      clipboard.writeText('Item Class: Stackable Currency\nRarity: Currency\nExalted Orb');
    });
    const text = await captureItemText({ clipboard, sendCopy, sleep: async () => {} });
    expect(sendCopy).toHaveBeenCalledTimes(1);
    expect(text).toContain('Exalted Orb');
    expect(clipboard.readText()).toBe('meu texto original');
  });

  it('devolve null (sem reenviar Ctrl+C) quando o jogo não copia nada', async () => {
    const clipboard = fakeClipboard('antes');
    const sendCopy = vi.fn();
    const text = await captureItemText({ clipboard, sendCopy, sleep: async () => {}, timeoutMs: 100, pollMs: 25 });
    expect(text).toBeNull();
    expect(sendCopy).toHaveBeenCalledTimes(1);
    expect(clipboard.readText()).toBe('antes');
  });
});
