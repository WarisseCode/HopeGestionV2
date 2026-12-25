// Fenêtre « Contacter l'agence » de la page des biens (T-153)
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, Loader2, MessageCircle, Phone, X } from 'lucide-react';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';
import { lienPartage } from '../../utils/biensPublics';

interface ContactAgenceProps {
  bien: { id: string | number; titre: string };
  onClose: () => void;
}

/** +2290197000000 → +229 01 97 00 00 00 (les autres pays restent tels quels) */
const lisible = (tel: string) =>
  tel.startsWith('+229') ? `+229 ${tel.slice(4).replace(/(\d{2})(?=\d)/g, '$1 ')}` : tel;

const ContactAgence: React.FC<ContactAgenceProps> = ({ bien, onClose }) => {
  // undefined : chargement ; null : l'agence n'a pas de numéro utilisable
  const [telephone, setTelephone] = useState<string | null | undefined>(undefined);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    let annule = false;
    apiCall<{ telephone: string | null }>(`${API_URL}/public/lots/${bien.id}/contact`)
      .then(r => { if (!annule) setTelephone(r.telephone); })
      .catch(err => {
        if (annule) return;
        const { status, message } = err as { status?: number; message?: string };
        setErreur(status === 404 || status === 429 ? message! : 'Le numéro ne se charge pas. Vérifiez votre connexion, puis réessayez.');
      });
    return () => { annule = true; };
  }, [bien.id]);

  const texte = `Bonjour, je suis intéressé(e) par ce bien sur HopeGestion : ${bien.titre}. ${lienPartage(bien.id)}`;

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="contact-agence-titre"
        className="w-full max-w-sm bg-base-100 rounded-2xl shadow-2xl p-5"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h2 id="contact-agence-titre" className="text-lg font-bold text-base-content">Contacter l'agence</h2>
            <p className="text-sm text-base-content/70 line-clamp-2">{bien.titre}</p>
          </div>
          <button type="button" autoFocus onClick={onClose} aria-label="Fermer" className="btn btn-circle btn-ghost btn-sm min-h-11 min-w-11 -mt-1 -mr-1">
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {erreur ? (
          <p role="alert" className="text-sm text-base-content">{erreur}</p>
        ) : telephone === undefined ? (
          <p className="flex items-center gap-2 text-sm text-base-content/70 py-4">
            <Loader2 size={18} className="animate-spin" aria-hidden="true" /> Chargement du numéro…
          </p>
        ) : telephone === null ? (
          <>
            <p className="text-sm text-base-content/80 mb-4">
              Cette agence n'a pas encore indiqué de numéro. Envoyez une demande de réservation : elle vous rappellera.
            </p>
            <Link to={`/reserver/${bien.id}`} className="btn btn-primary w-full rounded-xl gap-2">
              <CalendarCheck size={18} aria-hidden="true" /> Réserver ce bien
            </Link>
          </>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-center text-xl font-bold text-base-content tabular-nums select-all">{lisible(telephone)}</p>
            <a href={`tel:${telephone}`} className="btn btn-primary rounded-xl gap-2 min-h-12">
              <Phone size={18} aria-hidden="true" /> Appeler
            </a>
            <a
              href={`https://wa.me/${telephone.slice(1)}?text=${encodeURIComponent(texte)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline rounded-xl gap-2 min-h-12"
            >
              <MessageCircle size={18} aria-hidden="true" /> Écrire sur WhatsApp
            </a>
          </div>
        )}
      </div>
    </div>
  );
};

export default ContactAgence;
