"use client";

import React, { lazy, Suspense, useEffect, useState } from "react";
import { HashRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useSession } from "@/services/session";
import { titleForPath } from "@/config/route-titles";

// Auth & state pages stay eager — they are the gate every session passes through.
import LoginPage from "@/app/login/page";
import ChangePasswordPage from "@/app/change-password/page";
import SessionLockPage from "@/app/session-lock/page";
import NetworkFailurePage from "@/app/network-failure/page";

// Everything else is code-split per route so first paint only pays for the
// page actually being opened.
const ElectronicSignaturePage = lazy(() => import("@/app/electronic-signature/page"));
const InitiatorDashboardPage = lazy(() => import("@/views/InitiatorDashboardPage"));
const HodQaDashboardPage = lazy(() => import("@/app/dashboard/hod-qa/page"));
const BinderListPage = lazy(() => import("@/app/binders/page"));
const BinderFormPage = lazy(() => import("@/app/binders/new/page"));
const BinderDetailPage = lazy(() => import("@/app/binders/detail/page"));
const MovementDialogsPage = lazy(() => import("@/app/movements/page"));
const DeliveriesPage = lazy(() => import("@/views/DeliveriesPage"));
const AqlInspectionPage = lazy(() => import("@/views/AqlInspectionPage"));
const ColdRoomMapPage = lazy(() => import("@/app/cold-room-map/page"));
const ScanLookupPage = lazy(() => import("@/app/scan-lookup/page"));
const ReportsHubPage = lazy(() => import("@/app/reports/page"));
const BatchReportPrintPage = lazy(() => import("@/app/reports/batch-print/page"));
const InspectionRecordPrintPage = lazy(() => import("@/app/reports/inspection-record/page"));
const AuditTrailPage = lazy(() => import("@/app/audit-trail/page"));
const RecordAuditPage = lazy(() => import("@/app/audit/page"));
const UserManagementPage = lazy(() => import("@/app/admin/users/page"));
const GroupsAccessPage = lazy(() => import("@/app/admin/groups/page"));
const MastersPage = lazy(() => import("@/app/admin/masters/page"));
const BarcodeDesignerPage = lazy(() => import("@/app/admin/barcode-designer/page"));
const WorkflowStagesPage = lazy(() => import("@/app/admin/workflow/stages/page"));
const WorkflowHoldRulesPage = lazy(() => import("@/app/admin/workflow/hold-time-rules/page"));
const WorkflowRoutingPage = lazy(() => import("@/app/admin/workflow/signature-routing/page"));
const WorkflowDesignerPage = lazy(() => import("@/app/admin/workflow/designer/page"));
const SystemStatusPage = lazy(() => import("@/app/admin/system-status/page"));
const DevSelfTestPage = lazy(() => import("@/views/DevSelfTestPage"));

const PUBLIC_PATHS = ["/login"];

const HashTitleSync: React.FC = () => {
  const location = useLocation();
  useEffect(() => {
    document.title = titleForPath(location.pathname);
  }, [location.pathname]);
  return null;
};

const RouteFallback: React.FC = () => (
  <div className="min-h-[60vh] flex items-center justify-center font-mono text-xs text-outline">
    Loading…
  </div>
);

const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser, ready } = useSession();
  const location = useLocation();

  if (!ready) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center font-mono text-xs text-outline">
        Restoring signed-in operator...
      </div>
    );
  }

  if (!currentUser && !PUBLIC_PATHS.includes(location.pathname)) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
};

export const HashRouterApp: React.FC = () => {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center font-mono text-xs text-outline">
        Initializing PTS Architecture...
      </div>
    );
  }

  return (
    <HashRouter>
      <HashTitleSync />
      <AuthGate>
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        {/* Operations */}
        <Route path="/" element={<InitiatorDashboardPage />} />
        <Route path="/dashboard/initiator" element={<InitiatorDashboardPage />} />
        <Route path="/binders" element={<BinderListPage />} />
        <Route path="/binders/new" element={<BinderFormPage />} />
        <Route path="/binders/detail" element={<BinderDetailPage />} />
        <Route path="/binders/:id" element={<BinderDetailPage />} />
        <Route path="/cold-room-map" element={<ColdRoomMapPage />} />
        <Route path="/scan-lookup" element={<ScanLookupPage />} />
        <Route path="/movements" element={<MovementDialogsPage />} />
        <Route path="/deliveries" element={<DeliveriesPage />} />

        {/* Review & Quality */}
        <Route path="/aql-inspection" element={<AqlInspectionPage />} />
        <Route path="/dashboard/hod-qa" element={<HodQaDashboardPage />} />
        <Route path="/reports" element={<ReportsHubPage />} />
        <Route path="/reports/batch-print" element={<BatchReportPrintPage />} />
        <Route path="/reports/inspection-record" element={<InspectionRecordPrintPage />} />
        <Route path="/audit-trail" element={<AuditTrailPage />} />
        <Route path="/audit" element={<RecordAuditPage />} />

        {/* Administration */}
        <Route path="/admin/users" element={<UserManagementPage />} />
        <Route path="/admin/groups" element={<GroupsAccessPage />} />
        <Route path="/admin/masters" element={<MastersPage />} />
        <Route path="/admin/barcode-designer" element={<BarcodeDesignerPage />} />
        <Route path="/admin/workflow/stages" element={<WorkflowStagesPage />} />
        <Route path="/admin/workflow/hold-time-rules" element={<WorkflowHoldRulesPage />} />
        <Route path="/admin/workflow/signature-routing" element={<WorkflowRoutingPage />} />
        <Route path="/admin/workflow/designer" element={<WorkflowDesignerPage />} />
        <Route path="/admin/system-status" element={<SystemStatusPage />} />

        {/* Security & States */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/change-password" element={<ChangePasswordPage />} />
        <Route path="/session-lock" element={<SessionLockPage />} />
        <Route path="/electronic-signature" element={<ElectronicSignaturePage />} />
        <Route path="/network-failure" element={<NetworkFailurePage />} />

        {/* Diagnostics & Dev */}
        <Route path="/dev/selftest" element={<DevSelfTestPage />} />

        {/* Catch-all redirect */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      </AuthGate>
    </HashRouter>
  );
};

export default HashRouterApp;
