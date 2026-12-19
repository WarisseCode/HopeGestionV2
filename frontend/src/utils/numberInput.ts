// frontend/src/utils/numberInput.ts
//
// Lecture d'un champ numérique saisi au clavier (champ texte, pas `type="number"`).
//
// Pourquoi pas `type="number"` : le navigateur y ajoute des flèches d'incrément, et la valeur
// lue est '' dès qu'on tape une lettre. Le formulaire la remplaçait alors aussitôt par 0, si
// bien que le champ ne pouvait jamais être vidé. Ici le texte saisi est gardé tel quel
// (vide autorisé) et une erreur claire est renvoyée si ce n'est pas un nombre.

export interface NumberRule {
  /** Accepte une partie décimale (« 120,5 » ou « 120.5 », deux chiffres au plus). */
  decimal?: boolean;
  /** Valeur maximale acceptée. */
  max?: number;
}

export interface ParsedNumber {
  /** null si le champ est vide ou invalide. */
  value: number | null;
  /** Message d'erreur à afficher, '' si la saisie est correcte (ou vide). */
  error: string;
}

const ESPACES = /[\s\u00A0\u202F]/g;

export const parseNumberInput = (raw: string | null | undefined, rule: NumberRule = {}): ParsedNumber => {
  const text = String(raw ?? '').replace(ESPACES, '');
  if (text === '') return { value: null, error: '' };

  const valid = rule.decimal ? /^\d+([.,]\d{1,2})?$/.test(text) : /^\d+$/.test(text);
  if (!valid) {
    return {
      value: null,
      error: rule.decimal
        ? 'Saisissez un nombre, sans lettres ni symboles (ex : 120 ou 120,5)'
        : 'Saisissez un nombre entier, sans lettres ni symboles (ex : 3)',
    };
  }

  const value = Number(text.replace(',', '.'));
  if (rule.max !== undefined && value > rule.max) {
    return { value: null, error: `Valeur trop grande (${rule.max.toLocaleString('fr-FR')} au maximum)` };
  }
  return { value, error: '' };
};

/** Nombre stocké → texte du champ ('' si non renseigné). */
export const numberToDraft = (value: number | string | null | undefined): string =>
  value === null || value === undefined || value === '' || !Number.isFinite(Number(value))
    ? ''
    : String(Number(value));
