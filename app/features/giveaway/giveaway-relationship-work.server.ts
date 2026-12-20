import {
  claimOutboxEvent,
  deadLetterOutboxEvent,
  deferOutboxEvent,
  getUnprocessedOutboxEvents,
  markOutboxEventFailed,
  removeFinishedGiveawayRelationshipJob,
} from "~/infra/outbox/outbox.server";
import { logError } from "~/lib/error-logger.server";

import { advanceGiveawayRelationshipCheckpoint } from "./giveaway-relationship-checkpoint.server";

const maxWorkerErrors = 4;

/** The shared outbox scheduler invokes at most one eligibility step per tick.
 * No draft, send, winner selection or lock is finalized in this worker. */
export async function processOneGiveawayRelationshipJob() {
  const [event] = await getUnprocessedOutboxEvents(1, new Date(), {
    giveawayRelationships: true,
  });
  if (!event) return;
  const lock = await claimOutboxEvent({ eventId: event.id });
  if (!lock) return;
  const claim = { eventId: event.id, lockId: lock.lockId };
  if (event.aggregateType !== "Giveaway") {
    await deadLetterOutboxEvent({
      ...claim,
      errorMessage: "Invalid giveaway relationship checkpoint job payload",
    });
    return;
  }
  try {
    const nextAttemptAt = await advanceGiveawayRelationshipCheckpoint(
      event.aggregateId,
      claim
    );
    if (nextAttemptAt) await deferOutboxEvent({ ...claim, nextAttemptAt });
    else await removeFinishedGiveawayRelationshipJob(claim);
  } catch (error) {
    const message = "Giveaway relationship checkpoint worker failed";
    logError(error instanceof Error ? error : new Error(String(error)), {
      message,
    });
    if (event.attempts + 1 >= maxWorkerErrors) {
      await deadLetterOutboxEvent({ ...claim, errorMessage: message });
    } else {
      await markOutboxEventFailed({
        ...claim,
        errorMessage: message,
        nextAttemptAt: new Date(Date.now() + 30_000),
      });
    }
  }
}
