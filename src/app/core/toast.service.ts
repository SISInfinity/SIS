import { Injectable, signal } from '@angular/core';

export interface Toast { id: number; text: string; tone: 'success' | 'danger' | 'info'; action?: { label: string; run: () => void }; }

@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts = signal<Toast[]>([]);
  private seq = 0;

  show(text: string, tone: Toast['tone'] = 'success', action?: Toast['action']) {
    const t: Toast = { id: ++this.seq, text, tone, action };
    this.toasts.update((l) => [...l.slice(-2), t]);
    setTimeout(() => this.dismiss(t.id), action ? 6500 : 3800);
  }

  dismiss(id: number) { this.toasts.update((l) => l.filter((t) => t.id !== id)); }
}
