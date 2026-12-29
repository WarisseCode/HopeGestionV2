// Catégorie d'une dépense : liste du système, plus celles de l'agence, ajoutées ou retirées sur place.
import React, { useId, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { financeApi, type ExpenseCategory } from '../../api/financeApi';

const NOUVELLE = '__nouvelle__';

interface Props {
  categories: ExpenseCategory[];
  valeur: string;
  onChoisir: (nom: string) => void;
  onListe: React.Dispatch<React.SetStateAction<ExpenseCategory[]>>;
}

const ChampCategorie: React.FC<Props> = ({ categories, valeur, onChoisir, onListe }) => {
  const id = useId();
  const [ajout, setAjout] = useState(false);
  const [gestion, setGestion] = useState(false);
  const [nom, setNom] = useState('');
  const [deductible, setDeductible] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const perso = categories.filter(c => c.perso), systeme = categories.filter(c => !c.perso);

  const ajouter = async () => {
    if (envoi) return;
    if (nom.trim().length < 2) { toast.error('Donnez un nom à la catégorie.'); return; }
    setEnvoi(true);
    try {
      const c = await financeApi.createExpenseCategory(nom, deductible);
      onListe(l => [...l, c].sort((a, b) => a.name.localeCompare(b.name, 'fr')));
      onChoisir(c.name);
      setAjout(false); setNom(''); setDeductible(false);
      toast.success('Catégorie ajoutée');
    } catch (e) { toast.error((e as Error)?.message || "La catégorie n'a pas pu être ajoutée."); }
    finally { setEnvoi(false); }
  };

  const supprimer = async (c: ExpenseCategory) => {
    if (!confirm(`Retirer « ${c.name} » de la liste ? Les dépenses déjà enregistrées gardent cette catégorie.`)) return;
    try {
      await financeApi.deleteExpenseCategory(c.id);
      onListe(l => l.filter(x => x.id !== c.id));
      if (valeur === c.name) onChoisir('');
      if (perso.length === 1) setGestion(false);
      toast.success('Catégorie retirée');
    } catch (e) { toast.error((e as Error)?.message || "La catégorie n'a pas pu être retirée."); }
  };

  return (
    <div>
      <label htmlFor={id} className="block text-sm font-bold text-base-content/80 mb-1">Catégorie</label>
      <select id={id} required value={ajout ? NOUVELLE : valeur} className="select select-bordered w-full bg-base-200 border p-2 pr-8 truncate rounded"
        onChange={e => { const nouvelle = e.target.value === NOUVELLE; setAjout(nouvelle); if (!nouvelle) onChoisir(e.target.value); }}>
        <option value="">Sélectionner...</option>
        <option value={NOUVELLE}>+ Ajouter une catégorie</option>
        {/* Dépense ancienne : sa catégorie a pu être retirée de la liste depuis. */}
        {valeur && !categories.some(c => c.name === valeur) && <option value={valeur}>{valeur}</option>}
        {perso.length > 0 && <optgroup label="Mes catégories">{perso.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}</optgroup>}
        <optgroup label="Catégories courantes">{systeme.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}</optgroup>
      </select>

      {ajout && (
        // Pas de <form> : on est déjà dans celui de la dépense. Entrée ajoute donc la catégorie, sans l'envoyer.
        <div className="mt-2 rounded-xl border border-base-300 p-3 space-y-2">
          <label className="block"><span className="text-sm font-bold">Nom de la catégorie</span>
            <input autoFocus required value={nom} maxLength={60} placeholder="Ex. : Vidange, Peinture" onChange={e => setNom(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); ajouter(); } }} className="input input-bordered w-full min-h-11 mt-1 text-base" />
          </label>
          <label className="flex items-start gap-3 min-h-11 py-2 cursor-pointer text-sm">
            <input type="checkbox" checked={deductible} onChange={e => setDeductible(e.target.checked)} className="checkbox checkbox-primary shrink-0" />
            <span>Déduire ces dépenses dans le rapport fiscal</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={ajouter} disabled={envoi} className="btn btn-sm btn-primary min-h-11">{envoi ? 'Ajout en cours' : 'Ajouter'}</button>
            <button type="button" onClick={() => { setAjout(false); setNom(''); }} disabled={envoi} className="btn btn-sm btn-outline min-h-11">Annuler</button>
          </div>
        </div>
      )}

      {perso.length > 0 && !ajout && (
        <>
          <button type="button" onClick={() => setGestion(g => !g)} aria-expanded={gestion} className="link link-primary text-sm min-h-11">{gestion ? 'Fermer la liste' : 'Gérer mes catégories'}</button>
          {gestion && (
            <ul className="rounded-xl border border-base-300 divide-y divide-base-300 text-sm">
              {perso.map(c => (
                <li key={c.id} className="flex items-center gap-2 pl-3">
                  <span className="min-w-0 flex-1 py-2 break-words">{c.name}{c.is_deductible && <span className="block text-xs text-base-content/70">Déductible</span>}</span>
                  <button type="button" onClick={() => supprimer(c)} aria-label={`Retirer ${c.name}`} className="btn btn-ghost btn-square min-h-11"><Trash2 size={16} aria-hidden="true" /></button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
};

export default ChampCategorie;
