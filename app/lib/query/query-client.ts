import { QueryClient } from "@tanstack/react-query";

import { isDev } from "~/lib/runtime-env";

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Stale time: data is considered fresh for 5 minutes
        staleTime: 1000 * 60 * 5,
        // Cache time: data stays in cache for 10 minutes after it becomes unused
        gcTime: 1000 * 60 * 10,
        // Retry failed requests 1 time
        retry: 1,
        // Refetch on window focus in development, but not in production
        refetchOnWindowFocus: isDev,
        // Don't refetch on mount if data is fresh
        refetchOnMount: false,
        // Don't refetch on reconnect if data is fresh
        refetchOnReconnect: false,
      },
      mutations: {
        // Writes need an explicit, qualified idempotency policy before retrying.
        retry: false,
      },
    },
  });
}
