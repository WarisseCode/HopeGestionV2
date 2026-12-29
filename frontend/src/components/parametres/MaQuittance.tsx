// frontend/src/components/parametres/MaQuittance.tsx
// Onglet « Ma quittance » : l'en-tête que l'agence imprime sur ses quittances, avec ou sans logo.
// Le PDF est dessiné par le serveur ; ici, on n'affiche qu'un aperçu de l'en-tête et un exemple complet à la demande.

import React, { useEffect, useState } from 'react';
import { Eye, ImagePlus, Loader2, Save, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import Button from '../ui/Button';
import Card from '../ui/Card';
import Input from '../ui/Input';
import { quittanceApi } from '../../api/quittanceApi';
import type { IdentiteAgence } from '../../api/quittanceApi';
import { logoEnPng } from '../../utils/logoEnPng';

// Teintes sobres, toutes lisibles sur papier blanc.
const COULEURS = ['#24435C', '#1C2226', '#1F5A46', '#7A2E2E', '#5B3A6B', '#8A4B16'];

const MaQuittance: React.FC = () => {
  const { t } = useTranslation();
  const [form, setForm] = useState<IdentiteAgence | null>(null);
  const [modifiable, setModifiable] = useState(false);
  const [erreur, setErreur] = useState(false);
  const [enCours, setEnCours] = useState<'' | 'enregistrer' | 'exemple'>('');

  useEffect(() => {
    let actif = true;
    quittanceApi.identite()
      .then(({ modifiable: m, ...i }) => { if (actif) { setForm(i); setModifiable(m); } })
      .catch(() => { if (actif) setErreur(true); });
    return () => { actif = false; };
  }, []);

  if (erreur) return <Card className="border-none shadow-xl"><p className="text-base-content/70">{t('settings.receipt.loadError')}</p></Card>;
  if (!form) return <div className="flex justify-center py-12"><Loader2 size={28} className="animate-spin text-primary" /></div>;

  const changer = (champ: keyof IdentiteAgence) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [champ]: e.target.value });

  const choisirLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fichier = e.target.files?.[0];
    e.target.value = ''; // sans cela, reprendre le même fichier ne déclencherait rien
    if (!fichier) return;
    try {
      const logo = await logoEnPng(fichier);
      setForm(f => f && { ...f, logo });
    } catch {
      toast.error(t('settings.receipt.logoError'));
    }
  };

  const enregistrer = async () => {
    setEnCours('enregistrer');
    try {
      await quittanceApi.enregistrerIdentite(form);
      toast.success(t('settings.receipt.saved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally { setEnCours(''); }
  };

  const voirExemple = async () => {
    setEnCours('exemple');
    try { await quittanceApi.voirExemple(form); }
    catch (err) { toast.error((err as Error).message); }
    finally { setEnCours(''); }
  };

  const adresse = [form.adresse, form.ville].filter(Boolean).join(', ');
  const contact = [form.telephone, form.email].filter(Boolean).join('  ·  ');

  return (
    <Card title={t('settings.receipt.title')} subtitle={t('settings.receipt.subtitle')} className="border-none shadow-xl">
      {!modifiable && <p className="mb-4 text-sm text-base-content/70">{t('settings.receipt.readOnly')}</p>}

      {/* Papier : reste blanc en mode sombre, comme le document imprimé. */}
      <div data-testid="apercu-entete" className="mb-6 rounded-lg border border-base-300 bg-white p-4 sm:p-6">
        <div className="flex items-start gap-4">
          {form.logo && <img src={form.logo} alt={t('settings.receipt.logo')} className="max-h-14 max-w-[35%] object-contain shrink-0" />}
          <div className="min-w-0">
            <p className="text-lg sm:text-xl font-bold break-words" style={{ color: form.couleur }}>{form.nom || t('settings.receipt.name')}</p>
            {adresse && <p className="text-xs text-[#4D565D] break-words">{adresse}</p>}
            {contact && <p className="text-xs text-[#4D565D] break-words">{contact}</p>}
          </div>
        </div>
        <div className="mt-4 border-t" style={{ borderColor: form.couleur }} />
      </div>

      <fieldset disabled={!modifiable} className="grid grid-cols-1 md:grid-cols-2 gap-6 min-w-0">
        <div className="md:col-span-2">
          <Input label={t('settings.receipt.name')} value={form.nom} maxLength={120} onChange={changer('nom')} />
        </div>
        <Input label={t('settings.receipt.address')} value={form.adresse || ''} maxLength={200} onChange={changer('adresse')} />
        <Input label={t('settings.receipt.city')} value={form.ville || ''} maxLength={80} onChange={changer('ville')} />
        <Input label={t('settings.receipt.phone')} value={form.telephone || ''} maxLength={60} onChange={changer('telephone')} />
        <Input label={t('settings.receipt.email')} type="email" value={form.email || ''} maxLength={120} onChange={changer('email')} />

        <div>
          <p className="text-sm font-medium mb-2">{t('settings.receipt.logo')}</p>
          <div className="flex flex-wrap items-center gap-2">
            {modifiable && (
              <label className="btn btn-outline btn-sm h-10 gap-2 focus-within:outline focus-within:outline-2 focus-within:outline-primary">
                <ImagePlus size={16} aria-hidden="true" />
                {t(form.logo ? 'settings.receipt.changeLogo' : 'settings.receipt.addLogo')}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={choisirLogo} />
              </label>
            )}
            {modifiable && form.logo && (
              <Button variant="ghost" className="h-10 flex items-center gap-2" onClick={() => setForm({ ...form, logo: null })}>
                <Trash2 size={16} /> {t('settings.receipt.removeLogo')}
              </Button>
            )}
          </div>
          <p className="mt-2 text-xs text-base-content/60">{t('settings.receipt.logoHint')}</p>
        </div>

        <div>
          <p className="text-sm font-medium mb-2">{t('settings.receipt.color')}</p>
          <div className="flex flex-wrap items-center gap-2">
            {COULEURS.map(c => (
              <button key={c} type="button" aria-label={c} aria-pressed={form.couleur.toUpperCase() === c}
                onClick={() => setForm({ ...form, couleur: c })} style={{ backgroundColor: c }}
                className={`h-9 w-9 rounded-full border-2 border-base-100 ${form.couleur.toUpperCase() === c ? 'ring-2 ring-primary' : 'ring-1 ring-base-300'}`} />
            ))}
            <input type="color" value={form.couleur} onChange={changer('couleur')} aria-label={t('settings.receipt.otherColor')}
              title={t('settings.receipt.otherColor')} className="h-9 w-12 cursor-pointer rounded border border-base-300 bg-transparent" />
          </div>
          <p className="mt-2 text-xs text-base-content/60">{t('settings.receipt.colorHint')}</p>
        </div>
      </fieldset>

      {modifiable && (
        <div className="mt-8 flex flex-col sm:flex-row sm:justify-end gap-3">
          <Button variant="ghost" className="flex items-center justify-center gap-2" onClick={voirExemple} disabled={!!enCours}>
            {enCours === 'exemple' ? <Loader2 size={18} className="animate-spin" /> : <Eye size={18} />} {t('settings.receipt.example')}
          </Button>
          <Button variant="primary" className="flex items-center justify-center gap-2" onClick={enregistrer} disabled={!!enCours}>
            {enCours === 'enregistrer' ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />} {t('settings.receipt.save')}
          </Button>
        </div>
      )}
    </Card>
  );
};

export default MaQuittance;
