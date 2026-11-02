import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { ApiService } from '../core/api.service';
import { InsightAnswer, InsightLink, InsightsService } from '../core/insights.service';
import { MODULE_MAP } from '../core/registry';
import { UiStateService } from '../core/ui-state.service';
import { IconComponent } from '../shared/icon';

interface Msg { id: number; role: 'user' | 'ai'; text: string; answer?: InsightAnswer; pending?: boolean; failed?: boolean; }

@Component({
  selector: 'inf-ai-panel',
  imports: [IconComponent],
  template: `
    @if (ui.aiOpen()) {
      <aside class="ai-panel" role="dialog" aria-label="Infinity AI" (keydown.escape)="ui.aiOpen.set(false)">
        <div class="ai-glow" aria-hidden="true"></div>
        <header class="ai-head">
          <span class="ai-mark"><inf-icon name="sparkle" [size]="18" /></span>
          <div class="ai-title"><strong>Infinity AI</strong><span>Answers are computed from records in SIS Gulf Trading.</span></div>
          <button type="button" class="icon-btn" (click)="ui.aiOpen.set(false)" aria-label="Close Infinity AI"><inf-icon name="x" [size]="16" /></button>
        </header>

        <div class="ai-thread" #thread aria-live="polite">
          @if (!messages().length) {
            <div class="ai-intro">
              <p>Ask about anything that lives in your records. I'll show the figures and link you to the rows behind them.</p>
              @if (moduleName()) { <p class="muted">You're in {{ moduleName() }}. Suggestions below are tuned to it.</p> }
            </div>
          }
          @for (m of messages(); track m.id) {
            @if (m.role === 'user') {
              <div class="msg msg-user">{{ m.text }}</div>
            } @else if (m.pending) {
              <div class="msg msg-ai ai-thinking" role="status"><span class="ai-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>Looking at your data…</span></div>
            } @else {
              <div class="msg msg-ai" [class.ai-failed]="m.failed">
                <p>{{ m.answer!.text }}</p>
                @if (m.answer!.metrics?.length) {
                  <div class="ai-metrics">
                    @for (k of m.answer!.metrics; track k.label) { <div><span>{{ k.label }}</span><strong>{{ k.value }}</strong></div> }
                  </div>
                }
                @if (m.answer!.bullets?.length) {
                  <ul class="ai-bullets">@for (b of m.answer!.bullets; track b) { <li>{{ b }}</li> }</ul>
                }
                @if (m.answer!.links?.length) {
                  <div class="ai-links">
                    @for (l of m.answer!.links; track l.label) {
                      <button type="button" class="btn btn-ai btn-sm" (click)="follow(l)">{{ l.label }}<inf-icon name="arrow-right" [size]="13" /></button>
                    }
                  </div>
                }
              </div>
            }
          }
        </div>

        <div class="ai-suggest">
          @for (s of suggestions(); track s) { <button type="button" class="chip" (click)="ask(s)">{{ s }}</button> }
        </div>
        <form class="ai-input" (submit)="$event.preventDefault(); ask(draft())">
          <input #box type="text" [value]="draft()" (input)="draft.set($any($event.target).value)" placeholder="Ask about receivables, stock, cash…" aria-label="Ask Infinity AI" />
          <button type="submit" class="icon-btn ai-send" [disabled]="!draft().trim() || busy()" aria-label="Send"><inf-icon name="send" [size]="16" /></button>
        </form>
      </aside>
    }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiPanelComponent {
  protected ui = inject(UiStateService);
  private insights = inject(InsightsService);
  private api = inject(ApiService);
  protected busy = signal(false);
  private router = inject(Router);
  private thread = viewChild<ElementRef<HTMLElement>>('thread');
  private box = viewChild<ElementRef<HTMLInputElement>>('box');

  protected messages = signal<Msg[]>([]);
  protected draft = signal('');
  private seq = 0;
  private url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  private moduleId = computed(() => this.url().split('?')[0].split('/')[2]);
  protected moduleName = computed(() => MODULE_MAP.get(this.moduleId() ?? '')?.name);
  protected suggestions = computed(() => this.insights.suggestions(this.moduleId()));

  constructor() {
    effect(() => { if (this.ui.aiOpen()) setTimeout(() => this.box()?.nativeElement.focus()); });
  }

  ask(q: string) {
    const text = q.trim();
    if (!text || this.busy()) return;
    this.draft.set('');
    if (!this.api.enabled) {
      // Demo mode: answers are computed in the browser.
      const answer = this.insights.ask(text, this.moduleId());
      this.messages.update((l) => [...l, { id: ++this.seq, role: 'user', text }, { id: ++this.seq, role: 'ai', text: answer.text, answer }]);
      this.scroll();
      return;
    }
    // Connected: the server answers from the database through OpenAI.
    const history = this.messages().filter((m) => !m.pending && !m.failed).slice(-6)
      .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.role === 'user' ? m.text : m.answer?.text ?? m.text }));
    const pendingId = ++this.seq + 1;
    this.messages.update((l) => [...l, { id: this.seq, role: 'user', text }, { id: ++this.seq, role: 'ai', text: '', pending: true }]);
    this.busy.set(true);
    this.scroll();
    this.api.post<InsightAnswer>('/ai/ask', { question: text, moduleId: this.moduleId(), history })
      .then((answer) => this.replace(pendingId, { text: answer.text, answer }))
      .catch((e: Error) => this.replace(pendingId, { text: e.message, answer: { text: e.message }, failed: true }))
      .finally(() => { this.busy.set(false); this.scroll(); });
  }

  private replace(id: number, m: Partial<Msg>) {
    this.messages.update((l) => l.map((x) => (x.id === id ? { ...x, ...m, pending: false } : x)));
  }

  private scroll() { setTimeout(() => { const el = this.thread()?.nativeElement; if (el) el.scrollTop = el.scrollHeight; }); }

  follow(l: InsightLink) {
    this.router.navigate(l.route, { queryParams: l.query });
    if (this.ui.width() < 1100) this.ui.aiOpen.set(false);
  }
}
