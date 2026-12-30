import { expect, it } from "vitest";

import { privateSentryEvent } from "~/lib/sentry-privacy";

it("keeps static failure locations and removes private inputs and provider responses", () => {
  const marker = "SYNTHETIC_PRIVATE_INPUT";
  const event = privateSentryEvent({
    type: undefined,
    message: marker,
    request: { url: "https://example.test/?" + marker, data: marker },
    user: { id: marker },
    extra: { signedEvent: marker },
    exception: {
      values: [
        {
          type: marker,
          value: marker,
          stacktrace: {
            frames: [
              {
                filename: "https://example.test/app.js?" + marker,
                vars: { payload: marker },
              },
              { filename: "/srv/worker.js", context_line: marker, lineno: 5 },
            ],
          },
        },
      ],
    },
    breadcrumbs: [{ message: marker }],
  });
  expect(JSON.stringify(event)).not.toContain(marker);
  expect(event.exception?.values?.[0]?.stacktrace?.frames).toEqual([
    { filename: "worker.js", lineno: 5 },
  ]);
});
