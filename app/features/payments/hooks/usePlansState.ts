import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";

import {
  clearBtcpayConfirmationWatch,
  clearBtcpayConfirmationWatchIfMatches,
  readBtcpayConfirmationWatch,
  writeBtcpayConfirmationWatch,
} from "~/features/payments/btcpay-confirmation-watch-storage";
import type { InvoiceCheckoutKind } from "~/features/payments/types";

import {
  PAYMENT_POLL_BTCPAY_INTERVAL_MS,
  PAYMENT_POLL_BTCPAY_MAX_MS,
  PAYMENT_POLL_DEFAULT_INTERVAL_MS,
  PAYMENT_POLL_DEFAULT_MAX_MS,
  type PaymentStatusPayload,
  usePaymentPolling,
} from "./usePaymentPolling";

interface InvoiceData {
  invoice: string;
  paymentHash: string;
  amount: number;
  amountUsd?: number | null;
  paymentId: string;
  expiresAt: string;
  planName: string;
  planId: string;
  contextLabel: string;
  checkoutKind: InvoiceCheckoutKind;
}

interface ActionData {
  success?: boolean;
  paid?: boolean;
  invoice?: string;
  paymentHash?: string;
  amount?: number;
  paymentId?: string;
  expiresAt?: string;
  planName?: string;
  planId?: string;
  checkoutKind?: InvoiceCheckoutKind;
  error?: string;
}

interface UsePlansStateProps {
  user: { id: string; isEnabled: boolean } | null;
  actionData: ActionData | null;
  initialPlanId?: string;
}

/**
 * Custom hook for managing plans page state and operations
 */
export function usePlansState({
  user,
  actionData,
  initialPlanId,
}: UsePlansStateProps) {
  const navigate = useNavigate();
  const [showInvoice, setShowInvoice] = useState(false);
  const [showCheckout, setShowCheckout] = useState(Boolean(initialPlanId));
  const [invoiceData, setInvoiceData] = useState<InvoiceData | null>(null);
  const [paymentComplete, setPaymentComplete] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<string | null>(
    initialPlanId ?? null
  );
  const [timeRemaining, setTimeRemaining] = useState<number>(0);
  const processedPaymentIdRef = useRef<string | null>(null);
  const [btcpayAwaitingConfirmations, setBtcpayAwaitingConfirmations] =
    useState(false);
  const invoiceDataRef = useRef<InvoiceData | null>(null);

  useEffect(() => {
    invoiceDataRef.current = invoiceData;
  }, [invoiceData]);

  const handlePaymentComplete = useCallback(() => {
    const pid = invoiceDataRef.current?.paymentId;
    if (pid) {
      clearBtcpayConfirmationWatchIfMatches(pid);
    }
    setBtcpayAwaitingConfirmations(false);
    setPaymentComplete(true);
    setShowInvoice(false);
  }, []);

  const onPaymentStatusPayload = useCallback((p: PaymentStatusPayload) => {
    if (p.paid) {
      setBtcpayAwaitingConfirmations(false);
      return;
    }
    if (p.btcpayAwaitingConfirmations === true) {
      setBtcpayAwaitingConfirmations(true);
      return;
    }
    if (p.status === "EXPIRED") {
      setBtcpayAwaitingConfirmations(false);
    }
  }, []);

  const isBtcpayCheckout = invoiceData?.checkoutKind === "btcpay";
  const { isPolling, startPaymentPolling, checkPaymentStatusNow } =
    usePaymentPolling({
      paymentId: invoiceData?.paymentId ?? null,
      onPaymentComplete: handlePaymentComplete,
      maxPollingDurationMs: isBtcpayCheckout
        ? PAYMENT_POLL_BTCPAY_MAX_MS
        : PAYMENT_POLL_DEFAULT_MAX_MS,
      pollingIntervalMs: isBtcpayCheckout
        ? PAYMENT_POLL_BTCPAY_INTERVAL_MS
        : PAYMENT_POLL_DEFAULT_INTERVAL_MS,
      onPaymentStatusPayload,
    });

  // Store startPaymentPolling in a ref to avoid dependency issues
  const startPaymentPollingRef = useRef(startPaymentPolling);
  useEffect(() => {
    startPaymentPollingRef.current = startPaymentPolling;
  }, [startPaymentPolling]);

  // Handle action data (invoice creation or payment status)
  useEffect(() => {
    if (actionData?.success) {
      // Handle paid plan payment completion
      if (actionData.paid) {
        // Defer to avoid cascading renders
        setTimeout(() => {
          setPaymentComplete(true);
          setShowInvoice(false);
        }, 0);
        processedPaymentIdRef.current = null;
        setTimeout(() => {
          void navigate("/dashboard", { replace: true });
        }, 2000);
        return;
      }

      // Handle paid plan invoice creation
      if (actionData.invoice && actionData.invoice !== "free_plan") {
        // Convert ActionData to InvoiceData (all required fields must be present)
        if (
          actionData.paymentHash &&
          actionData.amount !== undefined &&
          actionData.paymentId &&
          actionData.expiresAt &&
          actionData.planName &&
          actionData.planId
        ) {
          // Only process if we haven't already processed this paymentId
          if (processedPaymentIdRef.current === actionData.paymentId) {
            return;
          }

          processedPaymentIdRef.current = actionData.paymentId;

          const expiresAt = actionData.expiresAt;
          const invoice: InvoiceData = {
            invoice: actionData.invoice,
            paymentHash: actionData.paymentHash,
            amount: actionData.amount,
            paymentId: actionData.paymentId,
            expiresAt: expiresAt,
            planName: actionData.planName,
            planId: actionData.planId,
            contextLabel: `Selected plan: ${actionData.planName}`,
            checkoutKind: actionData.checkoutKind ?? "lightning",
          };
          // Defer to avoid cascading renders
          setTimeout(() => {
            const w = readBtcpayConfirmationWatch();
            if (w && w.paymentId !== invoice.paymentId) {
              clearBtcpayConfirmationWatch();
            }
            setBtcpayAwaitingConfirmations(false);
            setInvoiceData(invoice);
            setShowInvoice(true);
            // Set initial time remaining
            if (expiresAt) {
              setTimeRemaining(new Date(expiresAt).getTime() - Date.now());
            }
          }, 0);
        }
      }
    }
  }, [actionData, navigate]);

  /** Cleared when invoice UI closes or expires so a new payment can poll. */
  const lastPolledPaymentIdRef = useRef<string | null>(null);
  useEffect(() => {
    // Start polling when we have invoice data and haven't polled this payment yet
    if (
      invoiceData?.paymentId &&
      lastPolledPaymentIdRef.current !== invoiceData.paymentId
    ) {
      lastPolledPaymentIdRef.current = invoiceData.paymentId;
      startPaymentPollingRef.current(invoiceData.paymentId);
    }
  }, [invoiceData?.paymentId]);

  // Countdown timer effect
  useEffect(() => {
    if (showInvoice && invoiceData) {
      const timer = setInterval(() => {
        const remaining =
          new Date(invoiceData.expiresAt).getTime() - Date.now();
        setTimeRemaining(Math.max(0, remaining));

        if (remaining <= 0) {
          clearInterval(timer);
          setShowInvoice(false);
          setInvoiceData(null);
          processedPaymentIdRef.current = null;
          lastPolledPaymentIdRef.current = null;
        }
      }, 1000);

      return () => clearInterval(timer);
    }
  }, [showInvoice, invoiceData]);

  // Function to handle plan selection
  const handlePlanSelection = (
    event: React.MouseEvent<HTMLButtonElement>,
    planId: string
  ) => {
    if (!user) {
      // Prevent form submission and redirect to login if not authenticated
      event.preventDefault();
      void navigate("/login", { replace: true });
      return false;
    }
    setSelectedPlan(planId);
    return true;
  };

  // Function to copy invoice to clipboard
  const copyToClipboard = (text: string) => {
    void navigator.clipboard.writeText(text);
  };

  const handleCloseModal = useCallback(() => {
    const data = invoiceDataRef.current;
    if (
      data?.checkoutKind === "btcpay" &&
      btcpayAwaitingConfirmations &&
      data.paymentId
    ) {
      writeBtcpayConfirmationWatch({
        paymentId: data.paymentId,
        expiresAt: data.expiresAt,
      });
    }
    setBtcpayAwaitingConfirmations(false);
    setShowInvoice(false);
    setInvoiceData(null);
    processedPaymentIdRef.current = null;
    lastPolledPaymentIdRef.current = null;
  }, [btcpayAwaitingConfirmations]);

  const resumeInvoice = useCallback((invoice: InvoiceData) => {
    setInvoiceData(invoice);
    setShowInvoice(true);
    setTimeRemaining(
      Math.max(0, new Date(invoice.expiresAt).getTime() - Date.now())
    );
  }, []);

  /** Call when checkout selections change so a new submit can be processed if actionData is reused. */
  const resetPaymentActionGuard = useCallback(() => {
    processedPaymentIdRef.current = null;
  }, []);

  const handleOpenCheckout = useCallback(
    (planId: string) => {
      if (!user) {
        void navigate("/login", { replace: true });
        return;
      }
      setSelectedPlan(planId);
      setShowCheckout(true);
    },
    [navigate, user]
  );

  const handleCloseCheckout = useCallback(() => {
    setShowCheckout(false);
  }, []);

  return {
    showInvoice,
    showCheckout,
    invoiceData,
    paymentComplete,
    selectedPlan,
    timeRemaining,
    isPolling,
    btcpayAwaitingConfirmations,
    setSelectedPlan,
    handlePlanSelection,
    handleOpenCheckout,
    handleCloseCheckout,
    copyToClipboard,
    checkPaymentStatusNow,
    handleCloseModal,
    resetPaymentActionGuard,
    resumeInvoice,
  };
}
