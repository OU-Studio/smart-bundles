import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  HeadersFunction,
} from "react-router";
import { Form, useActionData, useNavigate, useNavigation } from "react-router";
import { useEffect, useState } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { boundary } from "@shopify/shopify-app-react-router/server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const shopDomain =
    (session as any).shop ||
    (session as any).shopDomain ||
    (session as any).destination ||
    "";

  const formData = await request.formData();
  const title = String(formData.get("title") || "").trim();
  const handle = String(formData.get("handle") || "").trim();
  const description = String(formData.get("description") || "").trim();

  if (!title || !handle) {
    return { error: "Title and handle are required." };
  }

  await prisma.bundle.create({
    data: {
      shopDomain,
      title,
      handle,
      description,
    },
  });

  return { success: true };
};

// "Bath & Basin Set" -> "bath-basin-set"
function toHandle(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default function NewBundlePage() {
  const navigate = useNavigate();
  const navigation = useNavigation();
  const actionData = useActionData() as any;
  const shopify = useAppBridge();

  const [title, setTitle] = useState("");
  const [handle, setHandle] = useState("");
  const [handleEdited, setHandleEdited] = useState(false);

  const isSaving = navigation.state === "submitting";

  useEffect(() => {
    if (actionData?.success) {
      shopify.toast.show("Bundle created");
      navigate("/app/bundles");
    }
  }, [actionData?.success, navigate, shopify]);

  return (
    <s-page heading="Create bundle" inlineSize="small">
      <s-link slot="breadcrumb-actions" href="/app/bundles">
        Bundles
      </s-link>

      {actionData?.error && (
        <s-banner tone="critical" heading="Bundle not created">
          {actionData.error}
        </s-banner>
      )}

      <Form method="post">
        <s-section heading="Bundle details">
          <s-stack direction="block" gap="base">
            <s-text-field
              label="Title"
              name="title"
              required
              value={title}
              placeholder="e.g. Basin & Shower Set"
              onInput={(e: any) => {
                const next = e.currentTarget.value;
                setTitle(next);
                if (!handleEdited) setHandle(toHandle(next));
              }}
            />

            <s-text-field
              label="Handle"
              name="handle"
              required
              value={handle}
              details="A unique, lowercase name for this bundle. Filled in from the title."
              onInput={(e: any) => {
                setHandle(e.currentTarget.value);
                setHandleEdited(true);
              }}
            />

            <s-text-area
              label="Description"
              name="description"
              rows={4}
              details="Optional. For your own reference."
            />

            <s-stack direction="inline" gap="base" justifyContent="end">
              <s-button href="/app/bundles">Cancel</s-button>
              <s-button
                variant="primary"
                type="submit"
                {...(isSaving ? { loading: true } : {})}
              >
                Create bundle
              </s-button>
            </s-stack>
          </s-stack>
        </s-section>
      </Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
