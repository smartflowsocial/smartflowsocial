import { useSyncExternalStore } from "react";
import { useSearchParams } from "react-router";

import Footer from "~/components/layout/FrontendFooter";
import Header from "~/components/layout/FrontendHeader";
import { parsePlanSelection } from "~/features/payments/checkout/plan-selection";
import { useDeployment } from "~/features/payments/types";

import { LoginAuthCard } from "./LoginAuthCard";
import { LoginAuthShellProvider } from "./LoginAuthShellContext";
import { LoginWelcomeHeader } from "./LoginWelcomeHeader";
import NostrLoginPanel from "./NostrLoginPanel";

/** True on the client after hydration; false on server and on the first client pass (matches SSR). */
function useIsClient(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
}

export default function LoginPage() {
  // NostrLoginPanel pulls .client hooks; render only on client (avoid SSR 500).
  // useSyncExternalStore flips as soon as React hydrates - no useEffect delay (important on slow mobile).
  const isClient = useIsClient();
  const deployment = useDeployment();
  const [query] = useSearchParams();
  const selection =
    deployment.mode === "hosted" ? parsePlanSelection(query) : null;
  const planName = selection
    ? selection.planId.charAt(0).toUpperCase() + selection.planId.slice(1)
    : null;
  const term =
    selection &&
    {
      monthly: "monthly",
      yearly: "yearly",
      "3-months": "3 months prepaid",
      "6-months": "6 months prepaid",
      once: "lifetime",
    }[selection.cadence];

  return (
    <div
      id="page-container"
      className="bg-canvas landing-texture relative mx-auto flex min-h-dvh w-full min-w-[320px] flex-col"
    >
      {/* Decorative layer only  -  must not capture clicks above header/main/footer */}
      <div
        className="hero-gradient-light dark:hero-gradient-dark pointer-events-none absolute inset-0 z-0"
        aria-hidden
      />
      <div className="relative z-10 flex flex-none flex-col">
        <Header />
      </div>
      <main
        id="page-content"
        className="safe-x relative z-10 mt-16 flex max-w-full flex-auto flex-col px-4 sm:px-6 lg:px-8"
      >
        <div className="mx-auto w-full max-w-md py-8 sm:max-w-xl lg:max-w-5xl lg:py-16">
          <LoginAuthShellProvider>
            <LoginAuthCard>
              <LoginWelcomeHeader />
              {selection ? (
                <p className="text-text-secondary mb-4 text-sm">
                  Sign in to review {planName} · {term}
                </p>
              ) : null}

              <div className="space-y-6">
                {isClient ? (
                  <NostrLoginPanel />
                ) : (
                  <div
                    className="text-text-secondary animate-pulse text-sm"
                    aria-live="polite"
                  >
                    Preparing sign-in…
                  </div>
                )}
              </div>
            </LoginAuthCard>
          </LoginAuthShellProvider>
        </div>
      </main>
      <div className="relative z-10 mt-auto shrink-0">
        <Footer marketingHome />
      </div>
    </div>
  );
}
