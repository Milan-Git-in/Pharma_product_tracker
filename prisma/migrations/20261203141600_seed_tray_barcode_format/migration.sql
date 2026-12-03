BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO "BarcodeFormat" (
    "id",
    "entity",
    "symbology",
    "separator",
    "seqStart",
    "checkDigit"
)
VALUES ('fmt-tray', 'TRAY', 'CODE128', '-', 1, false)
ON CONFLICT ("entity") DO NOTHING;

INSERT INTO "BarcodeFormatSegment" ("formatId", "order", "type", "value", "pad")
VALUES
    ('fmt-tray', 0, 'LITERAL', 'T', NULL),
    ('fmt-tray', 1, 'YEAR2', NULL, NULL),
    ('fmt-tray', 2, 'SEQ', NULL, 5)
ON CONFLICT ("formatId", "order") DO NOTHING;

COMMIT;
