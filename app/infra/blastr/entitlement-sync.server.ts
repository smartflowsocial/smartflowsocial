/**
 * Blastr entitlement sync: after subscription changes, update Blastr so only paid users can publish.
 * A linked child follows the parent's plan, the same way other feature access does.
 * Best-effort for child fan-out; logs errors and does not throw from that path.
 */

import { getRelayFanoutSubscription } from "~/features/payments/data/payment.queries.server";
import {
  blastrPublishRelay,
  relayFanoutForSubscription,
} from "~/features/payments/entitlements/deployment-mode.server";
import { findConfirmedChildrenForParent } from "~/features/user/repositories/parent-child-data.server";
import { logError } from "~/lib/error-logger.server";
import { prisma } from "~/lib/prisma.server";

import {
  resolvePubkeyHex,
  syncEntitlement,
} from "./blastr-admin.client.server";

/**
 * Loads user + the subscription that decides Blastr. A linked child follows
 * the parent's fan-out plan. The child's own isEnabled flag does not revoke
 * that plan: doing so wrote "expired" and Blastr rejected the child's event.
 */
export async function syncBlastrEntitlementForUser(
  userId: string
): Promise<void> {
  if (!blastrPublishRelay()) return;
  const [user, subscription] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { npub: true, isEnabled: true, isChild: true },
    }),
    getRelayFanoutSubscription(userId),
  ]);

  if (!user?.npub) return;

  const pubkeyHex = resolvePubkeyHex(user.npub);
  if (!pubkeyHex) return;

  const planAllowsFanout = relayFanoutForSubscription({
    subscriptionActive: subscription?.status === "ACTIVE",
    planEnablesRelayBlast: subscription?.Plan?.enableRelayBlast === true,
  });
  const accountAllowed =
    user.isEnabled === true || (user.isChild === true && planAllowsFanout);

  await syncEntitlement(
    pubkeyHex,
    accountAllowed && planAllowsFanout ? "active" : "expired"
  );
}

/**
 * True when this publish will open a socket to the configured Blastr relay.
 * The relay accepts an event only when that event's pubkey is entitled.
 */
export function relaysIncludeBlastr(relays: readonly string[]): boolean {
  const target = blastrPublishRelay();
  if (!target) return false;
  const { host } = new URL(target);
  return relays.some(
    (relay) => (URL.parse(relay) ?? URL.parse(`wss://${relay}`))?.host === host
  );
}

/**
 * Write the publishing account's Blastr entitlement before the socket opens.
 * A linked child publishes as their own pubkey, so the parent-plan row has to
 * exist before Blastr sees the event. Other relays still publish if this fails.
 */
export async function syncBlastrEntitlementBeforePublish(
  userId: string,
  relays: readonly string[]
): Promise<void> {
  if (!relaysIncludeBlastr(relays)) return;
  try {
    await syncBlastrEntitlementForUser(userId);
  } catch (error) {
    logError(error instanceof Error ? error : new Error(String(error)), {
      context: "Blastr entitlement sync before publish",
      userId,
    });
  }
}

async function syncLinkedChildEntitlements(
  parentUserId: string
): Promise<void> {
  try {
    const owner = await prisma.user.findUnique({
      where: { id: parentUserId },
      select: { npub: true },
    });
    if (!owner?.npub) return;

    const children = await findConfirmedChildrenForParent(owner.npub);
    const linked = children.filter(
      (child) => child.isChild && child.id !== parentUserId
    );
    await Promise.all(
      linked.map(async (child) => {
        try {
          await syncBlastrEntitlementForUser(child.id);
        } catch (error) {
          logError(error instanceof Error ? error : new Error(String(error)), {
            context: "Blastr child entitlement sync",
            userId: child.id,
          });
        }
      })
    );
  } catch (error) {
    logError(error instanceof Error ? error : new Error(String(error)), {
      context: "Blastr child entitlement sync",
      userId: parentUserId,
    });
  }
}

/**
 * Called after a subscription is updated (new plan, renewal, or cancel/downgrade).
 * Syncs that user, then confirmed linked children so their pubkeys match the parent plan.
 */
export async function afterSubscriptionUpdated(userId: string): Promise<void> {
  await syncBlastrEntitlementForUser(userId);
  await syncLinkedChildEntitlements(userId);
}
