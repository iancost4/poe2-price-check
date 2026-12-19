import { contextBridge, ipcRenderer } from 'electron';
import type { PanelState } from '../core/trade-panel';

contextBridge.exposeInMainWorld('panel', {
  onState: (cb: (s: PanelState) => void) => {
    ipcRenderer.on('panel:state', (_e, s: PanelState) => cb(s));
  },
  ready: (): Promise<PanelState | null> => ipcRenderer.invoke('panel:ready'),
  action: (a: unknown) => ipcRenderer.send('panel:action', a),
});
