import { Injectable, computed, signal } from '@angular/core';

export interface AppNotification {
  id: number; title: string; detail: string; time: string; read: boolean;
  tone: 'danger' | 'warning' | 'info' | 'success'; route: string[]; query?: Record<string, string>;
}

@Injectable({ providedIn: 'root' })
export class NotificationsService {
  readonly items = signal<AppNotification[]>([
    { id: 1, title: 'Batch job failed', detail: 'Bank statement import ended with an error.', time: '8 min ago', read: false, tone: 'danger', route: ['/m', 'system-administration', 'batch-jobs'], query: { status: 'Error' } },
    { id: 2, title: 'Approval requested', detail: '6 vendor invoices are waiting for your approval.', time: '24 min ago', read: false, tone: 'warning', route: ['/m', 'accounts-payable', 'vendor-invoices'], query: { status: 'Pending approval' } },
    { id: 3, title: 'Credit limit exceeded', detail: 'Summit Construction order placed on credit hold.', time: '1 h ago', read: false, tone: 'warning', route: ['/m', 'credit-and-collections', 'credit-holds'] },
    { id: 4, title: 'Period close reminder', detail: 'September 2026 is on hold. Post remaining journals.', time: '3 h ago', read: true, tone: 'info', route: ['/m', 'general-ledger', 'fiscal-periods'] },
    { id: 5, title: 'Inbound load arrived', detail: 'Northwind Metals load is at Dock 03.', time: 'Yesterday', read: true, tone: 'success', route: ['/m', 'warehouse-management', 'inbound-loads'] },
  ]);
  readonly unread = computed(() => this.items().filter((n) => !n.read).length);

  markRead(id: number) { this.items.update((l) => l.map((n) => (n.id === id ? { ...n, read: true } : n))); }
  markAllRead() { this.items.update((l) => l.map((n) => ({ ...n, read: true }))); }
}
