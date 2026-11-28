"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Activity } from "lucide-react";
import { SearchableSelect } from "./SearchableSelect";

interface OutbreakOption {
  id: string;
  name: string;
}

interface OutbreakSelectorBaseProps {
  endpoint: string;
  onSelect: (outbreakId: string) => void;
  defaultValue?: string;
  label?: string;
  wrapperClassName?: string;
  loadingFallback: ReactNode;
  hideWhenEmpty?: boolean;
}

export function OutbreakSelectorBase({
  endpoint,
  onSelect,
  defaultValue,
  label,
  wrapperClassName,
  loadingFallback,
  hideWhenEmpty = false,
}: OutbreakSelectorBaseProps) {
  const [outbreaks, setOutbreaks] = useState<OutbreakOption[]>([]);
  const [selectedId, setSelectedId] = useState(defaultValue || "");
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function fetchOutbreaks() {
      try {
        const res = await fetch(endpoint);
        if (res.ok) {
          const data: OutbreakOption[] = await res.json();
          setOutbreaks(data);

          if (!selectedId && data.length > 0) {
            setSelectedId(data[0].id);
            onSelect(data[0].id);
          }
        }
      } catch (err) {
        console.error("Failed to fetch outbreaks:", err);
      } finally {
        setIsLoading(false);
      }
    }
    fetchOutbreaks();
  }, [endpoint]);

  if (isLoading) {
    return <>{loadingFallback}</>;
  }

  if (hideWhenEmpty && outbreaks.length === 0) {
    return null;
  }

  return (
    <div className={wrapperClassName}>
      <SearchableSelect
        label={label}
        placeholder="Select Outbreak Context"
        options={outbreaks.map((o) => ({ value: o.id, label: o.name }))}
        value={selectedId}
        onChange={setSelectedId}
        icon={Activity}
      />
    </div>
  );
}
