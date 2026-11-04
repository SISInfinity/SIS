import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { UiStateService } from '../core/ui-state.service';
import { WorkbenchService } from '../core/workbench.service';
import { IconComponent } from '../shared/icon';

type Section = 'favorites' | 'recent' | 'workspaces';

@Component({
  selector: 'inf-workbench',
  imports: [IconComponent, RouterLink],
  template: `
    <div class="wb-head">
      <h2>Personal workbench</h2>
      <button type="button" class="icon-btn" (click)="ui.workbenchOpen.set(false)" aria-label="Close personal workbench"><inf-icon name="x" [size]="16" /></button>
    </div>
    <div class="wb-scroll">
      <!-- Favorites -->
      <section class="wb-section">
        <button type="button" class="wb-section-head" (click)="toggle('favorites')" [attr.aria-expanded]="open().has('favorites')">
          <inf-icon name="star" [size]="15" /><span>Favorites</span><span class="wb-count">{{ wb.favorites().length }}</span>
          <inf-icon class="wb-chev" [name]="open().has('favorites') ? 'chevron-up' : 'chevron-down'" [size]="14" />
        </button>
        @if (open().has('favorites')) {
          <ul class="wb-list">
            @for (f of top('favorites', wb.favorites()); track f.key) {
              <li>
                <a class="wb-item" [routerLink]="f.route" (click)="closeIfOverlay()">
                  <span class="wb-icon"><inf-icon [name]="f.icon" [size]="15" /></span>
                  <span class="wb-text"><span class="wb-label">{{ f.label }}</span><span class="wb-ctx">{{ f.context }}</span></span>
                </a>
                <button type="button" class="wb-remove" (click)="wb.removeFavorite(f.key)" [attr.aria-label]="'Remove ' + f.label + ' from favorites'"><inf-icon name="x" [size]="13" /></button>
              </li>
            } @empty {
              <li class="wb-empty">Star any page or record to keep it here.</li>
            }
          </ul>
          @if (wb.favorites().length > TOP) { <button type="button" class="btn btn-ghost btn-sm wb-clear" (click)="more('favorites')">{{ all().has('favorites') ? 'Show top ' + TOP : 'Show all ' + wb.favorites().length }}</button> }
        }
      </section>

      <!-- Selected workspaces -->
      <section class="wb-section">
        <button type="button" class="wb-section-head" (click)="toggle('workspaces')" [attr.aria-expanded]="open().has('workspaces')">
          <inf-icon name="layers" [size]="15" /><span>Selected workspaces</span><span class="wb-count">{{ wb.workspaces().length }}</span>
          <inf-icon class="wb-chev" [name]="open().has('workspaces') ? 'chevron-up' : 'chevron-down'" [size]="14" />
        </button>
        @if (open().has('workspaces')) {
          <ul class="wb-list">
            @for (w of top('workspaces', wb.workspaces()); track w.key) {
              <li>
                <a class="wb-item" [routerLink]="w.route" (click)="closeIfOverlay()">
                  <span class="wb-icon ws"><inf-icon [name]="w.icon" [size]="15" /></span>
                  <span class="wb-text"><span class="wb-label">{{ w.label }}</span><span class="wb-ctx">{{ w.context }}</span></span>
                </a>
                <button type="button" class="wb-remove" (click)="wb.togglePin(w.route[1])" [attr.aria-label]="'Remove ' + w.label + ' from selected workspaces'"><inf-icon name="x" [size]="13" /></button>
              </li>
            } @empty {
              <li class="wb-empty">Select a workspace below to keep it here.</li>
            }
          </ul>
          @if (wb.workspaces().length > TOP) { <button type="button" class="btn btn-ghost btn-sm wb-clear" (click)="more('workspaces')">{{ all().has('workspaces') ? 'Show top ' + TOP : 'Show all ' + wb.workspaces().length }}</button> }
          @if (wb.availableWorkspaces().length) {
            <label class="wb-add">
              <inf-icon name="plus" [size]="14" />
              <select (change)="pin($any($event.target))" aria-label="Add a workspace">
                <option value="">Add a workspace…</option>
                @for (m of wb.availableWorkspaces(); track m.id) { <option [value]="m.id">{{ m.workspace!.name }} ({{ m.name }})</option> }
              </select>
            </label>
          }
        }
      </section>
      <!-- Recent -->
      <section class="wb-section">
        <button type="button" class="wb-section-head" (click)="toggle('recent')" [attr.aria-expanded]="open().has('recent')">
          <inf-icon name="clock" [size]="15" /><span>Recent</span><span class="wb-count">{{ wb.recent().length }}</span>
          <inf-icon class="wb-chev" [name]="open().has('recent') ? 'chevron-up' : 'chevron-down'" [size]="14" />
        </button>
        @if (open().has('recent')) {
          <ul class="wb-list">
            @for (r of wb.recent(); track r.key) {
              <li>
                <a class="wb-item" [routerLink]="r.route" (click)="closeIfOverlay()">
                  <span class="wb-icon"><inf-icon [name]="r.icon" [size]="15" /></span>
                  <span class="wb-text"><span class="wb-label">{{ r.label }}</span><span class="wb-ctx">{{ r.context }}</span></span>
                </a>
              </li>
            } @empty {
              <li class="wb-empty">Pages and records you open will appear here.</li>
            }
          </ul>
          @if (wb.recent().length) { <button type="button" class="btn btn-ghost btn-sm wb-clear" (click)="wb.clearRecent()">Clear history</button> }
        }
      </section>

    </div>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'wb glass-panel', role: 'complementary', 'aria-label': 'Personal workbench',
    '[class.open]': 'ui.workbenchOpen()', '[class.overlay]': 'ui.workbenchOverlay()',
  },
})
export class WorkbenchComponent {
  protected ui = inject(UiStateService);
  protected wb = inject(WorkbenchService);
  protected open = signal<Set<Section>>(new Set(['favorites', 'recent', 'workspaces']));

  /** Favorites and workspaces show their first five until "Show all" is chosen. */
  protected readonly TOP = 5;
  protected all = signal<Set<Section>>(new Set());
  top<T>(s: Section, items: T[]): T[] { return this.all().has(s) ? items : items.slice(0, this.TOP); }
  more(s: Section) { const n = new Set(this.all()); n.has(s) ? n.delete(s) : n.add(s); this.all.set(n); }
  toggle(s: Section) { const n = new Set(this.open()); n.has(s) ? n.delete(s) : n.add(s); this.open.set(n); }
  pin(sel: HTMLSelectElement) { if (sel.value) this.wb.togglePin(sel.value); sel.value = ''; }
  closeIfOverlay() { if (this.ui.workbenchOverlay()) this.ui.workbenchOpen.set(false); }
}
