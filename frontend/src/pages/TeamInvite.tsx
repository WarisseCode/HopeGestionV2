// Page publique : un membre de l'équipe (direction / admin) active son compte avec le lien reçu.
// POURQUOI une page dédiée : le lien d'invitation du panel admin n'avait aucune page côté
// interface (/admin/* exige d'être déjà connecté). L'email vient de l'invitation (non modifiable)
// et le mot de passe est choisi par la personne elle-même — l'admin ne le connaît jamais.
import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { API_URL } from '../config';

const ROLE_LABEL: Record<string, string> = { direction: 'Direction', admin: 'Administrateur' };

const TeamInvite: React.FC = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const code = params.get('code') || '';

  const [status, setStatus] = useState<'checking' | 'valid' | 'invalid' | 'done'>('checking');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const [nom, setNom] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!code) { setStatus('invalid'); return; }
    fetch(`${API_URL}/admin-invite/check?code=${encodeURIComponent(code)}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.valid) { setEmail(d.email); setRole(d.role || 'admin'); setStatus('valid'); }
        else setStatus('invalid');
      })
      .catch(() => setStatus('invalid'));
  }, [code]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password !== confirm) { setError('Les deux mots de passe ne correspondent pas.'); return; }
    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/admin-invite/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, email, password, nom }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.message || 'Une erreur est survenue.'); return; }
      setStatus('done');
    } catch {
      setError('Erreur réseau. Réessayez.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-base-200 p-4">
      <div className="w-full max-w-md bg-base-100 rounded-2xl shadow-xl p-6 sm:p-8">
        <h1 className="text-2xl font-bold mb-1">HopeGestion</h1>
        {status === 'checking' && <p className="text-base-content/60">Vérification de l'invitation…</p>}

        {status === 'invalid' && (
          <p className="text-error mt-4">Cette invitation est invalide, expirée ou déjà utilisée. Demandez-en une nouvelle à l'administrateur.</p>
        )}

        {status === 'done' && (
          <div className="mt-4 space-y-4">
            <p className="text-success">Votre compte est créé. Vous pouvez vous connecter.</p>
            <button className="btn btn-primary w-full" onClick={() => navigate('/login')}>Se connecter</button>
          </div>
        )}

        {status === 'valid' && (
          <form onSubmit={submit} className="mt-2 space-y-3">
            <p className="text-sm text-base-content/60">
              Création de votre compte <strong>{ROLE_LABEL[role] || role}</strong>.
            </p>
            <div>
              <label className="label-text text-sm font-medium" htmlFor="ti-email">Email</label>
              <input id="ti-email" className="input input-bordered w-full" value={email} readOnly />
            </div>
            <div>
              <label className="label-text text-sm font-medium" htmlFor="ti-nom">Nom complet</label>
              <input id="ti-nom" className="input input-bordered w-full" value={nom} onChange={(e) => setNom(e.target.value)} required />
            </div>
            <div>
              <label className="label-text text-sm font-medium" htmlFor="ti-pwd">Mot de passe</label>
              <input id="ti-pwd" type="password" autoComplete="new-password" className="input input-bordered w-full"
                value={password} onChange={(e) => setPassword(e.target.value)} required />
              <p className="text-xs text-base-content/50 mt-1">8 caractères minimum, avec une majuscule, une minuscule et un chiffre.</p>
            </div>
            <div>
              <label className="label-text text-sm font-medium" htmlFor="ti-conf">Confirmer le mot de passe</label>
              <input id="ti-conf" type="password" autoComplete="new-password" className="input input-bordered w-full"
                value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            </div>
            {error && <p className="text-error text-sm">{error}</p>}
            <button type="submit" className="btn btn-primary w-full" disabled={submitting}>
              {submitting ? 'Création…' : 'Créer mon compte'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default TeamInvite;
