import { DataService } from './data.service';
import { Row } from './models';

/**
 * Page-specific commands from action panes (`run` ids other than the built-ins).
 * With a backend, each becomes an API call.
 */

const MODULE = 'product-management';
const RELEASED = 'released-products';

/** Release products to a company: adds them to Released Products as Draft, skipping ones already released there. */
export async function releaseProducts(data: DataService, products: Row[], company = 'AE01'): Promise<{ released: number; skipped: number }> {
  if (data.remote) {
    const r = await data.remote.post<{ released: number; skipped: number }>('/products/release', { ids: products.map((p) => p._id), company });
    data.invalidate(MODULE, RELEASED);
    return r;
  }
  const existing = new Set(data.rows(MODULE, RELEASED).filter((r) => r['company'] === company).map((r) => String(r['name'])));
  let released = 0;
  for (const p of products) {
    if (existing.has(String(p['name']))) continue;
    const row = data.blank(MODULE, RELEASED);
    Object.assign(row, { name: p['name'], company, category: p['category'] ?? '', type: p['type'] ?? 'Item', unit: 'pcs', price: 0, status: 'Draft' });
    row._id = String(row['id']);
    await data.save(MODULE, RELEASED, row);
    existing.add(String(p['name']));
    released++;
  }
  return { released, skipped: products.length - released };
}

export function releaseMessage(r: { released: number; skipped: number }, company = 'AE01'): string {
  const s = (n: number) => (n === 1 ? '' : 's');
  if (!r.released) return `${r.skipped === 1 ? 'This product is' : 'These products are'} already released to ${company}.`;
  return `Released ${r.released} product${s(r.released)} to ${company} as Draft.` + (r.skipped ? ` ${r.skipped} already released.` : '');
}
