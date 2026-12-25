import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import type { Facet, FacetCounts } from "../../../core/library/catalog";
import { useLanguage, useTranslation } from "../../../i18n";
import { categoryLabel } from "../../reading-log/categories";


/** What the library can be filtered by. */
export function useCatalog(enabled: boolean, onChanged: (batchId: string, count: number, warnings: string[]) => void) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const available = enabled && Boolean(window.api?.catalog);
  const { data: facets } = useQuery<FacetCounts>({
    queryKey: ["catalog", "facets"], queryFn: () => window.api.catalog.facets(), enabled: available,
  });

  const run = useCallback(async <T,>(task: () => Promise<T>): Promise<T | undefined> => {
    try {
      const result = await task();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["books"] }),
      ]);
      return result;
    } catch {
      toast.error(t("library:catalog.failed"));
      return undefined;
    }
  }, [queryClient, t]);

  return useMemo(() => ({
    available,
    facets,
    /** Runs a change of many books and offers to take it back. */
    change: async (task: () => ReturnType<typeof window.api.saveMetadata>) => {
      const result = await run(task);
      if (!result) return;
      const warnings = result.items.flatMap((item) => item.warnings);
      onChanged(result.batchId, result.items.length, warnings);
      return result;
    },
  }), [available, facets, onChanged, run]);
}
export type Catalog = ReturnType<typeof useCatalog>;

/** Names of facets and of their values, as the user reads them. */
export function useFacetLabels() {
  const { t } = useTranslation();
  const { locale } = useLanguage();
  return useMemo(() => {
    const languages = new Intl.DisplayNames([locale], { type: "language" });
    return {
      facet: (facet: Facet) => t(`library:catalog.facets.${facet}`),
      value: (facet: Facet, value: string) => {
        if (facet === "mainSubject") return categoryLabel(value, t);
        if (facet === "decade") return t("library:catalog.decade", { decade: value });
        if (facet !== "language") return value;
        try { return languages.of(value) ?? value; } catch { return value; }
      },
    };
  }, [locale, t]);
}
