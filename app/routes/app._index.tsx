import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { boundary } from "@shopify/shopify-app-react-router/server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const shopDomain =
    (session as any).shop ||
    (session as any).shopDomain ||
    (session as any).destination ||
    "";

  const [bundleCount, recentBundles] = await Promise.all([
    prisma.bundle.count({ where: { shopDomain } }),
    prisma.bundle.findMany({
      where: { shopDomain },
      orderBy: { updatedAt: "desc" },
      take: 5,
      include: { items: true },
    }),
  ]);

  return { bundleCount, recentBundles };
};

export default function Index() {
  const { bundleCount, recentBundles } = useLoaderData() as {
    bundleCount: number;
    recentBundles: Array<any>;
  };

  return (
    <s-page heading="Smart Bundles">
      <s-button slot="primary-action" variant="primary" href="/app/bundles/new">
        Create bundle
      </s-button>

      {/* RECENT BUNDLES */}
      <s-section heading="Recently updated bundles">
        {recentBundles.length === 0 ? (
          <s-stack direction="block" gap="base" alignItems="center" padding="large">
            <s-icon type="product-list" />
            <s-heading>Create your first bundle</s-heading>
            <s-paragraph>
              A bundle groups existing products so customers can buy them
              together from one product page.
            </s-paragraph>
            <s-button variant="primary" href="/app/bundles/new">
              Create bundle
            </s-button>
          </s-stack>
        ) : (
          <s-stack direction="block" gap="base">
            <s-table variant="list">
              <s-table-header-row>
                <s-table-header listSlot="primary">Bundle</s-table-header>
                <s-table-header listSlot="secondary">Products</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {recentBundles.map((bundle) => (
                  <s-table-row
                    key={bundle.id}
                    clickDelegate={`recent-bundle-${bundle.id}`}
                  >
                    <s-table-cell>
                      <s-link
                        id={`recent-bundle-${bundle.id}`}
                        href={`/app/bundles/${bundle.id}`}
                      >
                        {bundle.title || "(Untitled bundle)"}
                      </s-link>
                    </s-table-cell>
                    <s-table-cell>
                      {bundle.items.length}{" "}
                      {bundle.items.length === 1 ? "product" : "products"}
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>

            <s-link href="/app/bundles">
              View all {bundleCount} {bundleCount === 1 ? "bundle" : "bundles"}
            </s-link>
          </s-stack>
        )}
      </s-section>

      {/* HOW TO */}
      <s-section heading="Show a bundle on a product page">
        <s-ordered-list>
          <s-list-item>
            <s-link href="/app/bundles/new">Create a bundle</s-link> and give it
            a title and handle.
          </s-list-item>
          <s-list-item>
            Add the products that make up the bundle. Their options are
            detected automatically, so shared options (like a finish) are
            chosen once and the rest per product.
          </s-list-item>
          <s-list-item>
            Copy the bundle&apos;s <s-text type="strong">Bundle ID</s-text>.
          </s-list-item>
          <s-list-item>
            In Shopify, open the product that sells the bundle and paste the
            Bundle ID into its <s-text type="strong">Smart Bundle ID</s-text>{" "}
            metafield (<s-text type="strong">custom.smart_bundle_id</s-text>).
          </s-list-item>
          <s-list-item>
            Make sure the product uses a template with the{" "}
            <s-text type="strong">Smart Bundle builder</s-text> app block.
          </s-list-item>
        </s-ordered-list>
      </s-section>

      {/* ASIDE */}
      <s-section slot="aside" heading="Overview">
        <s-stack direction="block" gap="small-200">
          <s-text color="subdued">Bundles</s-text>
          <s-heading>{bundleCount}</s-heading>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Tips">
        <s-unordered-list>
          <s-list-item>
            Give products a display label to show a friendlier name in the
            bundle, for example &quot;Basin Mixer Tap&quot;.
          </s-list-item>
          <s-list-item>
            Deleting a bundle doesn&apos;t delete any products. It only removes
            the bundle from the app.
          </s-list-item>
        </s-unordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
