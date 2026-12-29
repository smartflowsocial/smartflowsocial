import { data } from "react-router";
import { type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";

import { requireUserId } from "~/features/auth/auth.server";
import { LongFormDraftEditPage } from "~/features/posts/longform";
import {
  handleLongFormEditAction,
  loadLongFormEditData,
} from "~/features/posts/server/longform";
import { PublicationOutcomePendingError } from "~/infra/publishers/publish-outcome";
import { withCSRFProtection } from "~/lib/csrf.server";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const userId = await requireUserId(request);
  const postId = params["id"];

  if (!postId) {
    throw new Response("Post not found", { status: 404 });
  }

  return await loadLongFormEditData(userId, postId);
}

export const action = withCSRFProtection(
  async ({ request, params }: ActionFunctionArgs) => {
    try {
      const userId = await requireUserId(request);
      const postId = params["id"];

      if (!postId) {
        throw new Response("Post not found", { status: 404 });
      }

      return await handleLongFormEditAction(userId, postId, request);
    } catch (error) {
      if (error instanceof PublicationOutcomePendingError) {
        return data(
          { error: error.message, code: "PUBLICATION_PENDING" },
          { status: 409 }
        );
      }
      const { handleActionError } = await import("~/lib/error-handler.server");
      return handleActionError(error);
    }
  }
);

export default LongFormDraftEditPage;
