"use client";

import { Loader2 } from "lucide-react";
import { OutbreakSelectorBase } from "./OutbreakSelectorBase";

interface AdminOutbreakSelectorProps {
  onSelect: (outbreakId: string) => void;
  defaultValue?: string;
}

export default function AdminOutbreakSelector({ onSelect, defaultValue }: AdminOutbreakSelectorProps) {
  return (
    <OutbreakSelectorBase
      endpoint="/api/outbreaks"
      onSelect={onSelect}
      defaultValue={defaultValue}
      wrapperClassName="group z-99999"
      loadingFallback={
        <div className="h-12 w-full animate-pulse bg-slate-50 border border-slate-100 rounded-2xl flex items-center justify-center">
          <Loader2 className="w-4 h-4 text-slate-300 animate-spin" />
        </div>
      }
    />
  );
}
