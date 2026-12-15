-- F05-C0 R08: locally authorised print exceptions travel in the commerce journal.
ALTER TABLE "pos_commerce_inbox" DROP CONSTRAINT "pos_commerce_inbox_type_chk";
ALTER TABLE "pos_commerce_inbox" ADD CONSTRAINT "pos_commerce_inbox_type_chk"
  CHECK ("op_type" IN ('SALE','CASH_SESSION_OPEN','CASH_MOVEMENT','CASH_SESSION_CLOSE','REFUND','REFUND_RELEASE','PRINT_EXCEPTION'));
