import { contextBridge, ipcRenderer } from 'electron';
import type { OverlayView } from '../core/types';

contextBridge.exposeInMainWorld('overlay', {
  onView: (cb: (view: OverlayView | null) => void) => {
    ipcRenderer.on('overlay:view', (_e, view: OverlayView | null) => cb(view));
  },
});
