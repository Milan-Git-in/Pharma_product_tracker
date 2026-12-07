export const ROUTE_TITLES: Record<string, string> = {
  "/": "Initiator Dashboard",
  "/dashboard/initiator": "Initiator Dashboard",
  "/dashboard/hod-qa": "HOD & QA Dashboard",
  "/binders": "Batches",
  "/binders/new": "New Batch",
  "/binders/detail": "Batch Detail",
  "/cold-room-map": "Cold Room Map",
  "/scan-lookup": "Scan & Trace",
  "/movements": "Tray & Crate Movement",
  "/deliveries": "Deliveries",
  "/aql-inspection": "AQL Inspection",
  "/reports": "Reports Hub",
  "/reports/batch-print": "Batch Report Print",
  "/reports/inspection-record": "Inspection Record",
  "/audit-trail": "Audit Trail",
  "/audit": "Record Audit",
  "/admin/users": "User Management",
  "/admin/groups": "Groups & Access",
  "/admin/masters": "Masters Catalog",
  "/admin/barcode-designer": "Barcode Designer",
  "/admin/workflow/stages": "Workflow Stages",
  "/admin/workflow/hold-time-rules": "Hold-Time Rules",
  "/admin/workflow/signature-routing": "Signature Routing",
  "/admin/workflow/designer": "Workflow Designer",
  "/admin/system-status": "System Status",
  "/login": "Sign In",
  "/change-password": "Change Password",
  "/session-lock": "Session Locked",
  "/electronic-signature": "Electronic Signature",
  "/network-failure": "Connection Problem",
  "/dev/selftest": "Dev Self-Test",
};

export const APP_TITLE = "Product Tracking System (PTS) - Biopharma";
export const BRAND_SUFFIX = "PTS Biopharma";

export function titleForPath(pathname: string): string {
  const exact = ROUTE_TITLES[pathname];
  if (exact) return `${exact} | ${BRAND_SUFFIX}`;
  if (pathname.startsWith("/binders/")) return `Batch Detail | ${BRAND_SUFFIX}`;
  return APP_TITLE;
}
