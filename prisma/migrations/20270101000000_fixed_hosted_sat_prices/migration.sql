BEGIN;

ALTER TABLE "Plan" ALTER COLUMN "price" DROP NOT NULL;
ALTER TABLE "PlanPrice" ALTER COLUMN "priceUsd" DROP NOT NULL;
ALTER TABLE "PlanPrice" ADD COLUMN "priceSats" INTEGER CHECK ("priceSats" > 0);
ALTER TABLE "Subscription" ALTER COLUMN "currentPeriodStart" DROP NOT NULL,
  ALTER COLUMN "currentPeriodEnd" DROP NOT NULL;
ALTER TABLE "Subscription" ADD COLUMN "renewalPriceSats" INTEGER CHECK ("renewalPriceSats" > 0);
ALTER TABLE "Payment" ADD COLUMN "fixedPrice" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "renewalPeriodEnd" TIMESTAMP(3),
  ADD COLUMN "walletChargeStartedAt" TIMESTAMP(3),
  ADD COLUMN "nwcAuthorizationVersion" INTEGER;
ALTER TABLE "User" ADD COLUMN "nwcAuthorizationVersion" INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX "Payment_userId_renewalPeriodEnd_key" ON "Payment"("userId", "renewalPeriodEnd");
CREATE UNIQUE INDEX "Payment_fixed_subscription_hash_key" ON "Payment"("paymentHash")
WHERE "fixedPrice" AND "purpose" = 'SUBSCRIPTION';


WITH amounts(plan, one, three, six, twelve) AS (
  VALUES ('starter', 5000, 15000, 30000, 50000),
         ('creator', 10000, 30000, 60000, 100000),
         ('pro', 25000, 75000, 150000, 250000)
),
prices AS (
  SELECT plan, cadence, months, method, sats
  FROM amounts CROSS JOIN LATERAL (VALUES
    ('monthly', 1, 'lightning_one_time', one),
    ('monthly', 3, 'lightning_one_time', three),
    ('monthly', 6, 'lightning_one_time', six),
    ('yearly', 12, 'lightning_one_time', twelve),
    ('monthly', 1, 'nwc_auto_renew', one),
    ('yearly', 12, 'nwc_auto_renew', twelve),
    ('yearly', 12, 'btc_btcpay_onchain', twelve)
  ) AS offer(cadence, months, method, sats)
  UNION ALL VALUES
    ('founder', 'yearly', 12, 'lightning_one_time', 1000000),
    ('founder', 'yearly', 12, 'btc_btcpay_onchain', 1000000)
)
INSERT INTO "PlanPrice" (id, "planId", "billingCadence", "accessDurationMonths", "paymentMethod", "priceSats", "updatedAt")
SELECT md5(plan || ':' || cadence || ':' || months || ':' || method),
       plan, cadence::"BillingCadence", months, method::"BillingPaymentMethod", sats, now()
FROM prices JOIN "Plan" ON "Plan".id = prices.plan
ON CONFLICT ("planId", "billingCadence", "accessDurationMonths", "paymentMethod")
DO UPDATE SET "priceSats" = EXCLUDED."priceSats";

-- Older migration-only installs can have the commercial Founder tier without
-- the lifetime entitlement flag that a development seed supplied.
UPDATE "Plan" SET "enableLifetimeAccess" = true, "founderSeatCap" = 21
WHERE id = 'founder';

UPDATE "Subscription" SET "renewalMode" = 'manual' WHERE "renewalMode" = 'auto_renew';

-- Old app and worker images cannot persist a new payable subscription invoice.
-- Legacy invoice updates and all campaign payments retain their existing rules.
CREATE FUNCTION guard_subscription_sat_cutover() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."purpose" = 'SUBSCRIPTION' AND NEW."amount" > 0
     AND (NOT NEW."fixedPrice" OR NEW."amountUsd" IS NOT NULL) THEN
    RAISE EXCEPTION 'Paid subscription invoices require fixed sat pricing';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Payment_fixed_subscription_price"
  BEFORE INSERT ON "Payment" FOR EACH ROW EXECUTE FUNCTION guard_subscription_sat_cutover();

-- Legacy settlement paths may still update a subscription while old invoices
-- drain. Never let them recreate the pre-cutover automatic renewal state.
CREATE FUNCTION guard_subscription_renewal_consent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."renewalMode" = 'auto_renew' THEN
    NEW."renewalMode" := 'manual';
    NEW."renewalPriceSats" := NULL;
  END IF;
  IF NEW."renewalMode" = 'fixed_auto_renew'
     AND (NEW."renewalPriceSats" IS NULL OR NEW."paymentMethod" <> 'nwc_auto_renew') THEN
    RAISE EXCEPTION 'Fixed renewal requires accepted wallet terms';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Subscription_fixed_renewal_consent"
  BEFORE INSERT OR UPDATE ON "Subscription" FOR EACH ROW EXECUTE FUNCTION guard_subscription_renewal_consent();

-- Replacing or disconnecting a wallet revokes approval associated with it.
CREATE FUNCTION revoke_changed_subscription_wallet() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."encryptedNwc" IS DISTINCT FROM NEW."encryptedNwc"
     OR (OLD."nwcEnabled" AND NOT NEW."nwcEnabled") THEN
    NEW."nwcAuthorizationVersion" := OLD."nwcAuthorizationVersion" + 1;
    UPDATE "Subscription" SET "renewalMode" = 'manual', "renewalPriceSats" = NULL
    WHERE "userId" = NEW.id AND "renewalMode" = 'fixed_auto_renew';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "User_revoke_changed_subscription_wallet"
  BEFORE UPDATE OF "encryptedNwc", "nwcEnabled" ON "User"
  FOR EACH ROW EXECUTE FUNCTION revoke_changed_subscription_wallet();

COMMIT;
