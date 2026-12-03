"use client";

import AppLayout from "@/components/layout/AppLayout";
import ProductMovementConsole from "@/components/movements/ProductMovementConsole";

export default function MovementsPage() {
  return (
    <AppLayout screenCode="S09">
      <div className="mb-4">
        <h1 className="text-2xl font-bold text-on-surface">Tray &amp; Crate Movement</h1>
        <p className="mt-1 text-sm text-on-surface-variant">
          Scan a tray to move it to another workflow phase, or scan a crate to manage its contents and storage location.
        </p>
      </div>
      <ProductMovementConsole />
    </AppLayout>
  );
}
