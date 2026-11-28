"use client";

import { OutbreakSelectorBase } from "./OutbreakSelectorBase";

interface OutbreakSelectorProps {
  onSelect: (outbreakId: string) => void;
  defaultValue?: string;
}

export default function OutbreakSelector({ onSelect, defaultValue }: OutbreakSelectorProps) {
  return (
    <OutbreakSelectorBase
      endpoint="/api/public/outbreaks"
      onSelect={onSelect}
      defaultValue={defaultValue}
      label="Outbreak (প্রাদুর্ভাব)"
      wrapperClassName="relative group"
      hideWhenEmpty
      loadingFallback={<div className="h-10 w-full animate-pulse bg-white/5 rounded-lg" />}
    />
  );
}
