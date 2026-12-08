import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";

const READY_NAMESPACE = "custom";
const READY_KEY = "ready_to_ship_market";

// Reads each piece's variant metafield custom.ready_to_ship_market, which the
// storefront /products/<handle>.js JSON doesn't include. Returns
// { "<variant id>": ["UK", ...] }. Any failure returns {} so the bundle still
// loads (the block then shows lead times instead of "Ready to ship").
async function loadReadyToShip(
  request: Request,
  handles: string[],
): Promise<Record<string, string[]>> {
  const result: Record<string, string[]> = {};
  const clean = handles.filter((h) => /^[a-z0-9][a-z0-9-]*$/i.test(h));
  if (!clean.length) return result;

  let admin;
  try {
    ({ admin } = await authenticate.public.appProxy(request));
  } catch (err) {
    console.error("Proxy: app proxy signature check failed", err);
    return result;
  }
  if (!admin) return result;

  try {
    const response = await admin.graphql(
      `#graphql
      query BundleReadyToShip($query: String!, $first: Int!) {
        products(first: $first, query: $query) {
          nodes {
            handle
            variants(first: 250) {
              nodes {
                legacyResourceId
                metafield(namespace: "${READY_NAMESPACE}", key: "${READY_KEY}") {
                  value
                }
              }
            }
          }
        }
      }`,
      {
        variables: {
          first: clean.length,
          query: clean.map((h) => `handle:${h}`).join(" OR "),
        },
      },
    );
    const json = await response.json();
    for (const product of json?.data?.products?.nodes ?? []) {
      for (const variant of product?.variants?.nodes ?? []) {
        const markets = parseMarkets(variant?.metafield?.value);
        if (markets.length) result[String(variant.legacyResourceId)] = markets;
      }
    }
  } catch (err) {
    console.error("Proxy: ready-to-ship lookup failed", err);
  }
  return result;
}

// The metafield may be single line text ("UK") or a list (["UK","EU"]).
function parseMarkets(value: unknown): string[] {
  if (typeof value !== "string" || !value.trim()) return [];
  const raw = value.trim();
  if (raw.startsWith("[")) {
    try {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        return list.map((v) => String(v).trim()).filter(Boolean);
      }
    } catch {
      // fall through to plain text
    }
  }
  return [raw];
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");

  if (!id) {
    return new Response(
      JSON.stringify({ error: "Missing id" }),
      {
        status: 400,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  try {
    const bundle = await prisma.bundle.findUnique({
      where: { id },
      include: {
        items: true,
        options: true,
        hiddenValues: true,
      },
    });

    if (!bundle) {
      return new Response(
        JSON.stringify({ error: "Not found" }),
        {
          status: 404,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const readyToShip = await loadReadyToShip(
      request,
      bundle.items.map((item) => String(item.productId || "")),
    );

    return new Response(
      JSON.stringify({
        id: bundle.id,
        title: bundle.title,
        description: bundle.description,
        items: bundle.items,
        options: bundle.options,
        // Option values switched off in the app, as { itemId, optionName, value }.
        // itemId null means hidden for every item.
        hiddenValues: bundle.hiddenValues.map((hidden) => ({
          itemId: hidden.itemId,
          optionName: hidden.optionName,
          value: hidden.value,
        })),
        // Variant id -> markets it's ready to ship to, from the variant
        // metafield custom.ready_to_ship_market.
        readyToShip,
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    console.error("Proxy error:", err);
    return new Response(
      JSON.stringify({ error: "Server error" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
};
