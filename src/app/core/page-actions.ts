import { DataService } from './data.service';
import { Row } from './models';
import { ReleasedProductService } from './released-product.service';

/**
 * Page-specific commands from action panes (`run` ids other than the built-ins).
 * With a backend, each becomes an API call.
 */

/**
 * Release Global Products to a company. A product already in Released Products (same name) is released to the company
 * if it isn't yet; otherwise a new Draft released product is created from it.
 */
export async function releaseProducts(data: DataService, products: Row[], company = 'AE01', released?: ReleasedProductService): Promise<{ released: number; skipped: number }> {
  if (data.remote) {
    const r = await data.remote.post<{ released: number; skipped: number }>('/products/release', { ids: products.map((p) => p._id), company });
    data.invalidate('product-management', 'released-products');
    return r;
  }
  if (!released) throw new Error('Released products are not available.');
  return released.releaseGlobal(products, company);
}

export function releaseMessage(r: { released: number; skipped: number }, company = 'AE01'): string {
  const s = (n: number) => (n === 1 ? '' : 's');
  if (!r.released) return `${r.skipped === 1 ? 'This product is' : 'These products are'} already released to ${company}.`;
  return `Released ${r.released} product${s(r.released)} to ${company}.` + (r.skipped ? ` ${r.skipped} already released.` : '');
}
