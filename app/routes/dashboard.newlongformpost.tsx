import {
  data,
  redirect,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "react-router";

import { requireUserId } from "~/features/auth/auth.server";
import { NewLongFormPostPage } from "~/features/posts/longform";
import { handleNewLongFormAction } from "~/features/posts/server/longform";
import { PublicationOutcomePendingError } from "~/infra/publishers/publish-outcome";
import { withCSRFProtection } from "~/lib/csrf.server";

export async function loader({ url }: LoaderFunctionArgs) {
  return redirect(`/dashboard/compose${url.search}`);
}

export const action = withCSRFProtection(
  async ({ request }: ActionFunctionArgs) => {
    try {
      const userId = await requireUserId(request);
      return await handleNewLongFormAction(userId, request);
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

export default NewLongFormPostPage;
