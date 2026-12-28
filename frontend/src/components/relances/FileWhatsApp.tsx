// Messages WhatsApp l'un après l'autre. WhatsApp n'accepte pas d'envoi groupé depuis un numéro
// ordinaire : HopeGestion ouvre chaque conversation avec le message prêt, le gestionnaire l'envoie.
import React, { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import Modal from '../ui/Modal';
import type { LocataireARelancer } from '../../api/relancesApi';

interface Props { file: LocataireARelancer[]; onOuvrir: (l: LocataireARelancer) => void; onClose: () => void }

const FileWhatsApp: React.FC<Props> = ({ file, onOuvrir, onClose }) => {
  const [rang, setRang] = useState(0);
  const [textes, setTextes] = useState<Record<number, string>>({});
  const [ouverts, setOuverts] = useState(0);
  const l = file[rang];
  const texte = l ? textes[rang] ?? l.texte : '';
  const suivant = () => setRang(r => r + 1);

  return (
    // Un clic à côté ne ferme pas : la file serait perdue en cours de route.
    <Modal isOpen onClose={onClose} title={l ? `Message ${rang + 1} sur ${file.length}` : 'Messages terminés'} closeOnBackdrop={false}>
      {l ? (
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 font-semibold break-words">{l.nom}<span className="block text-sm font-normal text-base-content/70">{l.telephone}</span></p>
            <p className="font-semibold tabular-nums whitespace-nowrap">{l.montant.toLocaleString('fr-FR')} FCFA</p>
          </div>
          {l.a_verifier && <p className="text-sm font-medium">À vérifier : {l.a_verifier}.</p>}
          <textarea value={texte} onChange={e => setTextes(t => ({ ...t, [rang]: e.target.value }))} rows={12} aria-label={`Message pour ${l.nom}`}
            className="textarea textarea-bordered w-full text-base md:text-sm leading-snug" />
          <div className="flex flex-wrap gap-2">
            {/* Un vrai lien, pas window.open : le navigateur du téléphone le bloquerait. */}
            <a href={texte.trim() ? `https://wa.me/${l.telephone!.slice(1)}?text=${encodeURIComponent(texte)}` : undefined} aria-disabled={!texte.trim()}
              target="_blank" rel="noopener noreferrer"
              onClick={() => { if (!texte.trim()) return; onOuvrir(l); setOuverts(n => n + 1); setTimeout(suivant); }}
              className={`btn btn-primary min-h-11 flex-1 ${texte.trim() ? '' : 'btn-disabled'}`}><MessageCircle size={17} aria-hidden="true" /> Ouvrir dans WhatsApp</a>
            <button type="button" onClick={suivant} className="btn btn-outline min-h-11">Passer</button>
          </div>
          <p className="text-sm text-base-content/70">Envoyez le message dans WhatsApp, puis revenez ici : le suivant sera prêt.</p>
        </div>
      ) : (
        <div className="space-y-4">
          <p>{ouverts === 0 ? 'Aucun message ouvert.' : `${ouverts} message${ouverts > 1 ? 's ouverts' : ' ouvert'} dans WhatsApp sur ${file.length}.`}</p>
          <button type="button" onClick={onClose} className="btn btn-primary min-h-11">Fermer</button>
        </div>
      )}
    </Modal>
  );
};

export default FileWhatsApp;
