/**
 * Publish Long Form Post Now Use Case
 *
 * Publishes a long form post immediately to Nostr relays.
 */

import type { Prisma } from "~/features/posts/data/posts-prisma-types.server";
import { getLongFormPost } from "~/features/posts/server";
import {
  deliverPublication,
  mayFailPublication,
} from "~/features/posts/server/publishing";
import { syncBlastrEntitlementBeforePublish } from "~/infra/blastr/entitlement-sync.server";
import { getNostrPublisher } from "~/infra/publishers/nostr-publisher.server";
import { PublicationOutcomePendingError } from "~/infra/publishers/publish-outcome";
import {
  acquireLongFormPostPublishLease,
  releaseLongFormPostPublishLease,
} from "~/infra/publishing/publish-lease.server";
import { getCorrelationId } from "~/lib/correlation-context.server";
import { logError, logInfo } from "~/lib/error-logger.server";
import { generatePublishAttemptId } from "~/lib/idempotency.server";
import { buildObsContext } from "~/lib/observability-context.server";
import { nowMillis } from "~/lib/temporal";
import { validateSignedEventCryptographically } from "~/lib/validation/nostr-cryptographic.server";

import { deriveIsPublishedLongForm } from "../state-machine/longform-post-state";
import { LongFormPostStateMachine } from "../state-machine/longform-post-state-machine.server";

import type { PublishLongFormNowInput } from "./longform-types";

export class PublishLongFormNowUseCase {
  private readonly stateMachine = new LongFormPostStateMachine();

  async execute(input: PublishLongFormNowInput): Promise<void> {
    const correlationId = getCorrelationId(input.correlationId);

    // Verify post exists and not already published
    const post = await getLongFormPost({
      id: input.postId,
      userId: input.userId,
    });
    if (!post) {
      throw new Error(
        `Long form post ${input.postId} not found for user ${input.userId}`
      );
    }
    // Use currentState as single source of truth, but only treat the post as a
    // *real* duplicate publish when a previous attempt actually completed
    // (publishAttemptId is the first-class idempotency key written in this same
    // use case on the PUBLISHED transition). Without that extra guard, any
    // upstream caller that pre-marks the post as PUBLISHED would cause us to
    // silently skip the very first publish  -  the relays never see the event,
    // yet the UI shows "Published". This is exactly the bug we hit when
    // `CreateLongFormPostUseCase` used to set `currentState: "PUBLISHED"`
    // before ever calling us.
    const isAlreadyPublished = deriveIsPublishedLongForm(post.currentState);
    if (isAlreadyPublished && post.publishAttemptId) {
      // Idempotent behavior: a previous publish attempt already completed.
      // Handles real duplicates (double-click, retried form submission).
      logInfo(
        "PublishLongFormNowUseCase: Post already published, skipping duplicate publish",
        buildObsContext({
          postId: input.postId,
          userId: input.userId,
          correlationId,
          publishAttemptId: post.publishAttemptId,
        })
      );
      return;
    }

    const validatedSignedEvent = validateSignedEventCryptographically(
      input.signedEvent
    );

    // Transition to PUBLISHING
    await this.stateMachine.transition(
      input.postId,
      input.userId,
      "PUBLISHING",
      "Publishing longform post immediately"
    );

    // Acquire a DB-backed publish lease. This prevents concurrent publishes and makes retries safe.
    const lease = await acquireLongFormPostPublishLease({
      postId: input.postId,
      userId: input.userId,
    });
    if (!lease) throw new PublicationOutcomePendingError();

    let publishAttemptId = generatePublishAttemptId(
      input.postId,
      validatedSignedEvent.created_at,
      0
    );

    const publishStartTime = nowMillis();
    try {
      await syncBlastrEntitlementBeforePublish(input.userId, input.relays);
      const publisher = getNostrPublisher();
      publishAttemptId = await deliverPublication(
        {
          postId: input.postId,
          userId: input.userId,
          article: true,
          attemptId: publishAttemptId,
          event: validatedSignedEvent,
          ...(input.nostrEvent && {
            nostrEvent: input.nostrEvent as unknown as Prisma.InputJsonValue,
          }),
          relays: input.relays,
          lease,
        },
        (observe) =>
          publisher.publish(
            validatedSignedEvent,
            input.relays,
            correlationId,
            undefined,
            observe
          )
      );

      // Send push notification for publish success
      try {
        const { sendPublishSuccessNotification } =
          await import("~/infra/notifications/push-notification.server");
        await sendPublishSuccessNotification(
          input.userId,
          input.postId,
          publishAttemptId,
          {
            isLongForm: true,
            source: "immediate",
            queueName: post.queueType?.name ?? null,
          }
        );
      } catch (notificationError) {
        logError(
          notificationError instanceof Error
            ? notificationError
            : new Error(String(notificationError)),
          {
            message: "Failed to send publish success notification",
            postId: input.postId,
            userId: input.userId,
            publishAttemptId,
          }
        );
      }
    } catch (error) {
      if (error instanceof PublicationOutcomePendingError) throw error;
      if (
        !(await mayFailPublication({
          postId: input.postId,
          userId: input.userId,
          article: true,
          lockId: lease.lockId,
        }))
      ) {
        throw new PublicationOutcomePendingError();
      }
      const err = error instanceof Error ? error : new Error(String(error));

      try {
        await this.stateMachine.transition(
          input.postId,
          input.userId,
          "FAILED",
          "SmartFlowSocial could not publish this article",
          {
            publishLockId: lease.lockId,
            additionalPostData: {
              publishingLockId: null,
              publishingLockExpiresAt: null,
            },
          }
        );
      } catch (transitionError) {
        // Best-effort release: avoid wedging this post until lease expiry.
        await releaseLongFormPostPublishLease({
          postId: input.postId,
          userId: input.userId,
          lockId: lease.lockId,
        });
        throw transitionError;
      }

      logError(err, {
        postId: input.postId,
        userId: input.userId,
        correlationId,
        message: "PublishLongFormNowUseCase: Failed to publish longform post",
        publishLatencyMs: nowMillis() - publishStartTime,
      });
      throw err;
    }
  }
}
