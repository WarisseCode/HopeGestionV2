// Graduations courtes, négatifs compris : en entier, un montant en millions était coupé sur la gauche
export const axeCourt = (v: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(Math.abs(v) >= 1e6 ? v / 1e6 : v / 1e3)
    + (v === 0 ? '' : Math.abs(v) >= 1e6 ? ' M' : ' k');

