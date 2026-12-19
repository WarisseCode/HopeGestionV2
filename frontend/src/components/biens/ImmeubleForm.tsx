// frontend/src/components/biens/ImmeubleForm.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Building2, MapPin, Users, Image as ImageIcon,
  Save, Plus, Trash2, Star, Check,
  ArrowRight, ArrowLeft, Info,
  Video, FileImage, ChevronRight, Layers, KeyRound, Globe
} from 'lucide-react';
import Button from '../ui/Button';
import Input from '../ui/Input';
import Select from '../ui/Select';
import ImageUpload from '../ui/ImageUpload';
import type { Immeuble } from '../../api/bienApi';
import type { ModeLocation, DetailSupplementaire } from '@hopegestion/shared-types';
import type { Proprietaire, Utilisateur } from '../../api/accountApi';
import { useUser } from '../../contexts/UserContext';
import { LOT_EQUIPEMENTS } from '../../utils/lotEquipements';
import { parseNumberInput, numberToDraft, type NumberRule } from '../../utils/numberInput';

// ─── Types ─────────────────────────────────────────────────────────────────────

interface ImmeubleFormProps {
  immeuble: Partial<Immeuble>;
  proprietaires: Proprietaire[];
  gestionnaires?: Utilisateur[];
  onSave: (immeuble: Partial<Immeuble>) => Promise<void>;
  onSaveAndAddLots?: (immeuble: Partial<Immeuble>) => Promise<void>;
  onCancel: () => void;
  loading?: boolean;
}

// ─── Constants ─────────────────────────────────────────────────────────────────

const STEPS = [
  {
    id: 0,
    title: 'Identité',
    subtitle: 'Informations générales du bien',
    icon: Building2,
    required: true,
  },
  {
    id: 1,
    title: 'Localisation',
    subtitle: 'Adresse et coordonnées',
    icon: MapPin,
    required: true,
  },
  {
    id: 2,
    title: 'Gestion',
    subtitle: 'Propriétaire et gestionnaire',
    icon: Users,
    required: true,
  },
  {
    id: 3,
    title: 'Médias',
    subtitle: 'Photos et paramètres',
    icon: ImageIcon,
    required: false,
  },
];

const TYPES_IMMEUBLE = [
  { value: 'Maison',     label: 'Maison' },
  { value: 'Immeuble',  label: 'Immeuble collectif' },
  { value: 'Résidence', label: 'Résidence' },
  { value: 'Commerce',  label: 'Commerce' },
  { value: 'Villa',     label: 'Villa' },
];

const COUNTRIES = [
  'Bénin', 'Togo', "Côte d'Ivoire", 'Sénégal', 'Mali',
  'Burkina Faso', 'Niger', 'Ghana', 'Nigéria', 'Cameroun',
  'Gabon', 'Congo', 'France', 'Autre',
];

// Deux façons de louer un immeuble. « entier » : un seul locataire pour tout l'immeuble ;
// l'API crée alors un lot technique qui porte le bail, les paiements et les réservations.
const MODES_LOCATION: { value: ModeLocation; title: string; description: string; icon: typeof Layers }[] = [
  {
    value: 'lots',
    title: 'Location par lots',
    description: "L'immeuble contient un ou plusieurs lots (appartements, bureaux…), chacun loué à son locataire.",
    icon: Layers,
  },
  {
    value: 'entier',
    title: 'Location en entier',
    description: "L'immeuble est loué en entier à un seul locataire (entreprise, institution…). Il n'a pas de lots.",
    icon: KeyRound,
  },
];

// ─── Validation ────────────────────────────────────────────────────────────────

const validateField = (field: string, value: any, data?: Partial<Immeuble>): string => {
  switch (field) {
    case 'nom':        return !value?.trim() ? "Le nom de l'immeuble est requis" : '';
    // Un immeuble loué en entier n'a pas de lots à déclarer.
    case 'total_lots': return data?.modeLocation === 'entier' ? ''
      : (!value || value < 1) ? 'Le nombre de lots est requis (min. 1)' : '';
    case 'ville':      return !value?.trim() ? 'La ville est requise' : '';
    case 'owner_id':   return !value ? 'Le propriétaire est requis' : '';
    default:           return '';
  }
};

// Champs numériques saisis en texte libre (cf. utils/numberInput) : le texte tapé est gardé
// tel quel dans `drafts` (vide autorisé, lettres signalées) et converti à l'enregistrement.
type NumField = 'nombre_etages' | 'total_lots' | 'loyer' | 'superficie' | 'nbPieces' | 'nbChambres' | 'nbSallesBain';
const NUM_RULES: Record<NumField, NumberRule> = {
  nombre_etages: { max: 200 },
  total_lots:    { max: 10000 },
  loyer:         { max: 10_000_000_000 },
  superficie:    { decimal: true, max: 1_000_000 },
  nbPieces:      { max: 999 },
  nbChambres:    { max: 999 },
  nbSallesBain:  { max: 999 },
};
// Immeuble loué en entier : caractéristiques à renseigner obligatoirement.
const ENTIER_REQUIRED: { field: NumField; message: string }[] = [
  { field: 'loyer',      message: 'Le loyer mensuel est requis' },
  { field: 'superficie', message: 'La superficie est requise' },
  { field: 'nbChambres', message: 'Le nombre de chambres est requis (0 si aucune)' },
];
const DETAILS_MAX = 20;

type Drafts = Record<NumField, string>;
const buildDrafts = (im: Partial<Immeuble>): Drafts => {
  const loc = im.locationEntier;
  return {
    // Vide = 0 (plain-pied) ; « 0 » affiché par défaut, mais effaçable.
    nombre_etages: numberToDraft(im.nombre_etages ?? 0),
    total_lots:    im.total_lots ? numberToDraft(im.total_lots) : '',
    // Loyer et superficie à 0 = pas encore renseignés (lot technique tout juste créé).
    loyer:         loc?.loyer ? numberToDraft(loc.loyer) : '',
    superficie:    loc?.superficie ? numberToDraft(loc.superficie) : '',
    nbPieces:      numberToDraft(loc?.nbPieces),
    nbChambres:    numberToDraft(loc?.nbChambres),
    nbSallesBain:  numberToDraft(loc?.nbSallesBain),
  };
};

const STEP_REQUIRED_FIELDS: Record<number, string[]> = {
  0: ['nom', 'total_lots'],
  1: ['ville'],
  2: ['owner_id'],
};

// ─── Component ─────────────────────────────────────────────────────────────────

const ImmeubleForm: React.FC<ImmeubleFormProps> = ({
  immeuble,
  proprietaires,
  gestionnaires = [],
  onSave,
  onSaveAndAddLots,
  onCancel,
  loading = false,
}) => {
  const { user } = useUser();

  const [currentStep, setCurrentStep] = useState(0);
  const [direction, setDirection]     = useState(0);
  const [touched, setTouched]         = useState<Record<string, boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const buildDefaults = (base: Partial<Immeuble> = {}): Partial<Immeuble> => ({
    type:          'Immeuble',
    nombre_etages: 0,
    statut:        'actif',
    pays:          'Bénin',
    modeLocation:  'lots',
    publie:        false,
    photosPubliques: [],
    videoPublique: false,
    ...base,
  });

  const [formData, setFormData] = useState<Partial<Immeuble>>(buildDefaults(immeuble));
  const [photoPreviews, setPhotoPreviews] = useState<string[]>(immeuble.photos || []);
  const [drafts, setDrafts] = useState<Drafts>(() => buildDrafts(immeuble));
  // Immeuble entier : équipements cochés et détails libres (« Garage : 2 places »).
  const [equipements, setEquipements] = useState<string[]>(immeuble.locationEntier?.equipements ?? []);
  const [details, setDetails] = useState<DetailSupplementaire[]>(immeuble.locationEntier?.details ?? []);

  // ── Effects ───────────────────────────────────────────────────────────────

  useEffect(() => {
    const updated = buildDefaults(immeuble);

    if (!updated.owner_id && proprietaires.length === 1) {
      updated.owner_id = proprietaires[0].id;
    }

    // Pré-sélection du gestionnaire à la création : l'utilisateur connecté est le cas
    // courant (on crée un immeuble que l'on gère soi-même). Il reste libre de choisir
    // un autre gestionnaire ou « Géré directement par le propriétaire ».
    // Distinction volontaire undefined / null : `undefined` = pas encore choisi,
    // `null` = « le propriétaire gère » sélectionné explicitement. Le test strict
    // évite donc d'écraser ce choix. On ne pré-remplit qu'en création, et seulement
    // si l'utilisateur figure bien dans la liste des gestionnaires assignables.
    if (!immeuble.id
        && updated.gestionnaire_id === undefined
        && user?.id
        && gestionnaires.some(g => g.id === user.id)) {
      updated.gestionnaire_id = user.id;
    }

    if (!updated.photo && immeuble.photos && immeuble.photos.length > 0) {
      updated.photo = immeuble.photos[0];
    }

    setFormData(updated);
    setPhotoPreviews(immeuble.photos || []);
    setDrafts(buildDrafts(immeuble));
    setEquipements(immeuble.locationEntier?.equipements ?? []);
    setDetails(immeuble.locationEntier?.details ?? []);
  }, [immeuble.id, proprietaires.length, gestionnaires.length, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const isEntierMode = formData.modeLocation === 'entier';

  // ── Handlers ──────────────────────────────────────────────────────────────

  const handleChange = useCallback((field: keyof Immeuble, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    setFieldErrors(prev => ({ ...prev, [field]: '' }));
  }, []);

  const handleBlur = useCallback((field: string) => {
    setTouched(prev => ({ ...prev, [field]: true }));
    const error = validateField(field, (formData as any)[field], formData);
    setFieldErrors(prev => ({ ...prev, [field]: error }));
  }, [formData]);

  const getError = (field: string) =>
    touched[field] ? fieldErrors[field] || '' : '';

  // ── Champs numériques (texte libre) ──────────────────────────────────────

  const numParsed = (f: NumField) => parseNumberInput(drafts[f], NUM_RULES[f]);

  const setDraft = (f: NumField, raw: string) => {
    setDrafts(prev => ({ ...prev, [f]: raw }));
    // Étages et nombre de lots restent aussi dans formData (validation et récapitulatif existants).
    if (f === 'nombre_etages' || f === 'total_lots') {
      const { value } = parseNumberInput(raw, NUM_RULES[f]);
      handleChange(f, f === 'nombre_etages' ? (value ?? 0) : (value ?? undefined));
    }
  };

  // Erreur d'un champ numérique : format (affichée tout de suite), puis champ obligatoire
  // manquant (affichée une fois le champ quitté ou après « Suivant »).
  const numError = (f: NumField): string => {
    const { value, error } = numParsed(f);
    if (error) return error;
    if (f === 'total_lots') return getError('total_lots');
    const required = isEntierMode && ENTIER_REQUIRED.find(r => r.field === f);
    if (required && touched[f] && (value === null || (f === 'loyer' && value === 0))) return required.message;
    return '';
  };

  const updateDetail = (index: number, key: keyof DetailSupplementaire, value: string) =>
    setDetails(prev => prev.map((d, i) => (i === index ? { ...d, [key]: value } : d)));
  const addDetail = () => setDetails(prev => (prev.length >= DETAILS_MAX ? prev : [...prev, { label: '', valeur: '' }]));
  const removeDetail = (index: number) => setDetails(prev => prev.filter((_, i) => i !== index));

  // Photo gallery handlers
  const handlePhotoAdd = (url: string) => {
    if (photoPreviews.length >= 10 || photoPreviews.includes(url)) return;
    const newPhotos = [...photoPreviews, url];
    setPhotoPreviews(newPhotos);
    handleChange('photos', newPhotos);
    // Immeuble entier : une nouvelle photo est cochée « publique » par défaut (décochable).
    if (formData.modeLocation === 'entier') {
      handleChange('photosPubliques', [...(formData.photosPubliques || []), url]);
    }
    // Chaque nouvel upload devient la photo principale
    handleChange('photo', url);
  };

  const handlePhotoRemove = (index: number) => {
    const removed   = photoPreviews[index];
    const newPhotos = photoPreviews.filter((_, i) => i !== index);
    setPhotoPreviews(newPhotos);
    handleChange('photos', newPhotos);
    handleChange('photosPubliques', (formData.photosPubliques || []).filter(p => p !== removed));
    if (formData.photo === removed) {
      handleChange('photo', newPhotos.length > 0 ? newPhotos[0] : '');
    }
  };

  const handleSetMainPhoto = (url: string) => {
    handleChange('photo', url);
    const newPhotos = [url, ...photoPreviews.filter(p => p !== url)];
    setPhotoPreviews(newPhotos);
    handleChange('photos', newPhotos);
  };

  const togglePhotoPublique = (url: string) => {
    const current = formData.photosPubliques || [];
    handleChange('photosPubliques', current.includes(url)
      ? current.filter(p => p !== url)
      : [...current, url]);
  };

  // ── Step navigation ───────────────────────────────────────────────────────

  // Étape 1 : saisies numériques invalides et caractéristiques obligatoires d'un immeuble entier.
  const step0Problems = (): string[] => {
    const problems: string[] = [];
    const visible: NumField[] = isEntierMode
      ? ['nombre_etages', 'loyer', 'superficie', 'nbPieces', 'nbChambres', 'nbSallesBain']
      : ['nombre_etages', 'total_lots'];
    visible.forEach(f => { if (numParsed(f).error) problems.push(numParsed(f).error); });
    if (isEntierMode) {
      ENTIER_REQUIRED.forEach(({ field, message }) => {
        const { value, error } = numParsed(field);
        if (!error && (value === null || (field === 'loyer' && value === 0))) problems.push(message);
      });
      if (details.some(d => !d.label.trim() && (d.valeur || '').trim())) {
        problems.push('Chaque détail ajouté doit avoir un nom');
      }
    }
    return [...new Set(problems)];
  };

  const isStepValid = (step = currentStep): boolean => {
    if (step === 0 && step0Problems().length > 0) return false;
    const fields = STEP_REQUIRED_FIELDS[step];
    if (!fields) return true;
    return fields.every(f => !validateField(f, (formData as any)[f], formData));
  };

  // Messages des champs requis manquants de l'étape courante (affichés près de « Suivant »)
  const stepMissing = [...new Set([
    ...(STEP_REQUIRED_FIELDS[currentStep] || [])
      .map(f => validateField(f, formData[f as keyof typeof formData], formData)),
    ...(currentStep === 0 ? step0Problems() : []),
  ].filter(Boolean))];

  const handleNext = () => {
    const fields = STEP_REQUIRED_FIELDS[currentStep] || [];
    const newErrors: Record<string, string> = {};
    const newTouched: Record<string, boolean> = {};

    fields.forEach(f => {
      const err = validateField(f, (formData as any)[f], formData);
      if (err) newErrors[f] = err;
      newTouched[f] = true;
    });

    // Immeuble entier : afficher les erreurs des caractéristiques obligatoires.
    if (currentStep === 0 && isEntierMode) ENTIER_REQUIRED.forEach(r => { newTouched[r.field] = true; });

    setFieldErrors(prev => ({ ...prev, ...newErrors }));
    setTouched(prev => ({ ...prev, ...newTouched }));
    if (Object.keys(newErrors).length > 0) return;
    if (currentStep === 0 && step0Problems().length > 0) return;

    setDirection(1);
    setCurrentStep(prev => Math.min(prev + 1, STEPS.length - 1));
  };

  const handlePrev = () => {
    setDirection(-1);
    setCurrentStep(prev => Math.max(prev - 1, 0));
  };

  const handleSkip = () => {
    setDirection(1);
    setCurrentStep(prev => Math.min(prev + 1, STEPS.length - 1));
  };

  const goToStep = (step: number) => {
    const reachable = step < currentStep
      || step === currentStep
      || (step === currentStep + 1 && isStepValid());
    if (!reachable) return;
    setDirection(step > currentStep ? 1 : -1);
    setCurrentStep(step);
  };

  // Données envoyées à l'API : champs numériques convertis (vide = 0 étage), et pour un
  // immeuble entier ses caractéristiques (enregistrées par l'API sur son lot technique).
  const buildPayload = (): Partial<Immeuble> => {
    const { locationEntier: _ignored, ...rest } = formData; // eslint-disable-line @typescript-eslint/no-unused-vars
    const payload: Partial<Immeuble> = {
      ...rest,
      nombre_etages: numParsed('nombre_etages').value ?? 0,
      total_lots: isEntierMode ? rest.total_lots : (numParsed('total_lots').value ?? undefined),
    };
    if (isEntierMode) {
      payload.locationEntier = {
        loyer:        numParsed('loyer').value,
        superficie:   numParsed('superficie').value,
        nbPieces:     numParsed('nbPieces').value,
        nbChambres:   numParsed('nbChambres').value,
        nbSallesBain: numParsed('nbSallesBain').value,
        equipements,
        // Lignes laissées vides : ignorées.
        details: details
          .map(d => ({ label: d.label.trim(), valeur: (d.valeur || '').trim() }))
          .filter(d => d.label)
          .map(d => (d.valeur ? d : { label: d.label })),
      };
    }
    return payload;
  };

  const handleSubmit = async (addLots = false) => {
    const payload = buildPayload();
    if (addLots && onSaveAndAddLots) await onSaveAndAddLots(payload);
    else await onSave(payload);
  };

  // ── Derived values ────────────────────────────────────────────────────────

  const progress   = ((currentStep + 1) / STEPS.length) * 100;
  const isLastStep = currentStep === STEPS.length - 1;
  const isOptional = !STEPS[currentStep].required && !isLastStep;

  const isEntier = isEntierMode;
  // Le type d'immeuble change sur un immeuble existant : l'API vérifie les lots et baux.
  const modeChanged = !!immeuble.id && (immeuble.modeLocation || 'lots') !== (formData.modeLocation || 'lots');
  const ownerLabel = (p: Proprietaire) =>
    p.type === 'individual' ? `${p.nom} ${p.prenom || ''}`.trim() : p.nom;

  const slide = {
    enter:  (d: number) => ({ x: d > 0 ? 56 : -56, opacity: 0 }),
    center: { x: 0, opacity: 1 },
    exit:   (d: number) => ({ x: d < 0 ? 56 : -56, opacity: 0 }),
  };

  // ─────────────────────────────────────────────────────────────────────────
  // Render — conserve la structure flex-col full-height pour le scroll interne
  // ─────────────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-base-100">

      {/* ── Header : titre + stepper + progress ─────────────────────────── */}
      <div className="px-6 pt-5 pb-4 border-b border-base-200 flex-shrink-0">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h2 className="text-lg font-bold text-base-content leading-snug">
              {immeuble.id ? "Modifier l'immeuble" : 'Nouvel immeuble'}
            </h2>
            <p className="text-sm text-base-content/50 mt-0.5">
              {STEPS[currentStep].subtitle}
            </p>
          </div>
        </div>

        {/* Progress bar */}
        <div className="space-y-1 mb-4">
          <div className="flex justify-between text-xs text-base-content/40">
            <span className="font-medium">{STEPS[currentStep].title}</span>
            <span>Étape {currentStep + 1} / {STEPS.length}</span>
          </div>
          <div className="w-full h-1.5 bg-base-200 rounded-full overflow-hidden">
            <motion.div
              className="h-full bg-primary rounded-full"
              animate={{ width: `${progress}%` }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
            />
          </div>
        </div>

        {/* Stepper tabs */}
        <div className="flex gap-1.5" role="tablist" aria-label="Étapes du formulaire">
          {STEPS.map((step, index) => {
            const StepIcon  = step.icon;
            const completed = currentStep > index;
            const current   = currentStep === index;
            const reachable = index <= currentStep
              || (index === currentStep + 1 && isStepValid());

            return (
              <button
                key={step.id}
                type="button"
                role="tab"
                aria-current={current ? "true" : undefined}
                aria-label={`${step.title}${completed ? ' — complété' : ''}`}
                onClick={() => goToStep(step.id)}
                disabled={!reachable}
                className={[
                  'flex-1 flex flex-col items-center gap-1 py-2 px-1 rounded-xl text-xs font-medium transition-all',
                  'focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none',
                  current   ? 'bg-primary text-primary-content shadow-sm' : '',
                  completed ? 'bg-success/10 text-success cursor-pointer hover:bg-success/20' : '',
                  !current && !completed ? 'text-base-content/35' : '',
                  !reachable ? 'cursor-default' : '',
                ].join(' ')}
              >
                <div className={[
                  'w-6 h-6 rounded-full flex items-center justify-center',
                  current   ? 'bg-white/20' : '',
                  completed ? 'bg-success text-white' : '',
                ].join(' ')}>
                  {completed ? <Check size={13} /> : <StepIcon size={13} />}
                </div>
                <span className="hidden sm:block leading-none">{step.title}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Scrollable content ───────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="max-w-2xl mx-auto p-6 pb-8">
          <AnimatePresence mode="wait" custom={direction}>
            <motion.div
              key={currentStep}
              custom={direction}
              variants={slide}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.2, ease: 'easeInOut' }}
            >

              {/* ════════════ STEP 0 — IDENTITÉ ════════════ */}
              {currentStep === 0 && (
                <div className="space-y-5">

                  <Input
                    label="Nom de l'immeuble"
                    placeholder="Ex : Résidence Les Palmiers"
                    value={formData.nom || ''}
                    onChange={e => handleChange('nom', e.target.value)}
                    onBlur={() => handleBlur('nom')}
                    required
                    startIcon={<Building2 size={16} />}
                    error={getError('nom')}
                  />

                  {/* Type de location : par lots, ou en entier à un seul locataire */}
                  <fieldset>
                    <legend className="block text-sm font-semibold text-base-content/80 mb-1.5">
                      Comment cet immeuble est-il loué ? <span className="text-error">*</span>
                    </legend>
                    <div role="radiogroup" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {MODES_LOCATION.map(mode => {
                        const selected = (formData.modeLocation || 'lots') === mode.value;
                        const ModeIcon = mode.icon;
                        return (
                          <label
                            key={mode.value}
                            className={[
                              'flex items-start gap-3 p-3.5 rounded-xl border-2 cursor-pointer transition-all',
                              'focus-within:ring-2 focus-within:ring-primary/30',
                              selected ? 'border-primary bg-primary/5' : 'border-base-300 hover:border-base-content/30',
                            ].join(' ')}
                          >
                            <input
                              type="radio"
                              name="modeLocation"
                              value={mode.value}
                              checked={selected}
                              onChange={() => handleChange('modeLocation', mode.value)}
                              className="radio radio-primary radio-sm mt-0.5"
                            />
                            <span className="min-w-0">
                              <span className="flex items-center gap-1.5 text-sm font-semibold text-base-content">
                                <ModeIcon size={15} aria-hidden="true" /> {mode.title}
                              </span>
                              <span className="block text-xs text-base-content/60 mt-0.5 leading-snug">
                                {mode.description}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    {modeChanged && (
                      <p role="status" className="flex items-start gap-1.5 mt-2 text-xs text-base-content/70">
                        <Info size={14} className="shrink-0 mt-px text-info" />
                        <span>
                          {isEntier
                            ? "Possible seulement si l'immeuble n'a encore aucun lot."
                            : "Possible seulement s'il n'y a pas de bail ni de réservation en cours. La fiche de location de l'immeuble sera mise à la corbeille."}
                        </span>
                      </p>
                    )}
                  </fieldset>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Select
                      label="Type de bien"
                      value={formData.type || 'Immeuble'}
                      onChange={e => handleChange('type', e.target.value)}
                      options={TYPES_IMMEUBLE}
                      required
                    />
                    <Input
                      label="Nombre d'étages"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="0"
                      value={drafts.nombre_etages}
                      onChange={e => setDraft('nombre_etages', e.target.value)}
                      error={numError('nombre_etages')}
                      helperText="0 ou vide si plain-pied"
                    />
                  </div>

                  {isEntier ? (
                    /* Immeuble loué en entier : ce qui s'affiche sur la page « Biens disponibles ».
                       L'API l'enregistre sur la fiche de location (lot technique) de l'immeuble. */
                    <section className="space-y-4 rounded-2xl border-2 border-base-300 p-4">
                      <div>
                        <h3 className="text-sm font-semibold text-base-content">Caractéristiques de la location</h3>
                        <p className="text-xs text-base-content/60 mt-0.5">
                          Affichées sur la page « Biens disponibles » quand l'immeuble est publié.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Input
                          amount
                          label="Loyer mensuel (FCFA)"
                          placeholder="Ex : 900 000"
                          value={drafts.loyer}
                          onChange={e => setDraft('loyer', e.target.value)}
                          onBlur={() => setTouched(prev => ({ ...prev, loyer: true }))}
                          required
                          error={numError('loyer')}
                        />
                        <Input
                          label="Superficie (m²)"
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="Ex : 450"
                          value={drafts.superficie}
                          onChange={e => setDraft('superficie', e.target.value)}
                          onBlur={() => setTouched(prev => ({ ...prev, superficie: true }))}
                          required
                          error={numError('superficie')}
                        />
                      </div>

                      <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-3">
                        <Input
                          label="Chambres"
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          placeholder="Ex : 4"
                          value={drafts.nbChambres}
                          onChange={e => setDraft('nbChambres', e.target.value)}
                          onBlur={() => setTouched(prev => ({ ...prev, nbChambres: true }))}
                          required
                          error={numError('nbChambres')}
                        />
                        <Input
                          label="Pièces"
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          placeholder="Ex : 12"
                          value={drafts.nbPieces}
                          onChange={e => setDraft('nbPieces', e.target.value)}
                          error={numError('nbPieces')}
                        />
                        <Input
                          label="Salles de bain"
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          placeholder="Ex : 3"
                          value={drafts.nbSallesBain}
                          onChange={e => setDraft('nbSallesBain', e.target.value)}
                          error={numError('nbSallesBain')}
                        />
                      </div>

                      {/* Équipements : mêmes cases que pour un lot */}
                      <fieldset>
                        <legend className="block text-sm font-semibold text-base-content/80 mb-1.5">
                          Équipements
                        </legend>
                        <div className="grid grid-cols-1 min-[400px]:grid-cols-2 sm:grid-cols-3 gap-2">
                          {LOT_EQUIPEMENTS.map(eq => {
                            const checked = equipements.includes(eq.code);
                            return (
                              <label
                                key={eq.code}
                                className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2.5 text-sm cursor-pointer transition-colors
                                  ${checked ? 'border-primary bg-primary/10 text-base-content' : 'border-base-300 text-base-content/80 hover:border-primary/50'}`}
                              >
                                <input
                                  type="checkbox"
                                  className="checkbox checkbox-primary checkbox-sm"
                                  checked={checked}
                                  onChange={() => setEquipements(prev => (checked
                                    ? prev.filter(c => c !== eq.code)
                                    : [...prev, eq.code]))}
                                />
                                <span>{eq.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>

                      {/* Détails libres : le gestionnaire nomme ce qu'il veut mettre en avant */}
                      <fieldset>
                        <legend className="block text-sm font-semibold text-base-content/80 mb-0.5">
                          Autres détails <span className="font-normal text-base-content/50">(facultatif)</span>
                        </legend>
                        <p className="text-xs text-base-content/60 mb-2">
                          Ex : Garage — 2 places, Entretien — inclus, Groupe électrogène.
                        </p>
                        <div className="space-y-2">
                          {details.map((d, i) => (
                            <div key={i} className="flex flex-col sm:flex-row gap-2 sm:items-start p-2 sm:p-0 rounded-xl border border-base-300 sm:border-0">
                              <div className="flex-1 min-w-0">
                                <Input
                                  aria-label={`Nom du détail ${i + 1}`}
                                  placeholder="Nom (ex : Garage)"
                                  maxLength={60}
                                  value={d.label}
                                  onChange={e => updateDetail(i, 'label', e.target.value)}
                                  error={!d.label.trim() && (d.valeur || '').trim() ? 'Donnez un nom à ce détail' : ''}
                                />
                              </div>
                              <div className="flex-1 min-w-0">
                                <Input
                                  aria-label={`Valeur du détail ${i + 1}`}
                                  placeholder="Valeur, facultatif (ex : 2 places)"
                                  maxLength={120}
                                  value={d.valeur || ''}
                                  onChange={e => updateDetail(i, 'valeur', e.target.value)}
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => removeDetail(i)}
                                className="btn btn-ghost btn-sm text-error self-end sm:self-auto sm:mt-1.5 gap-1"
                                aria-label={`Supprimer le détail ${d.label || i + 1}`}
                              >
                                <Trash2 size={16} /> <span className="sm:hidden">Supprimer</span>
                              </button>
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={addDetail}
                          disabled={details.length >= DETAILS_MAX}
                          className="btn btn-outline btn-sm btn-primary gap-1.5 mt-2"
                        >
                          <Plus size={15} /> Ajouter un détail
                        </button>
                      </fieldset>
                    </section>
                  ) : (
                    <Input
                      label="Nombre total de lots"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="Ex : 12"
                      value={drafts.total_lots}
                      onChange={e => setDraft('total_lots', e.target.value)}
                      onBlur={() => handleBlur('total_lots')}
                      required
                      error={numError('total_lots')}
                      helperText="Nombre total d'appartements / locaux dans ce bien"
                    />
                  )}

                  {/* Description */}
                  <div>
                    <label className="block text-sm font-semibold text-base-content/80 mb-1.5">
                      Description
                    </label>
                    <div className="rounded-xl border-2 border-base-300 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 transition-all bg-base-100">
                      <textarea
                        className="w-full px-4 py-3 text-sm bg-transparent border-0 focus:ring-0 focus:outline-none resize-none placeholder:text-base-content/50 text-base-content"
                        rows={4}
                        value={formData.description || ''}
                        onChange={e => handleChange('description', e.target.value)}
                        placeholder="Équipements, atouts, informations complémentaires…"
                      />
                    </div>
                  </div>

                  <p className="text-xs text-base-content/40">
                    Les champs marqués <span className="text-error">*</span> sont obligatoires.
                  </p>
                </div>
              )}

              {/* ════════════ STEP 1 — LOCALISATION ════════════ */}
              {currentStep === 1 && (
                <div className="space-y-5">

                  <Input
                    label="Adresse complète"
                    placeholder="Ex : 123 Rue de la Paix"
                    value={formData.adresse || ''}
                    onChange={e => handleChange('adresse', e.target.value)}
                    startIcon={<MapPin size={16} />}
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label="Quartier"
                      placeholder="Ex : Akpakpa"
                      value={formData.quartier || ''}
                      onChange={e => handleChange('quartier', e.target.value)}
                    />
                    <Input
                      label="Ville"
                      placeholder="Ex : Cotonou"
                      value={formData.ville || ''}
                      onChange={e => handleChange('ville', e.target.value)}
                      onBlur={() => handleBlur('ville')}
                      required
                      error={getError('ville')}
                    />
                  </div>

                  <Select
                    label="Pays"
                    value={formData.pays || 'Bénin'}
                    onChange={e => handleChange('pays', e.target.value)}
                    options={COUNTRIES.map(c => ({ value: c, label: c }))}
                  />

                  {/* GPS optionnel */}
                  <div>
                    <div className="flex items-start gap-2.5 p-3.5 bg-base-200 rounded-xl mb-3">
                      <Info size={15} className="text-base-content/50 mt-0.5 flex-shrink-0" />
                      <p className="text-sm text-base-content/60 leading-snug">
                        Les coordonnées GPS sont <strong>facultatives</strong> et permettront
                        d'afficher le bien sur une carte.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Input
                        label="Latitude"
                        type="number"
                        step="any"
                        placeholder="6.3702"
                        value={formData.latitude ?? ''}
                        onChange={e => handleChange('latitude',
                          e.target.value === '' ? null : parseFloat(e.target.value))}
                      />
                      <Input
                        label="Longitude"
                        type="number"
                        step="any"
                        placeholder="2.3912"
                        value={formData.longitude ?? ''}
                        onChange={e => handleChange('longitude',
                          e.target.value === '' ? null : parseFloat(e.target.value))}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* ════════════ STEP 2 — GESTION ════════════ */}
              {currentStep === 2 && (
                <div className="space-y-5">

                  {/* Propriétaire */}
                  {proprietaires.length === 0 ? (
                    <div className="flex items-start gap-3 p-4 bg-error/5 border border-error/20 rounded-xl">
                      <Info size={16} className="text-error mt-0.5 flex-shrink-0" />
                      <div>
                        <p className="text-sm font-semibold text-error">Aucun propriétaire trouvé</p>
                        <p className="text-xs text-error/70 mt-0.5">
                          Vous devez d'abord créer un profil propriétaire.
                        </p>
                      </div>
                    </div>
                  ) : proprietaires.length === 1 ? (
                    <div className="flex items-center justify-between p-4 bg-success/5 border border-success/20 rounded-xl">
                      <div>
                        <p className="text-xs font-semibold text-success/80 uppercase tracking-wide">
                          Propriétaire assigné
                        </p>
                        <p className="font-bold text-base-content mt-0.5">
                          {ownerLabel(proprietaires[0])}
                        </p>
                      </div>
                      <Check size={18} className="text-success" />
                    </div>
                  ) : (
                    <Select
                      label="Propriétaire"
                      required
                      placeholder="Sélectionner un propriétaire…"
                      value={formData.owner_id ?? ''}
                      onChange={e => handleChange('owner_id',
                        e.target.value ? parseInt(e.target.value) : undefined)}
                      options={proprietaires.map(p => ({
                        value: p.id,
                        label: ownerLabel(p),
                      }))}
                      error={getError('owner_id')}
                    />
                  )}

                  {/* Gestionnaire — pré-rempli avec l'utilisateur connecté (cf. effet ci-dessus).
                      Le choix « Géré directement par le propriétaire » vient du placeholder de
                      Select, rendu comme <option value="">, et ne doit PAS être répété dans
                      `options` sous peine de doubler l'entrée dans la liste. */}
                  {gestionnaires.length > 0 && (
                    <Select
                      label="Gestionnaire"
                      placeholder="Géré directement par le propriétaire"
                      value={formData.gestionnaire_id ?? ''}
                      onChange={e => handleChange('gestionnaire_id',
                        e.target.value ? parseInt(e.target.value) : null)}
                      options={gestionnaires.map(g => ({ value: g.id, label: g.nom }))}
                      helperText="Modifiable — choisissez « Géré directement par le propriétaire » si personne ne gère le bien"
                    />
                  )}

                  {/* Rappel des données saisies */}
                  {(formData.nom || formData.ville) && (
                    <div className="p-4 bg-base-200 rounded-xl space-y-2">
                      <p className="text-xs font-semibold text-base-content/50 uppercase tracking-wide">
                        Récapitulatif partiel
                      </p>
                      <div className="grid grid-cols-2 gap-3 text-sm">
                        <div>
                          <p className="text-[11px] text-base-content/50">Nom</p>
                          <p className="font-medium truncate">{formData.nom || '—'}</p>
                        </div>
                        <div>
                          <p className="text-[11px] text-base-content/50">Type</p>
                          <p className="font-medium">{formData.type}</p>
                        </div>
                        <div>
                          <p className="text-[11px] text-base-content/50">Localisation</p>
                          <p className="font-medium truncate">
                            {[formData.quartier, formData.ville, formData.pays]
                              .filter(Boolean).join(', ') || '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-base-content/50">{isEntier ? 'Location' : 'Lots'}</p>
                          <p className="font-medium">{isEntier ? 'En entier' : formData.total_lots ?? '—'}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {[{ label: 'Identité', step: 0 }, { label: 'Localisation', step: 1 }].map(
                          ({ label, step }) => (
                            <button
                              key={step}
                              type="button"
                              onClick={() => goToStep(step)}
                              className="text-xs text-base-content/50 hover:text-primary flex items-center gap-1 transition-colors"
                            >
                              <ChevronRight size={11} /> Modifier {label}
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ════════════ STEP 3 — MÉDIAS ════════════ */}
              {currentStep === 3 && (
                <div className="space-y-6">

                  {/* Page publique : seuls les immeubles loués en entier y sont présentés */}
                  {isEntier ? (
                    <div className="p-4 rounded-xl border border-base-300 space-y-1.5">
                      <label className="flex items-start gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          className="toggle toggle-primary toggle-sm mt-0.5"
                          checked={formData.publie === true}
                          onChange={e => handleChange('publie', e.target.checked)}
                        />
                        <span>
                          <span className="flex items-center gap-1.5 text-sm font-semibold text-base-content">
                            <Globe size={15} aria-hidden="true" /> Publier sur la page « Biens disponibles »
                          </span>
                          <span className="block text-xs text-base-content/60 mt-0.5 leading-snug">
                            L'immeuble apparaît tant qu'il est libre, avec les photos et la vidéo cochées ci-dessous.
                          </span>
                        </span>
                      </label>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2.5 p-3.5 bg-base-200 rounded-xl">
                      <Info size={15} className="text-base-content/50 mt-0.5 flex-shrink-0" />
                      <p className="text-sm text-base-content/60 leading-snug">
                        Sur la page publique, ce sont les <strong>lots</strong> de cet immeuble qui sont présentés,
                        avec leurs propres photos.
                      </p>
                    </div>
                  )}

                  {/* Galerie photos */}
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <p className="text-sm font-semibold text-base-content flex items-center gap-2">
                        <FileImage size={15} /> Photos
                      </p>
                      <span className="text-xs text-base-content/40">
                        {photoPreviews.length} / 10 — cliquez
                        <Star size={10} className="inline mx-0.5 text-warning" fill="currentColor" />
                        pour définir la principale
                      </span>
                    </div>

                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                      {photoPreviews.map((url, index) => {
                        const isMain = url === formData.photo || (!formData.photo && index === 0);
                        return (
                          <div
                            key={index}
                            className={[
                              'relative group rounded-xl overflow-hidden aspect-square border-2 transition-all',
                              isMain ? 'border-primary shadow-md' : 'border-transparent hover:border-base-300',
                            ].join(' ')}
                          >
                            <img
                              src={url}
                              alt={`Photo ${index + 1}`}
                              className="w-full h-full object-cover"
                            />

                            {/* Actions overlay */}
                            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleSetMainPhoto(url)}
                                className="w-7 h-7 rounded-full bg-primary text-primary-content flex items-center justify-center hover:bg-primary/80 transition"
                                title="Définir comme principale"
                              >
                                <Star size={13} fill="currentColor" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePhotoRemove(index)}
                                className="w-7 h-7 rounded-full bg-error text-white flex items-center justify-center hover:bg-error/80 transition"
                                title="Supprimer"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>

                            {isMain && (
                              <div className="absolute bottom-0 w-full bg-primary text-primary-content text-[9px] font-bold text-center py-0.5 uppercase tracking-wide">
                                Principale
                              </div>
                            )}

                            {/* Immeuble entier : photo affichée ou non sur la page publique.
                                Toujours visible (pas seulement au survol) : utilisable au doigt. */}
                            {isEntier && (
                              <label
                                className="absolute top-1 left-1 flex items-center gap-1 px-1.5 py-1 rounded-lg bg-base-100/90 text-[10px] font-semibold text-base-content cursor-pointer shadow-sm"
                                title="Afficher sur la page publique"
                              >
                                <input
                                  type="checkbox"
                                  className="checkbox checkbox-primary checkbox-xs"
                                  checked={(formData.photosPubliques || []).includes(url)}
                                  onChange={() => togglePhotoPublique(url)}
                                  aria-label={`Photo ${index + 1} visible sur la page publique`}
                                />
                                Publique
                              </label>
                            )}
                          </div>
                        );
                      })}

                      {/* Zone d'ajout */}
                      {photoPreviews.length < 10 && (
                        <div className="aspect-square rounded-xl overflow-hidden border-2 border-dashed border-base-300 hover:border-primary/40 transition-colors bg-base-50">
                          <ImageUpload
                            onChange={handlePhotoAdd}
                            folder="property"
                            label=""
                            clearOnSuccess
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Compléments */}
                  <div className="space-y-3">
                    <p className="text-sm font-semibold text-base-content flex items-center gap-2">
                      <Video size={15} /> Compléments (optionnel)
                    </p>
                    <Input
                      label="URL Vidéo (YouTube / Vimeo)"
                      placeholder="https://…"
                      value={formData.video_url || ''}
                      onChange={e => handleChange('video_url', e.target.value)}
                      startIcon={<Video size={16} />}
                    />
                    {isEntier && formData.video_url && (
                      <label className="flex items-center gap-2 text-sm text-base-content/80 cursor-pointer">
                        <input
                          type="checkbox"
                          className="checkbox checkbox-primary checkbox-sm"
                          checked={formData.videoPublique === true}
                          onChange={e => handleChange('videoPublique', e.target.checked)}
                        />
                        Afficher la vidéo sur la page publique
                      </label>
                    )}
                    <Input
                      label="URL Plan de masse"
                      placeholder="https://…"
                      value={formData.plan_masse_url || ''}
                      onChange={e => handleChange('plan_masse_url', e.target.value)}
                      startIcon={<FileImage size={16} />}
                    />
                  </div>

                  {/* Statut */}
                  <Select
                    label="État du bien"
                    value={formData.statut || 'actif'}
                    onChange={e => handleChange('statut', e.target.value)}
                    options={[
                      { value: 'actif',   label: 'Actif — Bien opérationnel' },
                      { value: 'inactif', label: 'Inactif — Temporairement désactivé' },
                    ]}
                  />
                </div>
              )}

            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* ── Footer navigation ───────────────────────────────────────────── */}
      <div className="flex items-center flex-wrap justify-between gap-3 px-6 py-4 border-t border-base-200 bg-base-50 flex-shrink-0">

        <Button
          variant="ghost"
          onClick={currentStep === 0 ? onCancel : handlePrev}
          className="flex items-center gap-2"
        >
          <ArrowLeft size={16} />
          {currentStep === 0 ? 'Annuler' : 'Précédent'}
        </Button>

        <div className="flex flex-wrap items-center justify-end gap-3 ml-auto">
          {/* Passer (étapes optionnelles non-dernières) */}
          {currentStep === 3 && (
            <span className="text-xs text-base-content/40">
              Les médias sont facultatifs
            </span>
          )}

          {/* Ce qui bloque « Suivant » (T-042) : mêmes messages que validateField,
              la règle de validation est inchangée, elle est seulement rendue visible */}
          {!isLastStep && stepMissing.length > 0 && (
            <p id="immeuble-step-missing" role="status" className="flex items-start gap-1.5 text-xs text-base-content/70 max-w-xs">
              <Info size={14} className="shrink-0 mt-px text-info" />
              <span>Pour continuer : {stepMissing.join(' · ')}</span>
            </p>
          )}

          {!isLastStep ? (
            <Button
              variant="primary"
              onClick={handleNext}
              disabled={!isStepValid()}
              className="flex items-center gap-2"
              title={!isStepValid() ? 'Complétez les champs requis' : undefined}
              aria-describedby={stepMissing.length > 0 ? 'immeuble-step-missing' : undefined}
            >
              Suivant
              <ArrowRight size={16} />
            </Button>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {/* Bouton Enregistrer & Ajouter Lots (création uniquement) */}
              {/* Immeuble entier : ses caractéristiques sont saisies ici, pas de lots à ajouter. */}
              {!immeuble.id && onSaveAndAddLots && !isEntier && (
                <Button
                  variant="ghost"
                  onClick={() => handleSubmit(true)}
                  disabled={loading}
                  className="flex items-center gap-2 border border-primary text-primary hover:bg-primary/5"
                >
                  <Plus size={15} />
                  Enregistrer & Ajouter lots
                </Button>
              )}

              <Button
                variant="primary"
                onClick={() => handleSubmit(false)}
                disabled={loading}
                className="flex items-center gap-2 min-w-[130px] justify-center"
              >
                {loading ? (
                  <>
                    <span className="loading loading-spinner loading-xs" />
                    Enregistrement…
                  </>
                ) : (
                  <>
                    <Save size={16} />
                    {immeuble.id ? 'Modifier' : 'Terminer'}
                  </>
                )}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ImmeubleForm;
