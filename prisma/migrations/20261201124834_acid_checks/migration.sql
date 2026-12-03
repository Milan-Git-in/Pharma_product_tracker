ALTER TABLE "AcidAccount"
  ADD CONSTRAINT "AcidAccount_balance_nonnegative" CHECK ("balance" >= 0);

ALTER TABLE "AcidTransfer"
  ADD CONSTRAINT "AcidTransfer_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "AcidTransfer_distinct_accounts" CHECK ("fromId" <> "toId");
