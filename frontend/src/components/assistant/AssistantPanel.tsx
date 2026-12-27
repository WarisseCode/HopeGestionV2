// Conversation avec l'assistant IA des gestionnaires : fenêtre flottante sur ordinateur (place et
// taille données par AssistantFlottant, la page reste utilisable), plein écran sur mobile. L'historique est lu sur le serveur ; rien n'est
// gardé dans le navigateur, car il contient des noms et des montants de locataires.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Send, Sparkles, SquarePen, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { donnerAvis, envoyerQuestion, getConversation, type MessageAgent } from '../../api/agentApi';
import CarteDonnees from './CarteDonnees';

const EXEMPLES = [
  "Qui n'a pas encore payé son loyer ce mois-ci ?",
  'Prépare une relance pour les locataires en retard',
  'Combien avons-nous encaissé ce mois-ci ?',
  'Quels baux se terminent bientôt ?',
  'Quels lots sont libres ?',
];
const heure = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface Props {
  ouvert: boolean; isMobile: boolean;
  style?: React.CSSProperties;
  /** Gestes de déplacement, posés sur la barre de titre. */
  poignee?: React.HTMLAttributes<HTMLElement>;
  restants: number | null; onRestants: (n: number) => void; onClose: () => void;
}

const AssistantPanel: React.FC<Props> = ({ ouvert, isMobile, style, poignee, restants, onRestants, onClose }) => {
  const [messages, setMessages] = useState<MessageAgent[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [chargement, setChargement] = useState<'en cours' | 'fait' | 'échec'>('en cours');
  const [saisie, setSaisie] = useState('');
  const [attente, setAttente] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const champ = useRef<HTMLTextAreaElement>(null);
  const fin = useRef<HTMLDivElement>(null);
  const panneau = useRef<HTMLElement>(null);

  const charger = useCallback(async () => {
    setChargement('en cours');
    try {
      const c = await getConversation();
      setConversationId(c.conversationId);
      setMessages(c.messages);
      setChargement('fait');
    } catch {
      setChargement('échec');
    }
  }, []);
  useEffect(() => { charger(); }, [charger]);

  // À l'ouverture, le clavier va dans la conversation (AssistantFlottant le rend à la bulle ensuite).
  useEffect(() => {
    if (!ouvert) return;
    // Sur téléphone, viser le champ ouvrirait le clavier par-dessus la conversation.
    (isMobile ? panneau.current : champ.current)?.focus();
  }, [ouvert, isMobile]);

  useEffect(() => { if (ouvert) fin.current?.scrollIntoView({ block: 'end' }); }, [messages, attente, erreur, ouvert, chargement]);

  const epuise = restants === 0;
  const envoyer = async (texte: string) => {
    const question = texte.trim();
    if (!question || attente || epuise || chargement !== 'fait') return;
    setSaisie('');
    setErreur(null);
    setAttente(question);
    try {
      const r = await envoyerQuestion(question, conversationId);
      setConversationId(r.conversationId);
      setMessages(m => [...m, { id: -r.message.id, role: 'user', contenu: question, cartes: [], statut: 'ok', avis: null, created_at: r.message.created_at }, r.message]);
      onRestants(r.restants);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "La question n'a pas pu être envoyée.");
      setSaisie(question); // rien n'est perdu : la question revient dans le champ
    } finally {
      setAttente(null);
    }
  };

  const noter = async (id: number, avis: 1 | -1) => {
    const avant = messages.find(m => m.id === id)?.avis ?? null;
    const poser = (a: 1 | -1 | null) => setMessages(ms => ms.map(m => (m.id === id ? { ...m, avis: a } : m)));
    poser(avis);
    try { await donnerAvis(id, avis); } catch { poser(avant); toast.error("Votre avis n'a pas pu être enregistré."); }
  };

  const nouvelle = () => { setConversationId(null); setMessages([]); setErreur(null); champ.current?.focus(); };
  const onNavigate = () => { if (isMobile) onClose(); };
  const bulleQuestion = (texte: string) => (
    <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-primary text-primary-content px-4 py-2.5 text-sm whitespace-pre-line break-words">{texte}</p>
  );

  return (
    <aside
      ref={panneau}
      role="dialog"
      aria-label="Assistant HopeGestion"
      aria-modal={isMobile || undefined}
      tabIndex={-1}
      hidden={!ouvert}
      onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
      style={style}
      // z-[15] sur ordinateur : recherche, menus de l'en-tête et fenêtres modales passent devant.
      className={ouvert ? `fixed flex flex-col bg-base-200 outline-none ${isMobile ? 'inset-0 z-50' : 'z-[15] rounded-2xl border border-base-300 shadow-2xl overflow-hidden'}` : undefined}
    >
      <header {...poignee} title={poignee && 'Glisser pour déplacer'} className={`flex items-center gap-2 px-4 bg-base-100 border-b border-base-300 shrink-0 ${poignee ? 'h-14 cursor-move touch-none select-none' : 'h-16'}`}>
        <Sparkles size={20} className="text-primary shrink-0" aria-hidden="true" />
        <h2 className="font-bold flex-1 min-w-0 truncate">Assistant</h2>
        <button type="button" onClick={nouvelle} disabled={!!attente || !messages.length} className="btn btn-ghost btn-circle" aria-label="Nouvelle conversation" title="Nouvelle conversation"><SquarePen size={19} /></button>
        <button type="button" onClick={onClose} className="btn btn-ghost btn-circle" aria-label="Fermer l'assistant" title="Fermer"><X size={20} /></button>
      </header>

      <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4" aria-live="polite">
        {chargement === 'en cours' && <div className="h-24 rounded-xl bg-base-300/60 animate-pulse" role="status" aria-label="Chargement" />}
        {chargement === 'échec' && (
          <div role="alert" className="text-sm text-center space-y-3 py-6">
            <p>La conversation n'a pas pu être chargée.</p>
            <button type="button" onClick={charger} className="btn btn-sm btn-outline">Réessayer</button>
          </div>
        )}
        {chargement === 'fait' && !messages.length && !attente && (
          <div className="space-y-4">
            <div className="space-y-1">
              <p className="font-semibold">Posez une question sur votre portefeuille.</p>
              <p className="text-sm text-base-content/70">Loyers, retards, baux, lots libres, interventions. L'assistant consulte vos données et prépare vos relances. Il ne modifie rien et n'envoie rien.</p>
            </div>
            <ul className="space-y-2">
              {EXEMPLES.map(q => (
                <li key={q}>
                  <button type="button" onClick={() => envoyer(q)} disabled={epuise} className="w-full text-left text-sm rounded-xl border border-base-300 bg-base-100 px-4 py-3 hover:border-primary disabled:opacity-50">{q}</button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {messages.map(m => m.role === 'user' ? <div key={m.id}>{bulleQuestion(m.contenu)}</div> : (
          <article key={m.id} className="space-y-2">
            <p className="w-fit max-w-[92%] rounded-2xl rounded-bl-md bg-base-100 border border-base-300 px-4 py-2.5 text-sm leading-relaxed whitespace-pre-line break-words">{m.contenu}</p>
            {m.cartes.map((c, i) => <CarteDonnees key={i} carte={c} messageId={m.id} onNavigate={onNavigate} />)}
            <div className="flex items-center gap-1 text-xs text-base-content/70">
              <time dateTime={m.created_at} className="mr-1">{heure(m.created_at)}</time>
              {m.statut !== 'erreur' && ([[1, ThumbsUp, 'Réponse utile'], [-1, ThumbsDown, 'Réponse pas utile']] as const).map(([avis, Icone, label]) => (
                <button key={avis} type="button" onClick={() => noter(m.id, avis)} aria-label={label} title={label} aria-pressed={m.avis === avis}
                  className={`p-2.5 rounded-lg hover:bg-base-300/60 ${m.avis === avis ? 'text-primary' : ''}`}><Icone size={16} /></button>
              ))}
            </div>
          </article>
        ))}

        {attente && (
          <>
            {bulleQuestion(attente)}
            <p role="status" className="flex items-center gap-2 text-sm text-base-content/70"><span className="loading loading-dots loading-sm" aria-hidden="true" /> Consultation de vos données…</p>
          </>
        )}
        {erreur && <p role="alert" className="text-sm rounded-xl border border-error/40 bg-base-100 px-4 py-3">{erreur}</p>}
        <div ref={fin} />
      </div>

      <form onSubmit={e => { e.preventDefault(); envoyer(saisie); }} className="shrink-0 bg-base-100 border-t border-base-300 p-3 pb-safe space-y-2">
        <div className="flex items-end gap-2">
          <textarea
            ref={champ}
            rows={2}
            maxLength={1000}
            value={saisie}
            onChange={e => setSaisie(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !isMobile) { e.preventDefault(); envoyer(saisie); } }}
            disabled={epuise}
            aria-label="Votre question"
            placeholder={epuise ? 'Vos questions du jour sont utilisées' : 'Votre question…'}
            className="textarea textarea-bordered flex-1 min-w-0 resize-none text-base md:text-sm leading-snug"
          />
          <button type="submit" disabled={!saisie.trim() || !!attente || epuise || chargement !== 'fait'} className="btn btn-primary btn-square" aria-label="Envoyer"><Send size={18} /></button>
        </div>
        <p className="text-xs text-base-content/70">
          Version d'essai : vérifiez les chiffres importants. Les noms de votre portefeuille sont remplacés par des codes avant l'envoi au service d'IA.
          {restants !== null && ` ${restants === 0 ? "Plus de question aujourd'hui, revenez demain." : `${restants} question${restants > 1 ? 's' : ''} restante${restants > 1 ? 's' : ''} aujourd'hui.`}`}
        </p>
      </form>
    </aside>
  );
};

export default AssistantPanel;
