import { useEffect, useRef } from 'react';

/**
 * Relance `run` quand la recherche ou les filtres changent.
 * - Recherche : attend 300 ms sans frappe, sinon chaque lettre tapée lance une requête.
 * - Filtres : tout de suite. Plusieurs changements simultanés ne font qu'une requête.
 * @param filters valeurs des filtres jointes en une chaîne (comparaison simple et stable)
 */
export function useListFetch(run: () => void, search: string, filters: string): void {
  const latest = useRef(run);
  useEffect(() => { latest.current = run; });

  const previousSearch = useRef(search);
  useEffect(() => {
    const typing = previousSearch.current !== search;
    previousSearch.current = search;
    const timer = setTimeout(() => latest.current(), typing ? 300 : 0);
    return () => clearTimeout(timer);
  }, [search, filters]);
}
