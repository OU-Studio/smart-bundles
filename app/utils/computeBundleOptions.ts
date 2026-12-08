// app/utils/computeBundleOptions.ts

import type {
  ProductWithOptions,
  NormalizedProductOption,
  BundleOptionsResult,
} from '../types/bundles';

function normalizeValues(values: string[] | null | undefined): string[] {
  if (!values) return [];
  const cleaned = values
    .map((v) => v.trim())
    .filter((v) => v.length > 0);

  // unique, in the product's own order (same as the storefront)
  return Array.from(new Set(cleaned));
}

// Mirrors computeBundleOptionsClient in the storefront block, so the admin
// preview matches the live page: an option name that appears on two or more
// products (e.g. "Finish") is shared, offering only the values every one of
// those products has. Everything else stays per item.
export function computeBundleOptions(
  products: ProductWithOptions[]
): BundleOptionsResult {
  const result: BundleOptionsResult = {
    sharedOptions: [],
    perProductOptions: {},
  };

  if (!products || products.length === 0) {
    return result;
  }

  const perProductNormalized: Record<string, NormalizedProductOption[]> = {};
  // lower-cased name -> { name, productIds, values }
  const byName: Record<
    string,
    { name: string; productIds: string[]; values: string[] | null }
  > = {};
  const nameOrder: string[] = [];

  for (const product of products) {
    const normalizedOptions: NormalizedProductOption[] = (product.options || [])
      .filter((opt) => !!opt && !!opt.name)
      .map((opt) => ({
        name: opt.name.trim(),
        values: normalizeValues(opt.values),
      }))
      // Single-variant products only have "Title: Default Title"
      .filter(
        (opt) =>
          !(
            opt.name.toLowerCase() === 'title' &&
            opt.values.length === 1 &&
            opt.values[0].toLowerCase() === 'default title'
          )
      );

    perProductNormalized[product.id] = normalizedOptions;

    for (const opt of normalizedOptions) {
      const key = opt.name.toLowerCase();
      if (!byName[key]) {
        byName[key] = { name: opt.name, productIds: [], values: null };
        nameOrder.push(key);
      }
      const entry = byName[key];
      if (entry.productIds.includes(product.id)) continue;
      entry.productIds.push(product.id);
      entry.values =
        entry.values === null
          ? [...opt.values]
          : entry.values.filter((v) => opt.values.includes(v));
    }
  }

  const sharedNames = new Set<string>();

  for (const key of nameOrder) {
    const entry = byName[key];
    if (entry.productIds.length > 1 && entry.values && entry.values.length) {
      sharedNames.add(key);
      result.sharedOptions.push({ name: entry.name, values: entry.values });
    }
  }

  for (const [productId, opts] of Object.entries(perProductNormalized)) {
    result.perProductOptions[productId] = opts.filter(
      (opt) => !sharedNames.has(opt.name.toLowerCase())
    );
  }

  return result;
}
