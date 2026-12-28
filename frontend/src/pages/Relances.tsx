// Relances de loyer : locataires en retard et échéances proches, à prévenir par notification
// (tous en un clic) ou par WhatsApp (l'un après l'autre). Montants et textes viennent du serveur.
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bell, CheckCircle, ChevronDown, MessageCircle, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import { dernieresRelances, locatairesARelancer, relancer, type LocataireARelancer, type RelanceFaite, type TypeRelance } from '../api/relancesApi';
import { etatsAccords, type EtatAccord } from '../api/accordsWhatsAppApi';
import { formatDateHeure, dateEcheance } from '../utils/relances';
import { useUser } from '../contexts/UserContext';
import FileWhatsApp from '../components/relances/FileWhatsApp';
import LoadErrorState from '../components/ui/LoadErrorState';
import Modal from '../components/ui/Modal';
import SkeletonLoader from '../components/ui/SkeletonLoader';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const TROIS_JOURS = 3 * 86_400_000;
const cle = (l: Pick<LocataireARelancer, 'tenant_id' | 'type'>) => `${l.tenant_id}:${l.type}`;
const fcfa = (n: number) => `${n.toLocaleString('fr-FR')} FCFA`;
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const quand = (j: number) => j < 0 ? `${pluriel(-j, 'jour')} de retard` : j === 0 ? "à payer aujourd'hui" : `dans ${pluriel(j, 'jour')}`;

interface LigneProps { l: LocataireARelancer; coche: boolean; derniere?: RelanceFaite; accord?: EtatAccord; onCocher: () => void }
const Ligne: React.FC<LigneProps> = ({ l, coche, derniere, accord, onCocher }) => {
  const [ouvert, setOuvert] = useState(false);
  return (
    <li className="px-3 sm:px-4 py-2">
      <div className="flex items-start gap-1">
        <label className="shrink-0 w-11 h-11 flex items-center justify-center cursor-pointer">
          <input type="checkbox" className="checkbox checkbox-primary" checked={coche} onChange={onCocher} aria-label={`Choisir ${l.nom}`} />
        </label>
        <button type="button" onClick={() => setOuvert(o => !o)} aria-expanded={ouvert} className={`min-w-0 flex-1 min-h-11 py-1.5 flex flex-wrap items-start gap-x-3 text-left rounded-lg ${FOCUS}`}>
          <span className="min-w-0 flex-1 basis-40">
            <span className="block font-semibold break-words">{l.nom}</span>
            <span className="block text-sm text-base-content/70 break-words">{[...new Set(l.dus.map(d => d.logement))].join(' ; ')}</span>
          </span>
          <span className="flex items-start justify-between gap-2 grow sm:grow-0 sm:text-right">
            <span>
              <span className="block font-semibold tabular-nums whitespace-nowrap">{fcfa(l.montant)}</span>
              <span className={`block text-sm ${l.type === 'retard' ? 'text-error' : 'text-base-content/70'}`}>{quand(l.jours)}</span>
            </span>
            <ChevronDown size={18} aria-hidden="true" className={`shrink-0 mt-0.5 transition-transform ${ouvert ? 'rotate-180' : ''}`} />
          </span>
        </button>
      </div>
      <div className="pl-12 pb-1 text-sm space-y-0.5 break-words">
        {l.a_verifier && <p className="font-medium">À vérifier : {l.a_verifier}.</p>}
        {derniere && <p>Dernière relance : {formatDateHeure(derniere.created_at)}, par {derniere.canal === 'notification' ? 'notification' : 'WhatsApp'}</p>}
        {accord === 'refus' && <p className="font-medium">Ne veut pas de WhatsApp : {l.compte ? 'notification seulement' : 'appelez-le ou passez le voir'}.</p>}
        {!l.compte && accord !== 'refus' && <p className="text-base-content/70">Pas de compte HopeGestion : WhatsApp seulement.</p>}
        {!l.telephone && <p className="text-base-content/70">Numéro absent ou invalide. <Link to={`/dashboard/locataires/${l.tenant_id}`} className="link link-primary">Corriger la fiche</Link></p>}
        {ouvert && (
          <div className="pt-2 space-y-3">
            <ul className="space-y-1">
              {l.dus.map(d => (
                <li key={d.logement + d.echeance} className="flex flex-wrap justify-between gap-x-3">
                  <span className="min-w-0">{d.mois}{l.dus.some(x => x.logement !== d.logement) && `, ${d.logement}`} (échéance du {dateEcheance(d.echeance).toLocaleDateString('fr-FR')})</span>
                  <span className="tabular-nums whitespace-nowrap">{fcfa(d.reste)}{d.reste < d.attendu && ` sur ${fcfa(d.attendu)}`}</span>
                </li>
              ))}
            </ul>
            <div>
              <p className="font-medium">Message WhatsApp (modifiable avant l'envoi)</p>
              <p className="mt-1 whitespace-pre-line text-base-content/80">{l.texte}</p>
            </div>
          </div>
        )}
      </div>
    </li>
  );
};

const VIDE: Record<TypeRelance, [string, string]> = {
  retard: ['Aucun loyer en retard', 'Tous les loyers échus sont réglés.'],
  proche: ['Aucune échéance proche', 'Aucun loyer à payer dans les 7 prochains jours.'],
};

interface Selection { type: TypeRelance; ids: Set<number> }
interface EcranProps { selection: Selection | null; avecPrecedents: boolean; onToutVoir: () => void }

const Ecran: React.FC<EcranProps> = ({ selection, avecPrecedents, onToutVoir }) => {
  const { user } = useUser();
  const [liste, setListe] = useState<LocataireARelancer[] | null>(null);
  const [faites, setFaites] = useState<Record<number, RelanceFaite>>({});
  // null : états non chargés. La page marche alors comme avant, sans parler d'accord.
  const [accords, setAccords] = useState<Record<number, EtatAccord> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [onglet, setOnglet] = useState<TypeRelance>(selection?.type ?? 'retard');
  const [precedents, setPrecedents] = useState(avecPrecedents);
  // Seuls les choix faits à la main sont gardés ; le reste suit la règle « coché d'office ».
  const [choix, setChoix] = useState<Record<string, boolean>>({});
  const [confirmer, setConfirmer] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [file, setFile] = useState<LocataireARelancer[] | null>(null);
  const [ouvertLe, setOuvertLe] = useState(0);

  const charger = useCallback(async (avant: boolean) => {
    try {
      // L'historique est une information d'appoint : la page reste utilisable sans lui.
      const [r, h, a] = await Promise.all([locatairesARelancer(avant), dernieresRelances().catch(() => ({ relances: [] })), etatsAccords().catch(() => null)]);
      setListe(r.relances); setFaites(Object.fromEntries(h.relances.map(x => [x.tenant_id, x]))); setAccords(a?.etats ?? null); setErreur(null); setOuvertLe(Date.now());
    } catch (e) { setErreur((e as Error)?.message || 'Les relances ne se chargent pas.'); }
  }, []);
  useEffect(() => { charger(precedents); }, [charger, precedents]);

  const peutNotifier = ['admin', 'gestionnaire'].includes(user?.role ?? '') || !!(user as { permissions?: Record<string, boolean> } | null)?.permissions?.locataires_write;
  // La sélection de l'assistant ne filtre que sa liste ; l'autre onglet reste entier.
  const deListe = (t: TypeRelance) => (liste ?? []).filter(l => l.type === t && (selection?.type !== t || selection.ids.has(l.tenant_id)));
  const visibles = deListe(onglet);
  const filtree = selection?.type === onglet;
  const absents = filtree && liste ? selection.ids.size - new Set(visibles.map(l => l.tenant_id)).size : 0;
  const parDefaut = (l: LocataireARelancer) => {
    const d = faites[l.tenant_id];
    return !l.a_verifier && !(d && ouvertLe - new Date(d.created_at).getTime() < TROIS_JOURS);
  };
  const estCoche = (l: LocataireARelancer) => choix[cle(l)] ?? parDefaut(l);
  const coches = visibles.filter(estCoche);
  const aNotifier = coches.filter(l => l.compte), aEcrire = coches.filter(l => l.telephone && accords?.[l.tenant_id] !== 'refus');
  const avecAccord = visibles.filter(l => accords?.[l.tenant_id] === 'accord').length;
  const tous = visibles.length > 0 && coches.length === visibles.length;

  const notifier = async () => {
    setEnvoi(true);
    try {
      const b = await relancer('notifications', aNotifier, precedents);
      if (b.envoyees.length) toast.success(`${pluriel(b.envoyees.length, 'notification')} envoyée${b.envoyees.length > 1 ? 's' : ''}`);
      if (b.deja.length) toast(`${pluriel(b.deja.length, 'locataire')} déjà notifié${b.deja.length > 1 ? 's' : ''} aujourd'hui : rien n'a été renvoyé.`);
      if (b.plus_du.length) toast(`${pluriel(b.plus_du.length, 'locataire')} sans loyer à réclamer maintenant : rien n'a été envoyé.`);
      setConfirmer(false); setChoix({}); await charger(precedents);
    } catch (e) { toast.error((e as Error)?.message || "Les notifications n'ont pas pu être envoyées."); }
    finally { setEnvoi(false); }
  };

  return (
    <div className="max-w-[980px] mx-auto space-y-5">
      <header>
        <h1 className="text-3xl font-extrabold tracking-tight">Relances</h1>
        <p className="text-base-content/70 mt-1">Prévenez les locataires en retard ou proches de leur échéance.</p>
      </header>

      <div role="group" aria-label="Liste à afficher" className="flex border-b border-base-300">
        {(['retard', 'proche'] as const).map(t => (
          <button key={t} type="button" aria-pressed={onglet === t} onClick={() => setOnglet(t)}
            className={`min-h-11 px-2 sm:px-4 -mb-px border-b-2 font-semibold whitespace-nowrap text-sm sm:text-base ${FOCUS} ${onglet === t ? 'border-primary text-primary' : 'border-transparent text-base-content/70'}`}>
            {t === 'retard' ? 'En retard' : 'Échéance proche'}{liste && ` (${deListe(t).length})`}
          </button>
        ))}
      </div>

      {onglet === 'retard' && !erreur && (
        <label className="flex items-start gap-3 min-h-11 py-2 cursor-pointer">
          <input type="checkbox" className="toggle toggle-primary shrink-0" checked={precedents} onChange={e => setPrecedents(e.target.checked)} />
          <span><span className="font-medium">Réclamer aussi les mois précédents</span>
            <span className="block text-sm text-base-content/70">Comptés depuis l'enregistrement du bail, sur 12 mois au plus. Désactivez si d'anciens paiements n'ont pas été saisis.</span></span>
        </label>
      )}

      {filtree && !erreur && (
        <div role="status" className="flex flex-wrap items-start sm:items-center gap-x-4 gap-y-2 bg-primary/10 rounded-xl px-4 py-3">
          <Sparkles size={18} aria-hidden="true" className="shrink-0 text-primary" />
          <p className="min-w-0 flex-1 basis-48 text-sm"><span className="font-semibold">Sélection préparée par l'assistant.</span> Relisez, puis envoyez.
            {absents > 0 && ` ${pluriel(absents, 'locataire')} n'${absents > 1 ? 'ont' : 'a'} rien à régler dans cette liste.`}
            {visibles.some(l => !parDefaut(l)) && ' Les locataires à vérifier ou relancés depuis moins de 3 jours ne sont pas cochés.'}</p>
          <button type="button" onClick={onToutVoir} className="btn btn-sm btn-outline min-h-11">Voir toute la liste</button>
        </div>
      )}

      {erreur ? <LoadErrorState message={erreur} onRetry={() => { setErreur(null); setListe(null); charger(precedents); }} />
        : !liste ? <div role="status" aria-label="Chargement des relances"><SkeletonLoader /></div>
        : visibles.length === 0 ? (
          <div className="py-14 text-center">
            <CheckCircle size={36} aria-hidden="true" className="mx-auto text-success" />
            <p className="mt-3 font-semibold">{filtree ? 'Rien à réclamer pour cette sélection' : VIDE[onglet][0]}</p>
            <p className="text-sm text-base-content/70">{filtree ? 'Ces locataires sont à jour, ou leur loyer a été réglé entre-temps.' : VIDE[onglet][1]}</p>
          </div>
        ) : (
          <section aria-label={onglet === 'retard' ? 'Locataires en retard' : 'Échéances proches'} className="bg-base-100 border border-base-300 rounded-2xl">
            <div className="sticky top-0 z-10 bg-base-100 border-b border-base-300 rounded-t-2xl px-3 sm:px-4 py-2 flex flex-wrap items-center gap-2">
              <label className="flex items-center min-h-11 cursor-pointer flex-1 basis-52">
                <span className="w-11 flex justify-center shrink-0"><input type="checkbox" className="checkbox checkbox-primary" checked={tous}
                  onChange={() => setChoix(c => ({ ...c, ...Object.fromEntries(visibles.map(l => [cle(l), !tous])) }))} aria-label="Tout choisir" /></span>
                <span className="text-sm font-medium">{coches.length} sur {visibles.length} · {fcfa(coches.reduce((s, l) => s + l.montant, 0))}</span>
              </label>
              <div className="flex gap-2 w-full sm:w-auto">
              {peutNotifier && <button type="button" disabled={!aNotifier.length} onClick={() => setConfirmer(true)} className="btn btn-primary min-h-11 px-3 flex-1 sm:flex-none whitespace-nowrap disabled:opacity-40"><Bell size={17} aria-hidden="true" /> Notifier ({aNotifier.length})</button>}
              <button type="button" disabled={!aEcrire.length} onClick={() => setFile(aEcrire)} className="btn btn-outline min-h-11 px-3 flex-1 sm:flex-none whitespace-nowrap"><MessageCircle size={17} aria-hidden="true" /> WhatsApp ({aEcrire.length})</button>
              </div>
            </div>
            {accords && (
              <p className="px-4 py-2 border-b border-base-200 text-sm text-base-content/80">
                Accord WhatsApp enregistré : {avecAccord} sur {visibles.length}.{' '}
                {avecAccord < visibles.length && <Link to="/dashboard/locataires?accord=a_recueillir" className="link link-primary inline-block py-1">Voir les accords à recueillir</Link>}
              </p>
            )}
            <ul className="divide-y divide-base-200">
              {visibles.map(l => <Ligne key={cle(l)} l={l} coche={estCoche(l)} derniere={faites[l.tenant_id]} accord={accords?.[l.tenant_id]} onCocher={() => setChoix(c => ({ ...c, [cle(l)]: !estCoche(l) }))} />)}
            </ul>
          </section>
        )}

      <Modal isOpen={confirmer} onClose={() => !envoi && setConfirmer(false)} title={`Notifier ${pluriel(aNotifier.length, 'locataire')} ?`}>
        <div className="space-y-4">
          <p>La notification apparaît dans leur espace HopeGestion. Chacun reçoit son propre montant :</p>
          <ul className="max-h-64 overflow-y-auto divide-y divide-base-200 border border-base-300 rounded-xl text-sm">
            {aNotifier.map(l => <li key={cle(l)} className="px-3 py-2.5"><p className="font-semibold">{l.nom}</p><p className="text-base-content/80">{l.notification}</p></li>)}
          </ul>
          {coches.length > aNotifier.length && <p className="text-sm">Sans compte, à prévenir autrement : {coches.filter(l => !l.compte).map(l => l.nom).join(', ')}.</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setConfirmer(false)} disabled={envoi} className="btn btn-outline min-h-11">Annuler</button>
            <button type="button" onClick={notifier} disabled={envoi || !aNotifier.length} className="btn btn-primary min-h-11">{envoi ? 'Envoi en cours' : 'Envoyer'}</button>
          </div>
        </div>
      </Modal>

      {file && <FileWhatsApp file={file} onClose={() => { setFile(null); setChoix({}); charger(precedents); }}
        onOuvrir={l => { relancer('whatsapp', [l], precedents).catch(() => toast.error("Cette relance n'a pas pu être ajoutée à l'historique.")); }} />}
    </div>
  );
};

// L'assistant ouvre cette page avec ?type=retard&pour=12,15. L'adresse ne porte que des numéros :
// un locataire d'une autre agence n'est pas dans la liste du serveur, il est donc ignoré.
const Relances: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const ids = (params.get('pour') ?? '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0);
  const selection: Selection | null = ids.length ? { type: params.get('type') === 'proche' ? 'proche' : 'retard', ids: new Set(ids) } : null;
  // `key` : une nouvelle sélection demandée depuis cette page repart de zéro (onglet, cases cochées).
  return <Ecran key={params.toString()} selection={selection} avecPrecedents={params.get('mois') !== 'courant'} onToutVoir={() => setParams({})} />;
};

export default Relances;
