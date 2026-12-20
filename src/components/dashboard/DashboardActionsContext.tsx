"use client";

import React, { createContext, useContext, useState } from "react";

export interface DashboardDrawerActions {
  publicationStatus?: "VERIFIED" | "PENDING";
  outbreakTitle?: string;
  loading?: boolean;
  exporting?: boolean;
  onExportExcel?: () => void;
  onExportPDF?: () => void;
  onRefresh?: () => void;
}

interface DashboardActionsContextValue {
  actions: DashboardDrawerActions | null;
  setActions: (actions: DashboardDrawerActions | null) => void;
}

const DashboardActionsContext = createContext<DashboardActionsContextValue>({
  actions: null,
  setActions: () => {},
});

export function DashboardActionsProvider({ children }: { children: React.ReactNode }) {
  const [actions, setActions] = useState<DashboardDrawerActions | null>(null);
  return (
    <DashboardActionsContext.Provider value={{ actions, setActions }}>
      {children}
    </DashboardActionsContext.Provider>
  );
}

export function useDashboardActions() {
  return useContext(DashboardActionsContext);
}
