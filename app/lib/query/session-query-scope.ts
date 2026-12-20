import { createQueryClient } from "./query-client";

/** Each authenticated session owns its cache and in-flight work. */
export function createSessionQueryScope(session: string | null) {
  const client = createQueryClient();
  const controller = new AbortController();
  return {
    client,
    session,
    signal: controller.signal,
    dispose() {
      controller.abort();
      void client.cancelQueries();
      client.clear();
    },
  };
}
