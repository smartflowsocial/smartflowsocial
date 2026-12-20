import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { isDev } from "~/lib/runtime-env";

import { clearUploadProviderCache } from "./hooks/useApiQuery";
import { createSessionQueryScope } from "./session-query-scope";

const QueryScopeContext = createContext<ReturnType<
  typeof createSessionQueryScope
> | null>(null);

export function useOptionalQueryScope() {
  return useContext(QueryScopeContext);
}

export function useQueryScope() {
  const scope = useOptionalQueryScope();
  if (!scope) throw new Error("QueryProvider is missing");
  return scope;
}

export function QueryProvider({
  children,
  session,
}: {
  children: ReactNode;
  session: string | null;
}) {
  return (
    <SessionQueryProvider key={session ?? "anonymous"} session={session}>
      {children}
    </SessionQueryProvider>
  );
}

function SessionQueryProvider({
  children,
  session,
}: {
  children: ReactNode;
  session: string | null;
}) {
  const [scope] = useState(() => createSessionQueryScope(session));
  const lifecycle = useRef({ generation: 0 });

  useLayoutEffect(() => {
    clearUploadProviderCache();
    const state = lifecycle.current;
    const generation = ++state.generation;
    return () => {
      // Strict Mode can immediately attach effects again to the same scope.
      queueMicrotask(() => {
        if (generation === state.generation) scope.dispose();
      });
    };
  }, [scope]);

  return (
    <QueryScopeContext.Provider value={scope}>
      <QueryClientProvider client={scope.client}>
        {children}
        {isDev ? <ReactQueryDevtools initialIsOpen={false} /> : null}
      </QueryClientProvider>
    </QueryScopeContext.Provider>
  );
}
