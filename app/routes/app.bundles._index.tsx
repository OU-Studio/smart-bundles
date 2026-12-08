import type {
  LoaderFunctionArgs,
  ActionFunctionArgs,
  HeadersFunction,
} from "react-router";
import { useLoaderData, useActionData, useNavigate, useSubmit } from "react-router";
import { useEffect, useState } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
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

  const bundles = await prisma.bundle.findMany({
    where: { shopDomain },
    orderBy: { createdAt: "desc" },
    include: {
      items: true,
      options: true,
    },
  });

  return { bundles };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const shopDomain =
    (session as any).shop ||
    (session as any).shopDomain ||
    (session as any).destination ||
    "";

  const formData = await request.formData();
  const intent = String(formData.get("intent") || "");

  if (intent === "deleteBundle") {
    const bundleId = String(formData.get("bundleId") || "");

    if (!bundleId) {
      return { error: "Missing bundleId." };
    }

    const bundle = await prisma.bundle.findFirst({
      where: { id: bundleId, shopDomain },
    });

    if (!bundle) {
      return { error: "Bundle not found." };
    }

    await prisma.bundleItem.deleteMany({
      where: { bundleId },
    });
    await prisma.bundleOption.deleteMany({
      where: { bundleId },
    });
    await prisma.bundle.delete({
      where: { id: bundleId },
    });

    return { redirectTo: "/app/bundles", toast: "Bundle deleted" };
  }

  return { error: "Unknown action." };
};

export default function BundlesIndexPage() {
  const { bundles } = useLoaderData() as {
    bundles: Array<any>;
  };
  const actionData = useActionData() as any;
  const navigate = useNavigate();
  const submit = useSubmit();
  const shopify = useAppBridge();

  // Bundle waiting on the delete confirmation modal
  const [bundleToDelete, setBundleToDelete] = useState<any>(null);

  useEffect(() => {
    if (actionData?.toast) {
      shopify.toast.show(actionData.toast);
    }
    if (actionData?.redirectTo) {
      navigate(actionData.redirectTo);
    }
  }, [actionData, navigate, shopify]);

  async function copyBundleId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      shopify.toast.show("Bundle ID copied");
    } catch (err) {
      console.error("[Smart Bundles] Could not copy Bundle ID", err);
      shopify.toast.show("Couldn't copy. Select the ID and copy it manually.", {
        isError: true,
      });
    }
  }

  function deleteBundle() {
    if (!bundleToDelete) return;
    submit(
      { intent: "deleteBundle", bundleId: bundleToDelete.id },
      { method: "post" },
    );
    setBundleToDelete(null);
  }

  return (
    <s-page heading="Bundles">
      <s-link slot="breadcrumb-actions" href="/app">
        Home
      </s-link>
      <s-button slot="primary-action" variant="primary" href="/app/bundles/new">
        Create bundle
      </s-button>

      {actionData?.error && (
        <s-banner tone="critical" heading="Something went wrong">
          {actionData.error}
        </s-banner>
      )}

      {bundles.length === 0 ? (
        <s-section>
          <s-stack direction="block" gap="base" alignItems="center" padding="large">
            <s-icon type="product-list" />
            <s-heading>No bundles yet</s-heading>
            <s-paragraph>
              Each bundle is made from existing products. Create your first one
              to get started.
            </s-paragraph>
            <s-button variant="primary" href="/app/bundles/new">
              Create bundle
            </s-button>
          </s-stack>
        </s-section>
      ) : (
        <s-section padding="none" accessibilityLabel="All bundles">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Bundle</s-table-header>
              <s-table-header listSlot="secondary">Handle</s-table-header>
              <s-table-header listSlot="inline" format="numeric">
                Products
              </s-table-header>
              <s-table-header listSlot="labeled">Bundle ID</s-table-header>
              <s-table-header>
                <s-text accessibilityVisibility="exclusive">Actions</s-text>
              </s-table-header>
            </s-table-header-row>
            <s-table-body>
              {bundles.map((bundle) => (
                <s-table-row key={bundle.id}>
                  <s-table-cell>
                    <s-link href={`/app/bundles/${bundle.id}`}>
                      {bundle.title || "(Untitled bundle)"}
                    </s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <s-text color="subdued">{bundle.handle || "—"}</s-text>
                  </s-table-cell>
                  <s-table-cell>
                    {bundle.items.length === 0 ? (
                      <s-badge tone="warning">No products</s-badge>
                    ) : (
                      bundle.items.length
                    )}
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small-200" alignItems="center">
                      <code style={{ userSelect: "all", fontSize: "12px" }}>
                        {bundle.id}
                      </code>
                      <s-button
                        variant="tertiary"
                        icon="clipboard"
                        accessibilityLabel={`Copy Bundle ID for ${bundle.title}`}
                        onClick={() => copyBundleId(bundle.id)}
                      />
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small-200" justifyContent="end">
                      <s-button
                        variant="tertiary"
                        icon="edit"
                        accessibilityLabel={`Edit ${bundle.title}`}
                        href={`/app/bundles/${bundle.id}`}
                      />
                      <s-button
                        variant="tertiary"
                        tone="critical"
                        icon="delete"
                        accessibilityLabel={`Delete ${bundle.title}`}
                        commandFor="delete-bundle-modal"
                        command="--show"
                        onClick={() => setBundleToDelete(bundle)}
                      />
                    </s-stack>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      )}

      {/* DELETE CONFIRMATION */}
      <s-modal id="delete-bundle-modal" heading="Delete bundle?">
        <s-paragraph>
          This permanently deletes{" "}
          <s-text type="strong">
            {bundleToDelete?.title || "this bundle"}
          </s-text>{" "}
          from the app. Your products aren&apos;t affected, but any product
          page using this Bundle ID will stop showing the bundle.
        </s-paragraph>

        <s-button
          slot="primary-action"
          variant="primary"
          tone="critical"
          commandFor="delete-bundle-modal"
          command="--hide"
          onClick={deleteBundle}
        >
          Delete bundle
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="delete-bundle-modal"
          command="--hide"
          onClick={() => setBundleToDelete(null)}
        >
          Cancel
        </s-button>
      </s-modal>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
