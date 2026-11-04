/** Alt+letter shortcuts that open a page from anywhere in the app. */
export interface GoShortcut { code: string; keys: string; label: string; icon: string; route: string[] }

export const GO_SHORTCUTS: GoShortcut[] = [
  { code: 'KeyO', keys: 'Alt O', label: 'Purchase orders', icon: 'cart', route: ['/m', 'procurement', 'purchase-orders'] },
  { code: 'KeyS', keys: 'Alt S', label: 'Sales orders', icon: 'trend', route: ['/m', 'sales-and-distribution', 'sales-orders'] },
  { code: 'KeyP', keys: 'Alt P', label: 'Released products', icon: 'tag', route: ['/m', 'product-management', 'released-products'] },
];
