INSERT INTO "GroupPermission" ("groupId", "permission")
SELECT id, 'binder.view'
FROM "AppGroup"
WHERE id = 'group-admin'
  AND role = 'ADMIN'
ON CONFLICT ("groupId", "permission") DO NOTHING;
