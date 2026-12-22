// Invitation d'un membre de l'équipe (direction ou administrateur). Réservé aux administrateurs.
//
// POURQUOI un composant à part : le bouton et sa fenêtre vivaient dans la liste des utilisateurs,
// alors qu'il s'agit d'un réglage d'accès à la plateforme. Le fonctionnement est repris à
// l'identique (même route, même lien valable 48 h) ; seul l'emplacement change.
import React, { useState } from 'react';
import { Mail, UserPlus } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';

const TeamInviteCard: React.FC = () => {
  const [showInvite, setShowInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'direction' | 'admin'>('direction');
  const [inviteLink, setInviteLink] = useState('');
  const [inviting, setInviting] = useState(false);

  const submitInvite = async () => {
    setInviting(true);
    try {
      const data = await apiCall<{ inviteLink: string }>(`${API_URL}/admin/invite`, {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
      });
      setInviteLink(data.inviteLink);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erreur réseau');
    } finally {
      setInviting(false);
    }
  };

  const closeInvite = () => {
    setShowInvite(false);
    setInviteEmail('');
    setInviteLink('');
    setInviteRole('direction');
  };

  return (
    <>
      <div className="bg-base-100 rounded-2xl p-6 shadow-sm border border-base-200">
        <h3 className="font-bold text-lg flex items-center gap-2 mb-1">
          <UserPlus size={18} className="text-primary" />
          Équipe d'administration
        </h3>
        <p className="text-xs text-base-content/60 mb-4">
          Invitez un membre de la direction ou un administrateur : la personne reçoit un lien personnel
          pour créer son compte et choisir son mot de passe.
        </p>
        <button onClick={() => setShowInvite(true)} className="btn btn-sm btn-primary gap-1">
          <Mail size={14} /> Inviter un membre de l'équipe
        </button>
      </div>

      <AnimatePresence>
        {showInvite && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
            onClick={closeInvite}
          >
            <motion.div
              initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-base-100 rounded-2xl shadow-2xl p-6 w-full max-w-md"
            >
              <h3 className="text-lg font-bold mb-1">Inviter un membre de l'équipe</h3>
              <p className="text-sm text-base-content/60 mb-4">
                La personne reçoit un lien personnel pour créer son compte et choisir son mot de passe.
              </p>
              {!inviteLink ? (
                <>
                  <label className="label-text text-sm font-medium" htmlFor="invite-email">Adresse email</label>
                  <input id="invite-email" type="email" className="input input-bordered w-full mb-3"
                    value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="prenom@exemple.com" />
                  <label className="label-text text-sm font-medium" htmlFor="invite-role">Accès</label>
                  <select id="invite-role" className="select select-bordered w-full mb-4"
                    value={inviteRole} onChange={(e) => setInviteRole(e.target.value as 'direction' | 'admin')}>
                    <option value="direction">Direction — consulte tout, attribue ou annule des abonnements</option>
                    <option value="admin">Administrateur — accès complet</option>
                  </select>
                  <div className="flex gap-2 justify-end">
                    <button onClick={closeInvite} className="btn btn-sm btn-ghost">Annuler</button>
                    <button onClick={submitInvite} disabled={inviting || !inviteEmail.includes('@')} className="btn btn-sm btn-primary">
                      {inviting ? 'Création…' : "Créer l'invitation"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm mb-2">Invitation créée (valable 48 h). Envoyez ce lien à la personne :</p>
                  <input readOnly className="input input-bordered w-full text-xs mb-3" value={inviteLink}
                    onFocus={(e) => e.currentTarget.select()} />
                  <div className="flex gap-2 justify-end">
                    <button className="btn btn-sm btn-outline"
                      onClick={() => { navigator.clipboard?.writeText(inviteLink); toast.success('Lien copié'); }}>Copier le lien</button>
                    <button onClick={closeInvite} className="btn btn-sm btn-primary">Terminer</button>
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};

export default TeamInviteCard;
