// Calcul d'un prêt à mensualités constantes (méthode habituelle des banques).
//
// Seul endroit où ce calcul est fait : la création du prêt et l'annulation d'une clôture en dépendent.
//   taux du mois = taux annuel / 12
//   mensualité   = montant × taux ÷ (1 − (1 + taux)^−durée)      (montant ÷ durée si le taux est nul)
//   intérêts     = reste à rembourser × taux du mois ; le reste de la mensualité rembourse le capital

export interface LigneAmortissement { total: number; capital: number; interets: number; reste: number }

const centimes = (n: number) => Math.round(n * 100) / 100;

export function mensualite(montant: number, tauxAnnuel: number, mois: number): number {
    const t = tauxAnnuel / 1200;
    return centimes(t === 0 ? montant / mois : (montant * t) / (1 - Math.pow(1 + t, -mois)));
}

export function tableauAmortissement(montant: number, tauxAnnuel: number, mois: number): LigneAmortissement[] {
    const fixe = mensualite(montant, tauxAnnuel, mois);
    const lignes: LigneAmortissement[] = [];
    let reste = montant;
    for (let i = 1; i <= mois; i++) {
        const interets = centimes((reste * tauxAnnuel) / 1200);
        // La dernière échéance solde exactement le prêt : elle absorbe les arrondis des précédentes.
        const capital = i === mois ? reste : centimes(fixe - interets);
        reste = centimes(reste - capital);
        lignes.push({ total: centimes(capital + interets), capital, interets, reste });
    }
    return lignes;
}
