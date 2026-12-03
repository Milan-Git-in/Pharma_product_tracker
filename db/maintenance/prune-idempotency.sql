WITH expired AS (
  SELECT "key"
  FROM "IdempotencyKey"
  WHERE "expiresAt" <= now()
  ORDER BY "expiresAt"
  LIMIT 5000
  FOR UPDATE SKIP LOCKED
),
deleted AS (
  DELETE FROM "IdempotencyKey" AS idempotency
  USING expired
  WHERE idempotency."key" = expired."key"
  RETURNING 1
)
SELECT count(*) FROM deleted;
