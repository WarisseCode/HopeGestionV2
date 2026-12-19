import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { MapPin, Calendar, Clock, ArrowRight, User, Phone, Mail, CheckCircle, Info } from 'lucide-react';
import { motion } from 'framer-motion';
// @ts-ignore
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';
import NoPhotoPlaceholder from '../../components/ui/NoPhotoPlaceholder';

const PublicReservation: React.FC = () => {
    const { lotId } = useParams();
    const [step, setStep] = useState(0);
    const [loading, setLoading] = useState(false);
    const [success, setSuccess] = useState(false);
    const [reference, setReference] = useState('');
    const [lot, setLot] = useState<any>(null);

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
                        images: data.image ? [data.image] : [],
                        coords: [data.latitude, data.longitude]
                    });
                } catch (err) {
                    console.error('Error fetching lot:', err);
                    // Fallback si lot introuvable
                    setLot({
                        id: lotId,
                        ref_lot: 'DEMO-001',
                        type: 'Appartement',
                        description: 'Bien en prévisualisation',
                        surface: 0,
                        loyer_actuel: 0,
                        adresse: 'Adresse non disponible',
                        images: [],
                        coords: null
                    });
                }
            };
            fetchLot();
        }
    }, [lotId]);

    const submitReservation = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            const data = await apiCall<{ reference: string }>(`${API_URL}/reservations/public`, {
                method: 'POST',
                body: JSON.stringify(formData)
            });
            setReference(data.reference);
            setSuccess(true);
        } catch (err: any) {
            alert(err.message || 'Erreur lors de la demande');
        } finally {
            setLoading(false);
        }
    };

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
                    <h2 className="text-2xl font-bold text-base-content mb-2">Demande envoyée !</h2>
                    <p className="text-base-content/60 mb-6">
                        Votre référence : <span className="font-mono font-bold text-base-content bg-base-300 px-2 py-1 rounded">{reference}</span><br/>
                        Un gestionnaire va vous recontacter sur WhatsApp très rapidement.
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
                            <div className="flex items-center gap-4 text-base-content/40">
                                <span className="flex items-center gap-1"><MapPin size={16}/> {lot.adresse}</span>
                                <span className="font-bold text-white text-xl">{lot.loyer_actuel.toLocaleString()} FCFA / mois</span>
                            </div>
                        </div>
                        {/* Map Overlay Preview */}
                        <div className="absolute top-4 right-4 w-32 h-32 bg-base-100 rounded-xl shadow-lg border-2 border-white overflow-hidden opacity-90 hover:opacity-100 transition">
                            <div className="w-full h-full bg-teal-100 flex items-center justify-center text-teal-900 text-xs font-bold p-2 text-center">
                                <MapPin className="mx-auto mb-1" size={16} />
                                Voir sur la carte
                            </div>
                        </div>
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

                    <form onSubmit={submitReservation} className="space-y-6">
                        {step === 0 && (
                            <motion.div initial={{x: 20, opacity:0}} animate={{x:0, opacity:1}} className="space-y-4">
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-1">
                                        <label className="text-xs font-bold text-base-content/60 uppercase">Nom</label>
                                        <div className="relative">
                                            <input required type="text" className="w-full pl-10 pr-4 py-3 bg-base-200 text-base-content placeholder-base-content/50 border-none rounded-xl focus:ring-2 focus:ring-primary" placeholder="Nom"
                                                value={formData.nom} onChange={e => setFormData({...formData, nom: e.target.value})} />
                                            <User size={18} className="absolute left-3 top-3.5 text-base-content/60" />
                                        </div>
                                    </div>
                                    <div className="space-y-1">
                                        <label className="text-xs font-bold text-base-content/60 uppercase">Prénoms</label>
                                        <input required type="text" className="w-full px-4 py-3 bg-base-200 text-base-content placeholder-base-content/50 border-none rounded-xl focus:ring-2 focus:ring-primary" placeholder="Prénoms"
                                            value={formData.prenoms} onChange={e => setFormData({...formData, prenoms: e.target.value})} />
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-base-content/60 uppercase">Téléphone (WhatsApp)</label>
                                    <div className="relative">
                                        <input required type="tel" className="w-full pl-10 pr-4 py-3 bg-base-200 text-base-content placeholder-base-content/50 border-none rounded-xl focus:ring-2 focus:ring-primary" placeholder="+229 01..."
                                            value={formData.telephone} onChange={e => setFormData({...formData, telephone: e.target.value})} />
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
                                
                                <button type="button" onClick={() => setStep(1)} className="btn btn-primary text-white w-full py-4 text-lg justify-center mt-4">
                                    Suivant <ArrowRight size={20} className="ml-2" />
                                </button>
                            </motion.div>
                        )}

                        {step === 1 && (
                            <motion.div initial={{x: 20, opacity:0}} animate={{x:0, opacity:1}} className="space-y-4">
                                <button type="button" onClick={() => setStep(0)} className="text-sm font-bold text-base-content/50 hover:text-base-content mb-2 transition-colors">← Retour</button>
                                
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
                                        <input required type="date" className="w-full pl-10 pr-4 py-3 bg-base-200 text-base-content border-none rounded-xl focus:ring-2 focus:ring-primary"
                                            value={formData.date_debut} onChange={e => setFormData({...formData, date_debut: e.target.value})} />
                                        <Calendar size={18} className="absolute left-3 top-3.5 text-base-content/60" />
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-base-content/60 uppercase">Message (Optionnel)</label>
                                    <textarea className="w-full px-4 py-3 bg-base-200 text-base-content placeholder-base-content/50 border-none rounded-xl focus:ring-2 focus:ring-primary h-24" 
                                        placeholder="Précisions sur votre demande..."
                                        value={formData.message} onChange={e => setFormData({...formData, message: e.target.value})} />
                                </div>

                                {/* Dépôt de réservation 5% */}
                                {lot && lot.loyer_actuel > 0 && (
                                    <div className="bg-teal-50 border border-teal-200 rounded-xl p-4">
                                        <p className="text-xs font-bold text-teal-700 uppercase tracking-wide mb-2">Dépôt de réservation requis</p>
                                        <div className="flex items-center justify-between">
                                            <div>
                                                <p className="text-2xl font-extrabold text-teal-900">{Math.round(lot.loyer_actuel * 0.05).toLocaleString()} FCFA</p>
                                                <p className="text-xs text-teal-600 mt-0.5">5% du loyer mensuel ({lot.loyer_actuel.toLocaleString()} FCFA)</p>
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
                                        <p className="text-xs font-medium text-warning-content leading-relaxed">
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
