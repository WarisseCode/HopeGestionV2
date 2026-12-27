/** « 27 déc. 2026 à 14:05 », dans le fuseau de la personne qui consulte. */
export const formatDateHeure = (iso: string): string => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
};
