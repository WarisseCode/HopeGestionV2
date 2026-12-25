import React, { useState, useEffect, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { MapPin, Calendar, Clock, ArrowRight, User, Phone, Mail, CheckCircle, Info, Home, RefreshCw } from 'lucide-react';
import { motion } from 'framer-motion';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';
import NoPhotoPlaceholder from '../../components/ui/NoPhotoPlaceholder';

// Le serveur renvoie les montants en texte (« 155000.00 ») : conversion avant mise en forme.
const fmtFcfa = (montant: unknown) => Math.round(Number(montant) || 0).toLocaleString('fr-FR');

// Date locale AAAA-MM-JJ, décalée d'un nombre d'années (bornes du calendrier, comme côté serveur)
const jourLocal = (annees = 0) => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + annees);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const PublicReservation: React.FC = () => {
    const { lotId } = useParams();
    const [step, setStep] = useState(0);
    const [loading, setLoading] = useState(false);
    const [success, setSuccess] = useState(false);
    const [reference, setReference] = useState('');
    const [lot, setLot] = useState<any>(null);
    // Bien introuvable ou plus libre (404/409), à distinguer d'une panne. Avant, un faux bien
    // « en prévisualisation » s'affichait avec le formulaire de réservation.
    const [indisponible, setIndisponible] = useState(false);
    const [erreurChargement, setErreurChargement] = useState(false);
    const [essai, setEssai] = useState(0);
    const [erreur, setErreur] = useState<string | null>(null);
    const [dejaEnregistree, setDejaEnregistree] = useState(false);
    const formRef = useRef<HTMLFormElement>(null);

    const [formData, setFormData] = useState({
        lot_id: lotId || '0',
        nom: '',
        prenoms: '',
        email: '',
        telephone: '',
        date_debut: '',
        type_projet: 'location',
        message: ''
    });



    useEffect(() => {
        if (lotId) {
            // Fetch real lot data from public API
            const fetchLot = async () => {
                try {
                    const data = await apiCall<any>(`${API_URL}/public/lots/${lotId}`);
                    setLot({
                        id: data.id,
                        ref_lot: data.ref_lot,
                        type: data.type,
                        // Immeuble loué en entier : on affiche son nom plutôt que la description
                        description: data.isBuilding && data.titre ? data.titre : data.description,
                        surface: data.surface,
                        loyer_actuel: data.loyer,
                        // Ville/quartier peuvent être vides : on n'affiche que les parties renseignées
                        adresse: [data.quartier, data.ville].filter(Boolean).join(', ') || 'Localisation non précisée',
                        // Entrée impossible avant cette date (bien encore occupé)
                        disponible_le: data.disponibleLe || '',
                        images: data.image ? [data.image] : [],
                        coords: [data.latitude, data.longitude]
                    });
                } catch (err) {
                    const status = (err as { status?: number }).status;
                    if (status === 404 || status === 400) setIndisponible(true);
                    else setErreurChargement(true);
                }
            };
            fetchLot();
        }
    }, [lotId, essai]);

    // Les champs de l'étape 1 disparaissent à l'étape 2 : le navigateur ne peut plus les contrôler
    // à l'envoi. On les vérifie donc avant de passer.
    const allerEtape2 = () => {
        if (!formRef.current?.reportValidity()) return;
        if (!formData.nom.trim() || !formData.prenoms.trim()) {
            setErreur('Indiquez votre nom et vos prénoms.');
            return;
        }
        if (formData.telephone.replace(/\D/g, '').length < 8) {
            setErreur("Numéro de téléphone incomplet. Exemple : 01 97 00 00 00, ou avec l'indicatif du pays (+228…).");
            return;
        }
        setErreur(null);
        setStep(1);
    };

    const submitReservation = async (e: React.FormEvent) => {
        e.preventDefault();
        // Première étape : « Suivant » (ou la touche Entrée) avance, sans rien envoyer
        if (step === 0) { allerEtape2(); return; }
        setLoading(true);
        setErreur(null);
        try {
            const data = await apiCall<{ reference: string; deja_enregistree?: boolean }>(`${API_URL}/reservations/public`, {
                method: 'POST',
                body: JSON.stringify(formData)
            });
            setReference(data.reference);
            setDejaEnregistree(!!data.deja_enregistree);
            setSuccess(true);
        } catch (err) {
            const { status, message } = err as { status?: number; message?: string };
            if (status === 409) setIndisponible(true); // réservé par un autre entre-temps
            else setErreur(message || "Votre demande n'a pas pu être envoyée.");
        } finally {
            setLoading(false);
        }
    };

    if (indisponible || erreurChargement) {
        return (
            <div className="min-h-screen bg-base-200 flex items-center justify-center p-4">
                <div className="bg-base-100 rounded-3xl shadow-xl p-8 max-w-md w-full text-center">
                    <div className="w-20 h-20 bg-base-200 text-base-content/60 rounded-full flex items-center justify-center mx-auto mb-6">
                        {indisponible ? <Home size={36} aria-hidden="true" /> : <RefreshCw size={36} aria-hidden="true" />}
                    </div>
                    <h1 className="text-2xl font-bold text-base-content mb-2">
                        {indisponible ? "Ce bien n'est plus disponible" : 'Le bien ne se charge pas'}
                    </h1>
                    <p className="text-base-content/70 mb-6">
                        {indisponible
                            ? "Il a peut-être été loué ou retiré par le gestionnaire. D'autres biens sont proposés sur la plateforme."
                            : 'Vérifiez votre connexion internet, puis réessayez.'}
                    </p>
                    {indisponible ? (
                        <Link to="/biens-disponibles" className="btn btn-primary text-white w-full justify-center">Voir les biens disponibles</Link>
                    ) : (
                        <button type="button" onClick={() => { setErreurChargement(false); setEssai(n => n + 1); }}
                            className="btn btn-primary text-white w-full justify-center">Réessayer</button>
                    )}
                </div>
            </div>
        );
    }

    if (success) {
        return (
            <div className="min-h-screen bg-base-200 flex items-center justify-center p-4">
                <motion.div 
                    initial={{ scale: 0.9, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className="bg-base-100 rounded-3xl shadow-xl p-8 max-w-md w-full text-center"
                >
                    <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
                        <CheckCircle className="text-green-600" size={40} />
                    </div>
                    <h2 className="text-2xl font-bold text-base-content mb-2">{dejaEnregistree ? 'Demande déjà enregistrée' : 'Demande envoyée !'}</h2>
                    <p className="text-base-content/60 mb-6">
                        Votre référence : <span className="font-mono font-bold text-base-content bg-base-300 px-2 py-1 rounded">{reference}</span><br/>
                        {dejaEnregistree
                            ? 'Vous avez déjà une demande en cours pour ce bien. Le gestionnaire va vous recontacter.'
                            : 'Le gestionnaire est prévenu et vous recontactera par téléphone ou WhatsApp.'}
                    </p>
                    <button onClick={() => window.location.href = '/'} className="btn btn-primary text-white w-full justify-center">
                        Retour à l'accueil
                    </button>
                </motion.div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-base-300 flex flex-col md:flex-row">
            {/* LEFT: Property & Map */}
            <div className="w-full md:w-1/2 lg:w-3/5 h-[300px] md:h-auto relative bg-gray-900 text-white overflow-hidden">
                {lot && (
                    <>
                        {lot.images[0] ? (
                            <img src={lot.images[0]} alt="Bien" className="absolute inset-0 w-full h-full object-cover opacity-60" />
                        ) : (
                            <NoPhotoPlaceholder className="absolute inset-0 w-full h-full pb-24" iconSize={48} />
                        )}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-gray-900 to-transparent p-8">
                            <span className="bg-teal-600 text-white text-xs font-bold px-3 py-1 rounded-full uppercase tracking-wider mb-2 inline-block">
                                {lot.type}
                            </span>
                            <h1 className="text-3xl font-bold mb-2">{lot.description}</h1>
                            <div className="flex items-center gap-4 text-white/80">
                                <span className="flex items-center gap-1"><MapPin size={16}/> {lot.adresse}</span>
                                <span className="font-bold text-white text-xl">{Number(lot.loyer_actuel) > 0 ? `${fmtFcfa(lot.loyer_actuel)} FCFA / mois` : 'Prix sur demande'}</span>
                            </div>
                        </div>
                        {/* Vrai lien vers la carte, seulement si le bien a une position GPS */}
                        {typeof lot.coords?.[0] === 'number' && typeof lot.coords?.[1] === 'number' && (
                            <a href={`https://www.google.com/maps/search/?api=1&query=${lot.coords[0]},${lot.coords[1]}`}
                                target="_blank" rel="noopener noreferrer"
                                className="absolute top-4 right-4 inline-flex items-center gap-2 min-h-11 px-4 bg-base-100 text-base-content text-sm font-bold rounded-xl shadow-lg hover:bg-base-200 transition-colors">
                                <MapPin size={16} aria-hidden="true" /> Voir sur la carte
                            </a>
                        )}
                    </>
                )}
            </div>

            {/* RIGHT: Form */}
            <div className="w-full md:w-1/2 lg:w-2/5 md:overflow-y-auto bg-base-100 p-6 md:p-12 shadow-2xl z-10">
                <div className="max-w-md mx-auto">
                    <div className="mb-8">
                        <h2 className="text-sm font-bold text-base-content/50 uppercase tracking-widest mb-1">Réservation en ligne</h2>
                        <h3 className="text-3xl font-bold text-base-content">Sécurisez ce bien</h3>
                        <div className="h-1 w-20 bg-teal-600 mt-4 rounded-full"></div>
                    </div>

                    <form ref={formRef} onSubmit={submitReservation} className="space-y-6">
                        {erreur && (
                            <p role="alert" className="p-3 rounded-xl border border-error/40 bg-error/10 text-sm font-medium text-base-content">{erreur}</p>
                        )}
                        {step === 0 && (
                            <motion.div initial={{x: 20, opacity:0}} animate={{x:0, opacity:1}} className="space-y-4">
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-1">
                                        <label className="text-xs font-bold text-base-content/60 uppercase">Nom</label>
                                        <div className="relative">
                                            <input required type="text" className="w-full pl-10 pr-4 py-3 bg-base-200 text-base-content placeholder-base-content/50 border-none rounded-xl focus:ring-2 focus:ring-primary" placeholder="Nom"
                                                maxLength={150} value={formData.nom} onChange={e => setFormData({...formData, nom: e.target.value})} />
                                            <User size={18} className="absolute left-3 top-3.5 text-base-content/60" />
                                        </div>
                                    </div>
                                    <div className="space-y-1">
                                        <label className="text-xs font-bold text-base-content/60 uppercase">Prénoms</label>
                                        <input required type="text" className="w-full px-4 py-3 bg-base-200 text-base-content placeholder-base-content/50 border-none rounded-xl focus:ring-2 focus:ring-primary" placeholder="Prénoms"
                                            maxLength={150} value={formData.prenoms} onChange={e => setFormData({...formData, prenoms: e.target.value})} />
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-base-content/60 uppercase">Téléphone (WhatsApp)</label>
                                    <div className="relative">
                                        <input required type="tel" className="w-full pl-10 pr-4 py-3 bg-base-200 text-base-content placeholder-base-content/50 border-none rounded-xl focus:ring-2 focus:ring-primary" placeholder="+229 01..."
                                            maxLength={40} value={formData.telephone} onChange={e => setFormData({...formData, telephone: e.target.value})} />
                                        <Phone size={18} className="absolute left-3 top-3.5 text-base-content/60" />
                                    </div>
                                    <p className="text-xs text-primary flex items-center gap-1"><Info size={12}/> Important pour validation rapide</p>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-base-content/60 uppercase">Email (Optionnel)</label>
                                    <div className="relative">
                                        <input type="email" className="w-full pl-10 pr-4 py-3 bg-base-200 text-base-content placeholder-base-content/50 border-none rounded-xl focus:ring-2 focus:ring-primary" placeholder="exemple@email.com"
                                            value={formData.email} onChange={e => setFormData({...formData, email: e.target.value})} />
                                        <Mail size={18} className="absolute left-3 top-3.5 text-base-content/60" />
                                    </div>
                                </div>
                                
                                <button type="submit" disabled={!lot} className="btn btn-primary text-white w-full py-4 text-lg justify-center mt-4">
                                    Suivant <ArrowRight size={20} className="ml-2" />
                                </button>
                            </motion.div>
                        )}

                        {step === 1 && (
                            <motion.div initial={{x: 20, opacity:0}} animate={{x:0, opacity:1}} className="space-y-4">
                                <button type="button" onClick={() => { setErreur(null); setStep(0); }} className="text-sm font-bold text-base-content/50 hover:text-base-content mb-2 transition-colors">← Retour</button>
                                
                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-base-content/60 uppercase">Type de Projet</label>
                                    <div className="grid grid-cols-2 gap-3">
                                        <button type="button" 
                                            onClick={() => setFormData({...formData, type_projet: 'location'})}
                                            className={`p-3 rounded-xl border-2 font-bold transition flex items-center justify-center ${formData.type_projet === 'location' ? 'border-primary bg-primary/10 text-primary' : 'border-base-300 text-base-content/50 hover:border-base-content/30 hover:bg-base-200/50'}`}>
                                            Location Simple
                                        </button>
                                        <button type="button" 
                                            onClick={() => setFormData({...formData, type_projet: 'achat'})}
                                            className={`p-3 rounded-xl border-2 font-bold transition flex items-center justify-center ${formData.type_projet === 'achat' ? 'border-primary bg-primary/10 text-primary' : 'border-base-300 text-base-content/50 hover:border-base-content/30 hover:bg-base-200/50'}`}>
                                            Achat / Vente
                                        </button>
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-base-content/60 uppercase">Date souhaitée</label>
                                    <div className="relative">
                                        <input required type="date" min={lot?.disponible_le > jourLocal() && lot.disponible_le <= jourLocal(1) ? lot.disponible_le : jourLocal()} max={jourLocal(1)} className="w-full pl-10 pr-4 py-3 bg-base-200 text-base-content border-none rounded-xl focus:ring-2 focus:ring-primary"
                                            value={formData.date_debut} onChange={e => setFormData({...formData, date_debut: e.target.value})} />
                                        <Calendar size={18} className="absolute left-3 top-3.5 text-base-content/60" />
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-base-content/60 uppercase">Message (Optionnel)</label>
                                    <textarea className="w-full px-4 py-3 bg-base-200 text-base-content placeholder-base-content/50 border-none rounded-xl focus:ring-2 focus:ring-primary h-24" 
                                        placeholder="Précisions sur votre demande..."
                                        maxLength={2000} value={formData.message} onChange={e => setFormData({...formData, message: e.target.value})} />
                                </div>

                                {/* Dépôt de réservation 5% */}
                                {lot && Number(lot.loyer_actuel) > 0 && (
                                    <div className="bg-teal-50 border border-teal-200 rounded-xl p-4">
                                        <p className="text-xs font-bold text-teal-700 uppercase tracking-wide mb-2">Dépôt de réservation requis</p>
                                        <div className="flex items-center justify-between">
                                            <div>
                                                <p className="text-2xl font-extrabold text-teal-900">{fmtFcfa(Number(lot.loyer_actuel) * 0.05)} FCFA</p>
                                                <p className="text-xs text-teal-600 mt-0.5">5% du loyer mensuel ({fmtFcfa(lot.loyer_actuel)} FCFA)</p>
                                            </div>
                                            <div className="w-12 h-12 bg-teal-100 rounded-full flex items-center justify-center text-teal-700 font-extrabold text-lg">5%</div>
                                        </div>
                                        <p className="text-xs text-teal-500 mt-2 leading-relaxed">
                                            Ce montant sera à régler lors de la confirmation avec le gestionnaire. Il sécurise votre réservation pendant <span className="font-bold">48h</span>.
                                        </p>
                                    </div>
                                )}

                                <div className="bg-warning/10 p-4 rounded-xl border border-warning/20">
                                    <div className="flex gap-3">
                                        <Clock className="text-warning shrink-0" size={24} />
                                        <p className="text-xs font-medium text-base-content leading-relaxed">
                                            Cette réservation est valable <span className="font-bold">48 heures</span> en attente de validation.
                                        </p>
                                    </div>
                                </div>

                                <button type="submit" disabled={loading} className="btn btn-primary text-white w-full py-4 text-lg justify-center shadow-primary/30 shadow-lg hover:shadow-xl transition-all">
                                    {loading ? <span className="loading loading-spinner"></span> : 'Confirmer la Demande'}
                                </button>
                                <p className="text-xs text-center text-base-content/50">
                                    En confirmant, vous acceptez les{' '}
                                    <Link to="/conditions-reservation" target="_blank" className="text-primary hover:underline">Conditions de Réservation</Link>.
                                </p>
                            </motion.div>
                        )}
                    </form>
                </div>
                
                {/* Footer safe area */}
                <div className="mt-8 pt-8 border-t border-base-200 flex items-center justify-between text-xs text-base-content/50 font-medium">
                    <span>🔒 Sécurisé par HopeGestion</span>
                    <span>v2.0</span>
                </div>
            </div>
        </div>
    );
};

export default PublicReservation;
