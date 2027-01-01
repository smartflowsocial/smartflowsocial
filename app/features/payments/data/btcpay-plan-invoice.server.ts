import {
  btcpayCreateInvoice,
  isBtcpayConfigured,
} from "~/features/payments/btcpay.server";
import type { InvoiceResponse } from "~/features/payments/types";
import { ExternalServiceError } from "~/lib/errors";

export async function createBtcpayPlanInvoice(params: {
  planId: string;
  userId: string;
  paymentId: string;
  amountSats: number;
  planName: string;
}): Promise<InvoiceResponse & { btcpayInvoiceId: string }> {
  if (!isBtcpayConfigured()) {
    throw new ExternalServiceError(
      "Bitcoin on-chain checkout is unavailable.",
      503,
      {}
    );
  }

  const btcpay = await btcpayCreateInvoice(params);
  const expiresAt =
    typeof btcpay.expirationTime === "number" && btcpay.expirationTime > 0
      ? new Date(btcpay.expirationTime * 1000)
      : new Date(Date.now() + 60 * 60 * 1000);

  return {
    invoice: btcpay.checkoutLink,
    paymentHash: `btcpay:${btcpay.id}`,
    btcpayInvoiceId: btcpay.id,
    amount: params.amountSats,
    expiresAt,
    paymentId: params.paymentId,
    planName: params.planName,
    planId: params.planId,
    checkoutKind: "btcpay",
  };
}
