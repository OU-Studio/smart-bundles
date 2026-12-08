import type {
  LoaderFunctionArgs,
  ActionFunctionArgs,
  HeadersFunction,
} from "react-router";
import {
  Form,
  useActionData,
  useLoaderData,
  useNavigate,
  useNavigation,
  useSubmit,
} from "react-router";
import { useEffect, useState } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { computeBundleOptions } from '../utils/computeBundleOptions';
import type { ProductWithOptions } from '../types/bundles';

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);

  const shopDomain =
    (session as any).shop ||
    (session as any).shopDomain ||
    (session as any).destination ||
    "";

  const id = params.id as string;

  const bundle = await prisma.bundle.findFirst({
    where: {
      id,
      shopDomain,
    },
    include: {
      items: {
        orderBy: { sortOrder: "asc" },
      },
      hiddenValues: true,
    },
  });

  if (!bundle) {
    throw new Response("Bundle not found", { status: 404 });
  }

  // --- Fetch Shopify product options and compute shared/per-item options ---

  let computedOptions: any = null;

  // Product title + image per bundle item id, for display only
  const productInfo: Record<string, { title: string; imageUrl: string | null }> =
    {};

  if (bundle.items.length > 0) {
    const productsForOptions: ProductWithOptions[] = [];

    for (const item of bundle.items) {
      const handle = item.productId;
      if (!handle) continue;

      try {
        const response = await admin.graphql(
          `#graphql
            query ProductByHandle($handle: String!) {
              productByHandle(handle: $handle) {
                id
                title
                featuredImage {
                  url
                }
                options {
                  name
                  values
                }
              }
            }
          `,
          {
            variables: { handle },
          },
        );

        const json = await response.json();
        const productNode = json?.data?.productByHandle;
        if (!productNode) continue;

        productInfo[item.id] = {
          title: productNode.title ?? handle,
          imageUrl: productNode.featuredImage?.url ?? null,
        };

        // Use the bundle item id as the "id" so we can map options back to items
        const productWithOptions: ProductWithOptions = {
          id: item.id,
          title: productNode.title ?? handle,
          options: Array.isArray(productNode.options)
            ? productNode.options.map((opt: any) => ({
                name: String(opt.name || "").trim(),
                values: Array.isArray(opt.values)
                  ? opt.values.map((v: any) => String(v))
                  : [],
              }))
            : [],
        };

        productsForOptions.push(productWithOptions);
      } catch (error) {
        console.error(
          "[Smart Bundles] Error fetching product options for handle",
          handle,
          error,
        );
      }
    }

    if (productsForOptions.length > 0) {
      computedOptions = computeBundleOptions(productsForOptions);
    }
  }

  return { bundle, computedOptions, productInfo };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const shopDomain =
    (session as any).shop ||
    (session as any).shopDomain ||
    (session as any).destination ||
    "";

  const id = params.id as string;
  const formData = await request.formData();
  const intent = String(formData.get("intent") || "");

  // Make sure bundle belongs to this shop
  const bundle = await prisma.bundle.findFirst({
    where: { id, shopDomain },
  });

  if (!bundle) {
    return { error: "Bundle not found." };
  }

  // -------- Update bundle details --------
  if (intent === "updateBundle") {
    const title = String(formData.get("title") || "").trim();
    const handle = String(formData.get("handle") || "").trim();
    const description = String(formData.get("description") || "").trim();

    if (!title || !handle) {
      return { error: "Title and handle are required." };
    }

    await prisma.bundle.update({
      where: { id },
      data: {
        title,
        handle,
        description,
      },
    });

    return { redirectTo: "/app/bundles", toast: "Bundle saved" };
  }

  // -------- Add a bundle item --------
  if (intent === "addItem") {
    const productId = String(formData.get("productId") || "").trim();
    const productTitle = String(formData.get("productTitle") || "").trim();
    const displayLabel = String(formData.get("displayLabel") || "").trim();

    if (!productId) {
      return {
        error: "Product ID is required to add an item.",
        intent: "addItem",
      };
    }

    const count = await prisma.bundleItem.count({
      where: { bundleId: id },
    });

    await prisma.bundleItem.create({
      data: {
        bundleId: id,
        productId,
        productTitle: productTitle || null,
        displayLabel: displayLabel || null,
        sortOrder: count,
      },
    });

    return { redirectTo: `/app/bundles/${id}`, toast: "Product added" };
  }

  // -------- Delete a bundle item --------
  if (intent === "deleteItem") {
    const itemId = String(formData.get("itemId") || "");

    if (!itemId) {
      return { error: "Missing itemId." };
    }

    await prisma.bundleItem.deleteMany({
      where: {
        id: itemId,
        bundleId: id,
      },
    });
    await prisma.bundleHiddenValue.deleteMany({
      where: {
        itemId,
        bundleId: id,
      },
    });

    return { redirectTo: `/app/bundles/${id}`, toast: "Product removed" };
  }

  // -------- Show / hide an option value on the storefront --------
  if (intent === "toggleHiddenValue") {
    // Empty itemId = a shared option, hidden for every item
    const itemId = String(formData.get("itemId") || "") || null;
    const optionName = String(formData.get("optionName") || "").trim();
    const value = String(formData.get("value") || "").trim();

    if (!optionName || !value) {
      return { error: "Missing option name or value." };
    }

    const existing = await prisma.bundleHiddenValue.findFirst({
      where: { bundleId: id, itemId, optionName, value },
    });

    if (existing) {
      await prisma.bundleHiddenValue.delete({
        where: { id: existing.id },
      });
      return { toast: `${value} is visible` };
    }

    await prisma.bundleHiddenValue.create({
      data: { bundleId: id, itemId, optionName, value },
    });
    return { toast: `${value} is hidden` };
  }

  return { error: "Unknown action." };
};

function intentIsAddItem(actionData: any) {
  return actionData?.error && actionData?.intent === "addItem";
}

export default function EditBundlePage() {
  const { bundle, computedOptions, productInfo } = useLoaderData() as {
    bundle: any;
    computedOptions?: any;
    productInfo: Record<string, { title: string; imageUrl: string | null }>;
  };
  const actionData = useActionData() as any;
  const navigate = useNavigate();
  const navigation = useNavigation();
  const submit = useSubmit();
  const shopify = useAppBridge();

  const [pickedProductId, setPickedProductId] = useState("");
  const [pickedProductTitle, setPickedProductTitle] = useState("");
  const [pickedProductImage, setPickedProductImage] = useState("");
  const [displayLabel, setDisplayLabel] = useState("");

  const sharedOptions = computedOptions?.sharedOptions || [];
  const perItemOptions = computedOptions?.perProductOptions || {};

  const submittingIntent =
    navigation.state === "submitting"
      ? String(navigation.formData?.get("intent") || "")
      : "";

  useEffect(() => {
    if (actionData?.toast) {
      shopify.toast.show(actionData.toast);
    }
    if (actionData?.redirectTo) {
      navigate(actionData.redirectTo);
    }
  }, [actionData, navigate, shopify]);

  // Clear the add-product form once a product has been added
  useEffect(() => {
    if (actionData?.toast === "Product added") {
      setPickedProductId("");
      setPickedProductTitle("");
      setPickedProductImage("");
      setDisplayLabel("");
    }
  }, [actionData]);

  async function openProductPicker() {
    try {
      const selected: any = await (shopify as any).resourcePicker({
        type: "product",
        multiple: false,
        action: "select",
        // Pick whole products only; every variant is included in the bundle
        filter: { variants: false },
      });

      if (selected && selected.length > 0) {
        const product = selected[0];

        const handle = product.handle || null;
        const id = product.id;

        console.log("[Smart Bundles] Picked product:", product);

        if (handle) {
          // Store handle in productId so storefront can resolve it
          setPickedProductId(handle);
        } else {
          setPickedProductId(id);
        }

        setPickedProductTitle(product.title || "");
        setPickedProductImage(product.images?.[0]?.originalSrc || "");
      }
    } catch (err) {
      console.error("Error opening product picker", err);
    }
  }

  async function copyBundleId() {
    try {
      await navigator.clipboard.writeText(bundle.id);
      shopify.toast.show("Bundle ID copied");
    } catch (err) {
      console.error("[Smart Bundles] Could not copy Bundle ID", err);
      shopify.toast.show("Couldn't copy. Select the ID and copy it manually.", {
        isError: true,
      });
    }
  }

  function removeItem(itemId: string) {
    submit({ intent: "deleteItem", itemId }, { method: "post" });
  }

  // itemId null = shared option (applies to every item)
  function isHidden(itemId: string | null, optionName: string, value: string) {
    return (bundle.hiddenValues || []).some(
      (hidden: any) =>
        (hidden.itemId === null || hidden.itemId === itemId) &&
        hidden.optionName === optionName &&
        hidden.value === value,
    );
  }

  function toggleHiddenValue(
    itemId: string | null,
    optionName: string,
    value: string,
  ) {
    submit(
      { intent: "toggleHiddenValue", itemId: itemId || "", optionName, value },
      { method: "post" },
    );
  }

  function valueChips(itemId: string | null, opt: any) {
    return (Array.isArray(opt.values) ? opt.values : []).map((value: string) => {
      const hidden = isHidden(itemId, opt.name, value);
      // A shared value hidden for everything can only be shown again from Shared
      const lockedByShared = itemId !== null && isHidden(null, opt.name, value);

      return (
        <span key={value} style={hidden ? { opacity: 0.5 } : undefined}>
          <s-clickable-chip
            color={hidden ? "subdued" : "base"}
            disabled={lockedByShared}
            accessibilityLabel={`${hidden ? "Show" : "Hide"} ${opt.name} ${value}`}
            onClick={() => toggleHiddenValue(itemId, opt.name, value)}
          >
            <s-icon slot="graphic" type={hidden ? "hide" : "view"} size="small" />
            {hidden ? <s>{value}</s> : value}
          </s-clickable-chip>
        </span>
      );
    });
  }

  function itemName(item: any) {
    return (
      item.displayLabel ||
      productInfo[item.id]?.title ||
      item.productTitle ||
      item.productId
    );
  }

  return (
    <s-page heading={bundle.title || "(Untitled bundle)"}>
      <s-link slot="breadcrumb-actions" href="/app/bundles">
        Bundles
      </s-link>

      {actionData?.error && !intentIsAddItem(actionData) && (
        <s-banner tone="critical" heading="Something went wrong">
          {actionData.error}
        </s-banner>
      )}

      {/* MAIN BUNDLE DETAILS */}
      <s-section heading="Bundle details">
        <Form method="post">
          <input type="hidden" name="intent" value="updateBundle" />
          <s-stack direction="block" gap="base">
            <s-text-field
              label="Title"
              name="title"
              defaultValue={bundle.title ?? ""}
              required
            />

            <s-text-field
              label="Handle"
              name="handle"
              defaultValue={bundle.handle ?? ""}
              required
              details="A unique, lowercase name for this bundle."
            />

            <s-text-area
              label="Description"
              name="description"
              rows={4}
              defaultValue={bundle.description ?? ""}
              details="Optional. For your own reference."
            />

            <s-stack direction="inline" justifyContent="end">
              <s-button
                variant="primary"
                type="submit"
                {...(submittingIntent === "updateBundle"
                  ? { loading: true }
                  : {})}
              >
                Save details
              </s-button>
            </s-stack>
          </s-stack>
        </Form>
      </s-section>

      {/* BUNDLE ITEMS */}
      <s-section heading="Products">
        <s-stack direction="block" gap="base">
          {bundle.items.length === 0 ? (
            <s-box padding="base" background="subdued" borderRadius="base">
              <s-text color="subdued">
                No products in this bundle yet. Add the first one below.
              </s-text>
            </s-box>
          ) : (
            <s-table variant="list">
              <s-table-header-row>
                <s-table-header listSlot="primary">Product</s-table-header>
                <s-table-header listSlot="secondary">Handle</s-table-header>
                <s-table-header>
                  <s-text accessibilityVisibility="exclusive">Actions</s-text>
                </s-table-header>
              </s-table-header-row>
              <s-table-body>
                {bundle.items.map((item: any) => (
                  <s-table-row key={item.id}>
                    <s-table-cell>
                      <s-stack direction="inline" gap="base" alignItems="center">
                        <s-thumbnail
                          size="small-200"
                          src={productInfo[item.id]?.imageUrl || undefined}
                          alt={itemName(item)}
                        />
                        <s-stack direction="block">
                          <s-text type="strong">{itemName(item)}</s-text>
                          {item.displayLabel && productInfo[item.id]?.title && (
                            <s-text color="subdued">
                              {productInfo[item.id].title}
                            </s-text>
                          )}
                          {!productInfo[item.id] && (
                            <s-text tone="warning">
                              Product not found in Shopify
                            </s-text>
                          )}
                        </s-stack>
                      </s-stack>
                    </s-table-cell>
                    <s-table-cell>
                      <s-text color="subdued">{item.productId}</s-text>
                    </s-table-cell>
                    <s-table-cell>
                      <s-stack direction="inline" justifyContent="end">
                        <s-button
                          variant="tertiary"
                          tone="critical"
                          icon="delete"
                          accessibilityLabel={`Remove ${itemName(item)}`}
                          onClick={() => removeItem(item.id)}
                        />
                      </s-stack>
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}

          <s-divider />

          {/* ADD ITEM FORM WITH PRODUCT PICKER */}
          <Form method="post">
            <input type="hidden" name="intent" value="addItem" />
            <input type="hidden" name="productTitle" value={pickedProductTitle} />
            <s-stack direction="block" gap="base">
              <s-heading>Add a product</s-heading>

              {pickedProductTitle ? (
                <s-box padding="small" borderWidth="base" borderRadius="base">
                  <s-stack direction="inline" gap="base" alignItems="center">
                    <s-thumbnail
                      size="small-200"
                      src={pickedProductImage || undefined}
                      alt={pickedProductTitle}
                    />
                    <s-text type="strong">{pickedProductTitle}</s-text>
                    <s-button variant="tertiary" onClick={openProductPicker}>
                      Change
                    </s-button>
                  </s-stack>
                </s-box>
              ) : (
                <s-stack direction="inline">
                  <s-button icon="product-add" onClick={openProductPicker}>
                    Browse products
                  </s-button>
                </s-stack>
              )}

              <s-grid gridTemplateColumns="1fr 1fr" gap="base">
                <s-text-field
                  label="Product handle"
                  name="productId"
                  value={pickedProductId}
                  placeholder="Browse products or type a handle"
                  onInput={(e: any) => setPickedProductId(e.currentTarget.value)}
                  error={intentIsAddItem(actionData) ? actionData.error : undefined}
                />

                <s-text-field
                  label="Display label"
                  name="displayLabel"
                  value={displayLabel}
                  placeholder="e.g. Basin Mixer Tap"
                  details="Optional. Shown instead of the product title."
                  onInput={(e: any) => setDisplayLabel(e.currentTarget.value)}
                />
              </s-grid>

              <s-stack direction="inline" justifyContent="end">
                <s-button
                  type="submit"
                  {...(submittingIntent === "addItem" ? { loading: true } : {})}
                >
                  Add to bundle
                </s-button>
              </s-stack>
            </s-stack>
          </Form>
        </s-stack>
      </s-section>

      {/* DETECTED OPTIONS (from Shopify products) */}
      {computedOptions && bundle.items.length > 0 && (
        <s-section heading="Detected options">
          <s-stack direction="block" gap="base">
            <s-paragraph>
              <s-text color="subdued">
                Read from the products in Shopify. Shared options are chosen
                once for the whole bundle, the rest are chosen per product.
                Click a value to hide it on the live bundle, and click it again
                to bring it back.
              </s-text>
            </s-paragraph>

            <s-stack direction="block" gap="small">
              <s-heading>Shared across all products</s-heading>
              {sharedOptions.length === 0 ? (
                <s-text color="subdued">
                  None detected. Each product only has its own options.
                </s-text>
              ) : (
                sharedOptions.map((opt: any) => (
                  <s-stack
                    key={opt.name}
                    direction="inline"
                    gap="small-200"
                    alignItems="center"
                  >
                    <s-text type="strong">{opt.name}:</s-text>
                    {valueChips(null, opt)}
                  </s-stack>
                ))
              )}
            </s-stack>

            <s-divider />

            <s-stack direction="block" gap="small">
              <s-heading>Per product</s-heading>
              {bundle.items.map((item: any) => {
                const optionsForItem = perItemOptions[item.id] || [];

                return (
                  <s-stack key={item.id} direction="block" gap="small-200">
                    <s-text type="strong">{itemName(item)}</s-text>
                    {optionsForItem.length === 0 ? (
                      <s-text color="subdued">
                        No options of its own (only shared ones).
                      </s-text>
                    ) : (
                      optionsForItem.map((opt: any) => (
                        <s-stack
                          key={opt.name}
                          direction="inline"
                          gap="small-200"
                          alignItems="center"
                        >
                          <s-text>{opt.name}:</s-text>
                          {valueChips(item.id, opt)}
                        </s-stack>
                      ))
                    )}
                  </s-stack>
                );
              })}
            </s-stack>
          </s-stack>
        </s-section>
      )}

      {/* ASIDE: BUNDLE ID */}
      <s-section slot="aside" heading="Bundle ID">
        <s-stack direction="block" gap="base">
          <s-box padding="small" background="subdued" borderRadius="base">
            <code style={{ userSelect: "all", wordBreak: "break-all" }}>
              {bundle.id}
            </code>
          </s-box>
          <s-button icon="clipboard" onClick={copyBundleId}>
            Copy Bundle ID
          </s-button>
          <s-text color="subdued">
            Paste this into the Smart Bundle ID metafield
            (custom.smart_bundle_id) on the product that sells this bundle.
          </s-text>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Summary">
        <s-stack direction="block" gap="small-200">
          <s-text>
            {bundle.items.length}{" "}
            {bundle.items.length === 1 ? "product" : "products"}
          </s-text>
          <s-text>{sharedOptions.length} shared options</s-text>
          <s-text>
            {(bundle.hiddenValues || []).length} hidden option values
          </s-text>
          <s-text color="subdued">
            Updated {new Date(bundle.updatedAt).toLocaleDateString()}
          </s-text>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
