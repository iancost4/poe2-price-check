/**
 * Envio de UM Ctrl+C ao jogo via user32.keybd_event (Windows).
 * Só simula teclado: não lê memória do jogo, não injeta DLL, não automatiza ações —
 * cada pressão do atalho global resulta em exatamente uma cópia.
 */
const VK_CONTROL = 0x11;
const VK_C = 0x43;
const SC_CTRL = 0x1d;
const SC_C = 0x2e;
const KEYEVENTF_KEYUP = 0x0002;

type KeybdEvent = (vk: number, scan: number, flags: number, extra: number) => void;
let keybd: KeybdEvent | null = null;

function load(): KeybdEvent {
  if (keybd) return keybd;
  if (process.platform !== 'win32') {
    throw new Error('Envio de teclas só é suportado no Windows.');
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  keybd = user32.func('void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)');
  return keybd!;
}

export function sendCtrlC(): void {
  const k = load();
  k(VK_CONTROL, SC_CTRL, 0, 0);
  k(VK_C, SC_C, 0, 0);
  k(VK_C, SC_C, KEYEVENTF_KEYUP, 0);
  k(VK_CONTROL, SC_CTRL, KEYEVENTF_KEYUP, 0);
}
