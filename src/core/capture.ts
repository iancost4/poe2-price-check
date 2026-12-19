export interface ClipboardLike {
  readText(): string | Promise<string>;
  writeText(text: string): void | Promise<void>;
}

export interface CaptureDeps {
  clipboard: ClipboardLike;
  /** Envia UM Ctrl+C para a janela em foco (o jogo). */
  sendCopy(): void | Promise<void>;
  sleep(ms: number): Promise<void>;
  timeoutMs?: number;
  pollMs?: number;
}

const SENTINEL_PREFIX = '__poe2-price-check-sentinel__';

/**
 * Pede ao jogo para copiar o item sob o cursor e devolve o texto.
 * Fluxo: salva clipboard -> escreve sentinela -> envia Ctrl+C (uma vez) ->
 * espera o clipboard mudar -> restaura o clipboard original.
 * Devolve null se o jogo não colocou nada novo no clipboard (ex.: cursor sem item).
 */
export async function captureItemText(deps: CaptureDeps): Promise<string | null> {
  const { clipboard, sendCopy, sleep } = deps;
  const timeout = deps.timeoutMs ?? 700;
  const poll = deps.pollMs ?? 25;

  const previous = await clipboard.readText();
  const sentinel = `${SENTINEL_PREFIX}${Date.now()}`;
  await clipboard.writeText(sentinel);
  try {
    await sendCopy();
    let waited = 0;
    while (waited < timeout) {
      await sleep(poll);
      waited += poll;
      const current = await clipboard.readText();
      if (current !== sentinel) return current;
    }
    return null;
  } finally {
    await clipboard.writeText(previous);
  }
}
