// Chatbot des visiteurs, sur la page d'accueil (T-155) : cherche dans les vrais biens publiés.
// Sans lien avec l'assistant des gestionnaires (components/assistant), qui exige une connexion.
import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { MessageCircle, X, Send, Bot, Loader2, MapPin, CalendarCheck, Phone } from 'lucide-react';
import { Link } from 'react-router-dom';
import NoPhotoPlaceholder from './ui/NoPhotoPlaceholder';
import ContactAgence from './public/ContactAgence';
import { playNotificationSound } from '../utils/sound';
import { API_URL } from '../config';
import { apiCall } from '../utils/apiUtils';
import { cheminBien, formatLocation, formatPrice, lireBien, type PublicProperty } from '../utils/biensPublics';
import { accueil, chercher, repondre, type Bouton, type Criteres, type Reponse } from '../utils/chatbotBiens';

interface Message {
  id: number;
  de: 'visiteur' | 'bot';
  texte: string;
  boutons?: Bouton[];
  /** Identifiants seulement : les fiches sont relues dans la liste à jour */
  biens?: (string | number)[];
  visibles?: number;
  /** Question à reposer après une panne */
  aRefaire?: Bouton;
}
interface Etat { messages: Message[]; criteres: Criteres }

interface ChatBotProps {
  // true (défaut) : laisse de la place pour la barre de navigation mobile du bas (bottom-24).
  // false (pages publiques, sans barre) : bouton placé dans le coin bas (bottom-6).
  mobileBottomNav?: boolean;
}

const PAR_PAGE = 3;
const BONJOUR = "Bonjour, je suis l'assistant de recherche de HopeGestion.";
// sessionStorage : la conversation survit à l'ouverture d'une fiche puis au retour, et disparaît
// avec l'onglet. L'ancienne clé localStorage gardait des biens fictifs sans limite de durée.
const CLE = 'hopegestion_chat_visiteur';

function lireEtat(): Etat {
  try {
    const e = JSON.parse(sessionStorage.getItem(CLE) || '');
    if (Array.isArray(e?.messages) && e.criteres) return e;
  } catch { /* rien d'enregistré ou stockage bloqué */ }
  return { messages: [], criteres: {} };
}

const CarteBien: React.FC<{ bien: PublicProperty; onContact: () => void }> = ({ bien, onContact }) => (
  <li className="bg-base-100 rounded-xl border border-base-300 overflow-hidden">
    <Link to={cheminBien(bien.id)} className="flex gap-3 p-2 hover:bg-base-200 transition-colors">
      <span className="w-20 h-20 shrink-0 rounded-lg overflow-hidden bg-base-300">
        {bien.image
          ? <img src={bien.image} alt="" loading="lazy" className="w-full h-full object-cover" />
          : <NoPhotoPlaceholder className="w-full h-full" iconSize={26} showLabel={false} />}
      </span>
      <span className="min-w-0 flex-1 text-sm">
        <span className="block font-semibold text-base-content line-clamp-2">{bien.titre}</span>
        <span className="flex items-center gap-1 text-base-content/70">
          <MapPin size={13} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{formatLocation(bien)}</span>
        </span>
        <span className="block font-bold text-primary">
          {bien.loyer > 0 ? `${formatPrice(bien.loyer)} FCFA / mois` : 'Prix sur demande'}
        </span>
      </span>
    </Link>
    <div className="grid grid-cols-2 border-t border-base-300 text-sm font-semibold">
      <Link to={`/reserver/${bien.id}`} className="min-h-11 flex items-center justify-center gap-1.5 text-primary hover:bg-base-200">
        <CalendarCheck size={16} aria-hidden="true" /> Réserver
      </Link>
      <button type="button" onClick={onContact} className="min-h-11 flex items-center justify-center gap-1.5 border-l border-base-300 text-base-content hover:bg-base-200">
        <Phone size={16} aria-hidden="true" /> Contacter
      </button>
    </div>
  </li>
);

const ChatBot: React.FC<ChatBotProps> = ({ mobileBottomNav = true }) => {
  const [ouvert, setOuvert] = useState(false);
  const [etat, setEtat] = useState<Etat>(lireEtat);
  const [biens, setBiens] = useState<PublicProperty[]>([]);
  const [saisie, setSaisie] = useState('');
  const [attente, setAttente] = useState(false);
  const [contact, setContact] = useState<PublicProperty | null>(null);
  const liste = useRef<Promise<PublicProperty[]> | null>(null);
  const champ = useRef<HTMLInputElement>(null);
  const bulle = useRef<HTMLButtonElement>(null);
  const fil = useRef<HTMLDivElement>(null);
  const { messages, criteres } = etat;

  useEffect(() => { try { localStorage.removeItem('chat_messages'); } catch { /* stockage bloqué */ } }, []);
  useEffect(() => { try { sessionStorage.setItem(CLE, JSON.stringify(etat)); } catch { /* stockage bloqué */ } }, [etat]);

  // Une seule lecture par visite de la page, à la première ouverture ; relancée après une panne.
  const charger = () => {
    liste.current ??= apiCall<PublicProperty[]>(`${API_URL}/public/lots`)
      .then(r => { const l = r.map(lireBien); setBiens(l); return l; })
      .catch(e => { liste.current = null; throw e; });
    return liste.current;
  };

  const executer = async (action: Bouton, calcul: (biens: PublicProperty[]) => Reponse) => {
    setAttente(true);
    try {
      const r = calcul(await charger());
      setEtat(e => ({
        criteres: r.criteres,
        messages: [...e.messages, { id: Date.now(), de: 'bot', texte: r.texte, boutons: r.boutons, biens: r.biens?.map(b => b.id), visibles: PAR_PAGE }],
      }));
      if (action.envoi || action.criteres) playNotificationSound();
    } catch {
      setEtat(e => ({ ...e, messages: [...e.messages, { id: Date.now(), de: 'bot', texte: 'Les biens ne se chargent pas. Vérifiez votre connexion, puis réessayez.', aRefaire: action }] }));
    } finally {
      setAttente(false);
    }
  };

  const lancer = (action: Bouton, montrer = true) => {
    if (attente) return;
    if (montrer) setEtat(e => ({ ...e, messages: [...e.messages, { id: Date.now() - 1, de: 'visiteur', texte: action.envoi ?? action.label }] }));
    const { envoi, criteres: c } = action;
    void executer(action, l =>
      envoi ? repondre(envoi, criteres, l) : c && Object.keys(c).length ? chercher(l, c) : accueil(l));
  };

  const ouvrir = () => {
    setOuvert(true);
    if (messages.length === 0) lancer({ label: '' }, false);
    else void charger().catch(() => undefined);
  };
  const fermer = () => { setOuvert(false); setTimeout(() => bulle.current?.focus(), 0); };

  const envoyer = (e: React.FormEvent) => {
    e.preventDefault();
    const envoi = saisie.trim();
    if (!envoi || attente) return;
    setSaisie('');
    lancer({ label: envoi, envoi });
  };

  // Échap ferme d'abord la fenêtre de contact, puis le chat
  useEffect(() => {
    if (!ouvert) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (contact) setContact(null); else fermer();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [ouvert, contact]);

  // Clavier prêt sur ordinateur ; sur téléphone il masquerait la moitié de la conversation
  useEffect(() => { if (ouvert && window.matchMedia('(pointer: fine)').matches) champ.current?.focus(); }, [ouvert]);

  // Dernier échange en haut du fil, pour lire une longue réponse depuis son début.
  // scrollTop du fil et non scrollIntoView, qui ferait aussi défiler la page derrière.
  const reponseSuitQuestion = messages[messages.length - 1]?.de === 'bot' && messages[messages.length - 2]?.de === 'visiteur';
  useEffect(() => {
    const zone = fil.current;
    if (!ouvert || !zone) return;
    const lignes = zone.querySelectorAll<HTMLElement>('[data-message]');
    const cible = lignes[lignes.length - (reponseSuitQuestion ? 2 : 1)];
    if (cible) zone.scrollTop = cible.offsetTop - 12;
  }, [ouvert, messages.length, reponseSuitQuestion, attente]);

  const voirPlus = (id: number) =>
    setEtat(e => ({ ...e, messages: e.messages.map(m => (m.id === id ? { ...m, visibles: (m.visibles ?? PAR_PAGE) + PAR_PAGE } : m)) }));

  return (
    <>
      {!ouvert && (
        <motion.button
          ref={bulle}
          type="button"
          onClick={ouvrir}
          aria-label="Chercher un bien par messages"
          className={`fixed ${mobileBottomNav ? 'bottom-24' : 'bottom-6'} md:bottom-6 right-6 z-50 w-16 h-16 rounded-full shadow-2xl flex items-center justify-center bg-gradient-to-br from-primary to-secondary group`}
          whileHover={{ scale: 1.1 }}
          whileTap={{ scale: 0.95 }}
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
        >
          <MessageCircle size={28} className="text-primary-content" aria-hidden="true" />
          <span aria-hidden="true" className="absolute right-full mr-4 bg-base-300 text-base-content px-3 py-1 rounded-lg text-sm opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap shadow-lg pointer-events-none">
            Besoin d'aide ?
          </span>
        </motion.button>
      )}

      <AnimatePresence>
        {ouvert && (
          <motion.div
            role="dialog"
            aria-labelledby="chat-titre"
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            transition={{ type: 'spring', damping: 25, stiffness: 300 }}
            className="fixed bottom-3 right-3 sm:bottom-6 sm:right-6 z-50 w-96 max-w-[calc(100vw-1.5rem)] h-[600px] max-h-[calc(100vh-6rem)] supports-[height:100dvh]:max-h-[calc(100dvh-6rem)] bg-base-100 rounded-2xl shadow-2xl border border-base-300 flex flex-col overflow-hidden"
          >
            <div className="bg-gradient-to-r from-primary to-secondary text-primary-content p-3 pl-4 flex items-center gap-3 shrink-0">
              <Bot size={26} className="shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <h2 id="chat-titre" className="font-bold text-lg leading-tight">Trouver un bien</h2>
                <p className="text-sm">Réponses automatiques</p>
              </div>
              <button type="button" onClick={fermer} aria-label="Fermer" className="w-11 h-11 grid place-items-center rounded-full hover:bg-black/10">
                <X size={22} aria-hidden="true" />
              </button>
            </div>

            <div ref={fil} role="log" aria-live="polite" className="relative flex-1 overflow-y-auto overscroll-contain p-3 space-y-4 bg-base-200">
              <p className="text-sm text-base-content/70 text-center">{BONJOUR}</p>
              {messages.map((m, i) => {
                const dernier = i === messages.length - 1;
                const fiches = (m.biens ?? []).map(id => biens.find(b => b.id === id)).filter((b): b is PublicProperty => !!b);
                const visibles = m.visibles ?? PAR_PAGE;
                return (
                  <div key={`${m.id}-${i}`} data-message className={`flex flex-col gap-2 ${m.de === 'visiteur' ? 'items-end' : 'items-start'}`}>
                    <p className={`max-w-[88%] px-3.5 py-2.5 rounded-2xl text-[15px] leading-snug whitespace-pre-line break-words ${
                      m.de === 'visiteur' ? 'bg-primary text-primary-content rounded-br-sm' : 'bg-base-100 text-base-content border border-base-300 rounded-bl-sm'}`}>
                      {m.texte}
                    </p>
                    {fiches.length > 0 && (
                      <ul className="w-full space-y-2">
                        {fiches.slice(0, visibles).map(b => <CarteBien key={b.id} bien={b} onContact={() => setContact(b)} />)}
                      </ul>
                    )}
                    {fiches.length > visibles && (
                      <button type="button" onClick={() => voirPlus(m.id)} className="btn btn-outline btn-sm min-h-11 w-full rounded-xl">
                        Voir plus ({fiches.length - visibles})
                      </button>
                    )}
                    {/* Boutons du dernier message seulement : les anciens relanceraient une recherche dépassée */}
                    {dernier && !attente && (m.boutons?.length || m.aRefaire) && (
                      <div className="flex flex-wrap gap-2">
                        {m.aRefaire && (
                          <button type="button" onClick={() => lancer(m.aRefaire!, false)} className="btn btn-primary btn-sm min-h-11 rounded-full">Réessayer</button>
                        )}
                        {m.boutons?.map(b => {
                          const style = 'min-h-11 px-4 inline-flex items-center rounded-full bg-base-100 border border-primary/40 text-primary text-sm font-semibold hover:bg-primary hover:text-primary-content transition-colors';
                          return b.lien
                            ? <Link key={b.label} to={b.lien} className={style}>{b.label}</Link>
                            : <button key={b.label} type="button" onClick={() => lancer(b)} className={style}>{b.label}</button>;
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
              {attente && (
                <p className="flex items-center gap-2 text-sm text-base-content/70">
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Recherche…
                </p>
              )}
            </div>

            <form onSubmit={envoyer} className="p-3 bg-base-100 border-t border-base-300 flex gap-2 shrink-0">
              {/* 16 px : en dessous, l'iPhone agrandit la page quand on touche le champ */}
              <input
                ref={champ}
                type="text"
                value={saisie}
                onChange={e => setSaisie(e.target.value)}
                maxLength={300}
                enterKeyHint="send"
                aria-label="Votre message"
                placeholder="Studio à Calavi, 60 000…"
                className="flex-1 min-w-0 h-12 px-4 text-base bg-base-200 text-base-content placeholder:text-base-content/60 rounded-xl border border-base-300 outline-none focus:ring-2 focus:ring-primary"
              />
              <button type="submit" aria-label="Envoyer" disabled={!saisie.trim() || attente} className="btn btn-primary w-12 h-12 p-0 rounded-xl">
                <Send size={20} aria-hidden="true" />
              </button>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
      {contact && <ContactAgence bien={contact} onClose={() => setContact(null)} />}
    </>
  );
};

export default ChatBot;
