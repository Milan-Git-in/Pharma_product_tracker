SET lock_timeout = '5s';
ALTER TYPE "TrayInspectionStatus" ADD VALUE 'PARTIALLY_INSPECTED';
RESET lock_timeout;
