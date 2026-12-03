SET lock_timeout = '5s';
ALTER TYPE "BarcodeFormatEntity" ADD VALUE IF NOT EXISTS 'TRAY';
RESET lock_timeout;
