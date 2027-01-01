import { createHmac } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
}

const envState = vi.hoisted(() => {
  const env: {
    BTCPAY_URL?: string;
    BTCPAY_API_KEY?: string;
    BTCPAY_STORE_ID?: string;
    APP_URL?: string;
  } = {};
  return { env };
});

const logger = vi.hoisted(() => ({
  logError: vi.fn(
    (_error: unknown, _context?: Record<string, unknown>): void => undefined
  ),
}));

vi.mock("~/lib/env.server", () => ({ env: envState.env }));
vi.mock("~/lib/error-logger.server", () => logger);

import {
  BTCPAY_ONCHAIN_CHECKOUT_EXPIRATION_MINUTES,
  btcpayCreateInvoice,
  btcpayGetInvoiceSnapshot,
  isBtcpayConfigured,
  parseBtcpayInvoiceOnChainSnapshot,
  verifyBtcpayWebhookSignature,
} from "~/features/payments/btcpay.server";
import { createBtcpayPlanInvoice } from "~/features/payments/data/btcpay-plan-invoice.server";
import { ExternalServiceError } from "~/lib/errors";

const fetchMock = vi.fn(
  async (_url: string, _init?: RequestInit): Promise<FetchResponse> => ({
    ok: true,
    status: 200,
    statusText: "OK",
    text: () => Promise.resolve("{}"),
    json: () => Promise.resolve({}),
  })
);

function response(
  status: number,
  body: string,
  statusText = "OK"
): FetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    text: () => Promise.resolve(body),
    json: async (): Promise<unknown> => JSON.parse(body) as unknown,
  };
}

function configure(overrides: Partial<typeof envState.env> = {}): void {
  envState.env.BTCPAY_URL = "https://btcpay.example/";
  envState.env.BTCPAY_API_KEY = " key ";
  envState.env.BTCPAY_STORE_ID = "store";
  envState.env.APP_URL = "https://app.example/";
  Object.assign(envState.env, overrides);
}

async function serviceError(
  run: () => Promise<unknown>
): Promise<ExternalServiceError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ExternalServiceError) return error;
    throw error;
  }
  throw new Error("expected ExternalServiceError");
}

function requestBody(): string {
  const body = fetchMock.mock.calls[0]?.[1]?.body;
  if (typeof body !== "string") throw new Error("expected a JSON body");
  return body;
}

describe("BTCPay configuration and invoices", () => {
  beforeEach(() => {
    configure();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(response(200, "{}"));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requires a trimmed URL, key, and store", () => {
    expect(isBtcpayConfigured()).toBe(true);
    configure({ BTCPAY_URL: "  https://btcpay.example  " });
    expect(isBtcpayConfigured()).toBe(true);
    for (const missing of [
      "BTCPAY_URL",
      "BTCPAY_API_KEY",
      "BTCPAY_STORE_ID",
    ] as const) {
      configure({ [missing]: "   " });
      expect(isBtcpayConfigured()).toBe(false);
      configure({ [missing]: undefined });
      expect(isBtcpayConfigured()).toBe(false);
    }
  });

  it("refuses to create or read an invoice when BTCPay is not configured", async () => {
    configure({ BTCPAY_API_KEY: undefined });
    await expect(
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-1",
        userId: "user-1",
        planId: "pro",
      })
    ).rejects.toThrow("BTCPay is not configured");
    await expect(btcpayGetInvoiceSnapshot("inv-1")).rejects.toThrow(
      "BTCPay is not configured"
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts a yearly checkout and keeps a numeric expiration", async () => {
    configure({ BTCPAY_STORE_ID: "store/id", APP_URL: "https://app.example" });
    fetchMock
      .mockResolvedValueOnce(
        response(
          200,
          JSON.stringify({
            id: "inv-1",
            checkoutLink: "https://btcpay.example/i/inv-1",
            amount: "0.01000000",
            currency: "BTC",
            metadata: {
              smartflowPaymentId: "pay-1",
              smartflowUserId: "user-1",
              smartflowPlanId: "founder",
            },
            expirationTime: 1_700_000_000,
          })
        )
      )
      .mockResolvedValueOnce(
        response(
          200,
          JSON.stringify([
            {
              paymentMethodId: "BTC-CHAIN",
              currency: "BTC",
              due: "0.01000000",
            },
          ])
        )
      );

    await expect(
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-1",
        userId: "user-1",
        planId: "founder",
      })
    ).resolves.toEqual({
      id: "inv-1",
      checkoutLink: "https://btcpay.example/i/inv-1",
      expirationTime: 1_700_000_000,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://btcpay.example/api/v1/stores/store%2Fid/invoices",
      {
        method: "POST",
        signal: expect.any(AbortSignal) as unknown,
        headers: {
          "Content-Type": "application/json",
          Authorization: "token key",
        },
        body: JSON.stringify({
          amount: "0.01000000",
          currency: "BTC",
          metadata: {
            smartflowPaymentId: "pay-1",
            smartflowUserId: "user-1",
            smartflowPlanId: "founder",
          },
          checkout: {
            expirationMinutes: BTCPAY_ONCHAIN_CHECKOUT_EXPIRATION_MINUTES,
            paymentMethods: ["BTC-CHAIN"],
            lazyPaymentMethods: false,
            paymentTolerance: 0,
            speedPolicy: "MediumSpeed",
            redirectURL: "https://app.example/dashboard?btcpayPaid=1",
          },
        }),
      }
    );
  });

  it("omits checkout redirect and a non-numeric expiration", async () => {
    configure({ APP_URL: "   " });
    fetchMock
      .mockResolvedValueOnce(
        response(
          200,
          JSON.stringify({
            id: "inv-2",
            checkoutLink: "https://btcpay.example/i/inv-2",
            amount: "0.01",
            currency: "BTC",
            metadata: {
              smartflowPaymentId: "pay-2",
              smartflowUserId: "user-1",
              smartflowPlanId: "pro",
            },
            expirationTime: "1700",
          })
        )
      )
      .mockResolvedValueOnce(
        response(
          200,
          JSON.stringify([
            {
              paymentMethodId: "BTC-CHAIN",
              currency: "BTC",
              due: "0.01000000",
            },
          ])
        )
      );

    await expect(
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-2",
        userId: "user-1",
        planId: "pro",
      })
    ).resolves.toEqual({
      id: "inv-2",
      checkoutLink: "https://btcpay.example/i/inv-2",
      expirationTime: undefined,
    });
    expect(JSON.parse(requestBody())).toMatchObject({
      checkout: {
        expirationMinutes: BTCPAY_ONCHAIN_CHECKOUT_EXPIRATION_MINUTES,
      },
    });
    expect(requestBody()).not.toContain("redirectURL");
  });

  it("records the issued sat total and a bounded local expiry when BTCPay omits its expiry", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2027-01-01T10:00:00Z"));
      fetchMock
        .mockResolvedValueOnce(
          response(
            200,
            JSON.stringify({
              id: "new-invoice",
              checkoutLink: "https://btcpay.example/i/new-invoice",
              amount: "0.01",
              currency: "BTC",
              metadata: {
                smartflowPaymentId: "payment",
                smartflowPlanId: "founder",
                smartflowUserId: "buyer",
              },
            })
          )
        )
        .mockResolvedValueOnce(
          response(
            200,
            JSON.stringify([
              { paymentMethodId: "BTC-CHAIN", currency: "BTC", due: "0.01" },
            ])
          )
        );
      await expect(
        createBtcpayPlanInvoice({
          planId: "founder",
          userId: "buyer",
          paymentId: "payment",
          planName: "Founder",
          amountSats: 1000000,
        })
      ).resolves.toMatchObject({
        amount: 1000000,
        checkoutKind: "btcpay",
        btcpayInvoiceId: "new-invoice",
        expiresAt: new Date("2027-01-01T11:00:00Z"),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [response(503, "{}"), "payment lookup failed"],
    [
      response(
        200,
        JSON.stringify([{ paymentMethodId: "BTC-LN", currency: "BTC" }])
      ),
      "payment details unavailable",
    ],
    [
      response(
        200,
        JSON.stringify([
          {
            paymentMethodId: "BTC-CHAIN",
            currency: "BTC",
            paymentMethodPaid: "0.000000001",
          },
        ])
      ),
      "invalid paid amount",
    ],
  ] as const)(
    "keeps a fixed on-chain invoice unsettled when verification is incomplete",
    async (provider, error) => {
      fetchMock
        .mockResolvedValueOnce(
          response(
            200,
            JSON.stringify({
              id: "new-invoice",
              amount: "0.01",
              currency: "BTC",
              status: "Settled",
              metadata: {
                smartflowPaymentId: "payment",
                smartflowPlanId: "founder",
                smartflowUserId: "buyer",
              },
            })
          )
        )
        .mockResolvedValueOnce(provider);
      await expect(
        btcpayGetInvoiceSnapshot("new-invoice", {
          planId: "founder",
          userId: "buyer",
          paymentId: "payment",
          amountSats: 1000000,
        })
      ).rejects.toThrow(error);
    }
  );

  it("maps provider failures to 502 or 400 and logs the provider message", async () => {
    fetchMock.mockResolvedValueOnce(
      response(503, JSON.stringify({ message: "store down" }), "Unavailable")
    );
    const server = await serviceError(() =>
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-3",
        userId: "user-1",
        planId: "pro",
      })
    );
    expect(server.message).toBe(
      "Could not start Bitcoin checkout. Please try again later."
    );
    expect(server.statusCode).toBe(502);
    expect(server.context).toEqual({ btcpayStatus: 503 });

    fetchMock.mockResolvedValueOnce(
      response(422, "bad request", "Unprocessable")
    );
    const client = await serviceError(() =>
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-4",
        userId: "user-1",
        planId: "pro",
      })
    );
    expect(client.statusCode).toBe(400);
    expect(client.context).toEqual({ btcpayStatus: 422 });

    fetchMock.mockResolvedValueOnce(response(400, "", "Bad Request"));
    await serviceError(() =>
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-5",
        userId: "user-1",
        planId: "pro",
      })
    );
    const messages = logger.logError.mock.calls.map((call) => {
      const error = call[0];
      return error instanceof Error ? error.message : "";
    });
    expect(messages).toEqual([
      "BTCPay create invoice failed: store down",
      "BTCPay create invoice failed: bad request",
      "BTCPay create invoice failed: Bad Request",
    ]);
  });

  it("rejects an unreadable or incomplete invoice body", async () => {
    fetchMock.mockResolvedValueOnce(response(200, "not-json"));
    const invalid = await serviceError(() =>
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-6",
        userId: "user-1",
        planId: "pro",
      })
    );
    expect(invalid.message).toBe("Invalid response from payment provider.");
    expect(invalid.statusCode).toBe(502);

    fetchMock.mockResolvedValueOnce(response(200, ""));
    fetchMock.mockResolvedValueOnce(response(200, "[]"));
    fetchMock.mockResolvedValueOnce(
      response(200, JSON.stringify({ id: "", checkoutLink: "https://pay" }))
    );
    fetchMock.mockResolvedValueOnce(
      response(200, JSON.stringify({ id: "inv", checkoutLink: "" }))
    );
    await serviceError(() =>
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-7",
        userId: "user-1",
        planId: "pro",
      })
    );
    await serviceError(() =>
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-8",
        userId: "user-1",
        planId: "pro",
      })
    );
    await serviceError(() =>
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-9",
        userId: "user-1",
        planId: "pro",
      })
    );
    await serviceError(() =>
      btcpayCreateInvoice({
        amountSats: 1000000,
        paymentId: "pay-10",
        userId: "user-1",
        planId: "pro",
      })
    );
    expect(logger.logError).toHaveBeenCalled();
  });

  it("rejects mismatched BTCPay totals before returning a checkout link", async () => {
    const terms = {
      paymentId: "pay",
      userId: "buyer",
      planId: "founder",
      amountSats: 1000000,
    };
    const metadata = {
      smartflowPaymentId: "pay",
      smartflowUserId: "buyer",
      smartflowPlanId: "founder",
    };
    const invoice = {
      id: "inv",
      checkoutLink: "https://btcpay.example/i/inv",
      currency: "BTC",
      amount: "0.01000000",
      metadata,
    };
    fetchMock.mockResolvedValueOnce(
      response(200, JSON.stringify({ ...invoice, amount: "0.1" }))
    );
    await expect(btcpayCreateInvoice(terms)).rejects.toThrow(
      "Invalid response"
    );
    fetchMock.mockResolvedValueOnce(response(200, JSON.stringify(invoice)));
    fetchMock.mockResolvedValueOnce(
      response(
        200,
        JSON.stringify([
          { paymentMethodId: "BTC-CHAIN", currency: "BTC", due: "0.01000001" },
        ])
      )
    );
    await expect(btcpayCreateInvoice(terms)).rejects.toThrow(
      "differs from the reviewed price"
    );
  });

  it("requires the matching BTC invoice and full accounted on-chain settlement", async () => {
    const terms = {
      paymentId: "pay",
      userId: "buyer",
      planId: "founder",
      amountSats: 1000000,
    };
    const metadata = {
      smartflowPaymentId: "pay",
      smartflowUserId: "buyer",
      smartflowPlanId: "founder",
    };
    const invoice = {
      id: "inv",
      currency: "BTC",
      amount: "0.01000000",
      metadata,
      status: "Settled",
    };
    fetchMock.mockResolvedValueOnce(
      response(200, JSON.stringify({ ...invoice, id: "wrong" }))
    );
    await expect(btcpayGetInvoiceSnapshot("inv", terms)).rejects.toThrow(
      "different invoice terms"
    );
    for (const [value, status, expected] of [
      ["0.00999999", "Settled", 0],
      ["0.01", "Processing", 0],
      ["0.01", "Settled", 1],
    ]) {
      fetchMock.mockResolvedValueOnce(response(200, JSON.stringify(invoice)));
      fetchMock.mockResolvedValueOnce(
        response(
          200,
          JSON.stringify([
            {
              paymentMethodId: "BTC-CHAIN",
              currency: "BTC",
              paymentMethodPaid: value,
              payments: [{ value, status }],
            },
          ])
        )
      );
      expect(
        (await btcpayGetInvoiceSnapshot("inv", terms)).maxOnChainConfirmations
      ).toBe(expected);
    }
  });

  it("loads an invoice snapshot and preserves the provider status on failure", async () => {
    fetchMock.mockResolvedValueOnce(
      response(
        200,
        JSON.stringify({
          status: "Processing",
          payments: [{ paymentMethodId: "BTC-onchain", confirmations: 2 }],
        })
      )
    );
    await expect(btcpayGetInvoiceSnapshot("inv/1")).resolves.toEqual({
      invoiceStatus: "Processing",
      maxOnChainConfirmations: 2,
      hasOnChainPaymentStarted: true,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://btcpay.example/api/v1/stores/store/invoices/inv%2F1",
      {
        signal: expect.any(AbortSignal) as unknown,
        headers: {
          "Content-Type": "application/json",
          Authorization: "token key",
        },
      }
    );

    fetchMock.mockResolvedValueOnce(response(404, "missing", "Not Found"));
    const missing = await serviceError(() => btcpayGetInvoiceSnapshot("gone"));
    expect(missing.message).toBe("BTCPay invoice lookup failed");
    expect(missing.statusCode).toBe(404);
    expect(missing.context).toEqual({});

    fetchMock.mockResolvedValueOnce(response(200, "not-json"));
    await expect(btcpayGetInvoiceSnapshot("blank")).resolves.toEqual({
      invoiceStatus: "",
      maxOnChainConfirmations: 0,
      hasOnChainPaymentStarted: false,
    });
  });
});

describe("parseBtcpayInvoiceOnChainSnapshot", () => {
  it("returns an empty snapshot when payments are missing or not a list", () => {
    expect(parseBtcpayInvoiceOnChainSnapshot(null)).toEqual({
      invoiceStatus: "",
      maxOnChainConfirmations: 0,
      hasOnChainPaymentStarted: false,
    });
    expect(parseBtcpayInvoiceOnChainSnapshot("nope")).toEqual({
      invoiceStatus: "",
      maxOnChainConfirmations: 0,
      hasOnChainPaymentStarted: false,
    });
    expect(parseBtcpayInvoiceOnChainSnapshot({ status: "New" })).toEqual({
      invoiceStatus: "New",
      maxOnChainConfirmations: 0,
      hasOnChainPaymentStarted: false,
    });
    expect(
      parseBtcpayInvoiceOnChainSnapshot({ status: 1, payments: "nope" })
    ).toEqual({
      invoiceStatus: "",
      maxOnChainConfirmations: 0,
      hasOnChainPaymentStarted: false,
    });
  });

  it("keeps the highest on-chain confirmation and ignores other methods", () => {
    expect(
      parseBtcpayInvoiceOnChainSnapshot({
        status: "Settled",
        payments: [
          null,
          "skip",
          [],
          { paymentMethodId: "BTC-Lightning", confirmations: 9 },
          { paymentMethodId: "onchain", confirmations: 8 },
          {
            paymentMethodId: "",
            paymentMethod: "LTC_ONCHAIN",
            confirmations: 5,
          },
          { paymentMethodId: "BTC-onchain", confirmations: 2 },
          { paymentMethod: "btc-onchain", confirmations: "3" },
          { paymentMethodId: "BTC-ONCHAIN" },
        ],
      })
    ).toEqual({
      invoiceStatus: "Settled",
      maxOnChainConfirmations: 5,
      hasOnChainPaymentStarted: true,
    });
  });
});

describe("verifyBtcpayWebhookSignature", () => {
  const secret = "webhook-secret";
  const body = '{"invoiceId":"inv-1"}';
  const signature = createHmac("sha256", secret)
    .update(body, "utf8")
    .digest("hex");

  it("accepts a matching signature, including hex case and surrounding spaces", () => {
    expect(
      verifyBtcpayWebhookSignature(body, `sha256=${signature}`, secret)
    ).toBe(true);
    expect(
      verifyBtcpayWebhookSignature(
        body,
        `sha256=${signature.toUpperCase()}`,
        secret
      )
    ).toBe(true);
    expect(
      verifyBtcpayWebhookSignature(body, `sha256= ${signature} `, secret)
    ).toBe(true);
  });

  it("rejects a missing secret, a bad prefix, or a digest of the wrong length", () => {
    expect(verifyBtcpayWebhookSignature(body, null, secret)).toBe(false);
    expect(verifyBtcpayWebhookSignature(body, `sha256=${signature}`, "")).toBe(
      false
    );
    expect(
      verifyBtcpayWebhookSignature(body, ` sha256=${signature}`, secret)
    ).toBe(false);
    expect(verifyBtcpayWebhookSignature(body, "sha1=abcd", secret)).toBe(false);
    expect(verifyBtcpayWebhookSignature(body, "sha256=", secret)).toBe(false);
    expect(verifyBtcpayWebhookSignature(body, "sha256=abcd", secret)).toBe(
      false
    );
    expect(verifyBtcpayWebhookSignature(body, "sha256=zz", secret)).toBe(false);
    expect(
      verifyBtcpayWebhookSignature(`${body} `, `sha256=${signature}`, secret)
    ).toBe(false);
    expect(
      verifyBtcpayWebhookSignature(body, `sha256=${signature}`, "other-secret")
    ).toBe(false);
  });
});
