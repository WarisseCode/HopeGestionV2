// Règle unique du taux d'occupation : quels lots comptent dans le parc à louer.
//
// Un lot à la corbeille n'existe plus pour l'agence, un lot vendu n'est plus à louer. Le tableau de
// bord et les rapports comptaient chacun à leur façon et affichaient des taux différents.
// `alias` : nom de la table lots dans la requête, jamais une saisie.
export const lotLouable = (alias = 'lots'): string =>
    `${alias}.deleted_at IS NULL AND ${alias}.statut IS DISTINCT FROM 'vendu'`;
