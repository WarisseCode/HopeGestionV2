import React, { useState, useEffect } from 'react';
import { CheckCircle, Clock, AlertTriangle, CreditCard, Phone, User, FileText, Wifi } from 'lucide-react';
import { financeApi } from '../../api/financeApi';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import Modal from '../../components/ui/Modal';
import { quittanceApi } from '../../api/quittanceApi';
import { toast } from 'react-hot-toast';
import { motion, AnimatePresence } from 'framer-motion';

interface Schedule {
    id: number;
    lease_id: number;
    total_amount: string;
    due_date: string;
    status: string;
    amount_paid: string | null;
    description: string;
    tenant_nom: string;
    tenant_prenoms: string;
    tenant_telephone: string;
    reference_bail: string;
    loyer_actuel: string;
    charges_mensuelles: string;
    lot_reference: string | null;
    quittance_url: string | null;
    dernier_paiement_id: number | null;
    online_payment_status: string | null;
    online_paid_at: string | null;
}

type EtatEcheance = 'paid' | 'partial' | 'pending';

/**
 * État d'une échéance déduit de amount_paid (seule valeur tenue à jour par toutes les
 * routes d'encaissement) : 'paid' si soldée, 'partial' si un acompte a été versé
 * (status 'partial' écrit par paySchedule, ou paiement via /paiements qui n'écrit que
 * statut), sinon 'pending' (y compris 'overdue').
 */
const montantVerse = (s: Schedule) => Number(s.amount_paid) || 0;
const etatEcheance = (s: Schedule): EtatEcheance => {
    const total = Number(s.total_amount);
    const verse = montantVerse(s);
    if (s.status === 'paid' || (total > 0 && verse >= total)) return 'paid';
    if (s.status === 'partial' || verse > 0) return 'partial';
    return 'pending';
};
/** Montant encaissé, plafonné au total ; une échéance soldée compte pour son total. */
const montantEncaisse = (s: Schedule) =>
    etatEcheance(s) === 'paid' ? Number(s.total_amount) : Math.min(montantVerse(s), Number(s.total_amount));
const resteDu = (s: Schedule) => Math.max(0, Number(s.total_amount) - montantEncaisse(s));

interface FinanceSchedulesProps {
    month: number;
    year: number;
}

const FinanceSchedules: React.FC<FinanceSchedulesProps> = ({ month, year }) => {
    const [schedules, setSchedules] = useState<Schedule[]>([]);
    const [loading, setLoading] = useState(true);
    const [payingId, setPayingId] = useState<number | null>(null);
    const [showPayModal, setShowPayModal] = useState(false);
    const [selectedSchedule, setSelectedSchedule] = useState<Schedule | null>(null);
    const [paymentMethod, setPaymentMethod] = useState('especes');
    const [paymentRef, setPaymentRef] = useState('');
    const [filter, setFilter] = useState<'all' | 'pending' | 'paid'>('all');

    useEffect(() => {
        loadSchedules();
    }, [month, year]);

    const loadSchedules = async () => {
        setLoading(true);
        try {
            const data = await financeApi.getSchedules(month, year);
            setSchedules(data);
        } catch (error: any) {
            console.error(error);
            toast.error(error.message || 'Erreur chargement échéances');
        } finally {
            setLoading(false);
        }
    };

    const openPayModal = (schedule: Schedule) => {
        setSelectedSchedule(schedule);
        setPaymentMethod('especes');
        setPaymentRef('');
        setShowPayModal(true);
    };

    const handlePay = async () => {
        if (!selectedSchedule) return;
        try {
            setPayingId(selectedSchedule.id);
            await financeApi.paySchedule(selectedSchedule.id, paymentMethod, paymentRef);
            toast.success('Échéance marquée comme payée !');
            setShowPayModal(false);
            loadSchedules();
        } catch (error: any) {
            console.error(error);
            toast.error(error.message || 'Erreur paiement');
        } finally {
            setPayingId(null);
        }
    };

    const formatCurrency = (amount: string | number) => {
        return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XOF' }).format(Number(amount));
    };

    const formatDate = (dateStr: string) => {
        return new Date(dateStr).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
    };

    // « À payer » = en attente + en acompte (reste dû > 0).
    const filteredSchedules = schedules.filter(s => {
        if (filter === 'pending') return etatEcheance(s) !== 'paid';
        if (filter === 'paid') return etatEcheance(s) === 'paid';
        return true;
    });

    const totalExpected = schedules.reduce((sum, s) => sum + Number(s.total_amount), 0);
    const totalPaid = schedules.reduce((sum, s) => sum + montantEncaisse(s), 0);
    const totalPending = totalExpected - totalPaid;
    const paidCount = schedules.filter(s => etatEcheance(s) === 'paid').length;
    const pendingCount = schedules.filter(s => etatEcheance(s) !== 'paid').length;
    const partialCount = schedules.filter(s => etatEcheance(s) === 'partial').length;

    const isOverdue = (dateStr: string) => {
        return new Date(dateStr) < new Date() && true;
    };

    if (loading) {
        return (
            <div className="flex justify-center items-center py-20">
                <div className="animate-spin rounded-full h-10 w-10 border-4 border-primary border-t-transparent" />
            </div>
        );
    }

    if (schedules.length === 0) {
        return (
            <Card className="border-none shadow-lg bg-base-100 text-center py-16">
                <Clock size={48} className="mx-auto text-base-content/40 mb-4" />
                <h3 className="text-lg font-bold text-base-content/80">Aucune échéance pour cette période</h3>
                <p className="text-base-content/60 mt-2">
                    Cliquez sur <strong>"📅 Générer Loyers"</strong> pour créer les échéances du mois.
                </p>
            </Card>
        );
    }

    return (
        <div className="space-y-6">
            {/* Summary Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-gradient-to-br from-teal-50 to-teal-100 rounded-2xl p-5 border border-teal-200"
                >
                    <div className="flex items-center gap-3 mb-2">
                        <div className="bg-teal-500 rounded-xl p-2"><CreditCard size={18} className="text-white" /></div>
                        <span className="text-sm font-semibold text-teal-700">Total Attendu</span>
                    </div>
                    <p className="text-2xl font-extrabold text-teal-900">{formatCurrency(totalExpected)}</p>
                    <p className="text-xs text-teal-600 mt-1">{schedules.length} échéance(s)</p>
                </motion.div>

                <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.1 }}
                    className="bg-gradient-to-br from-green-50 to-green-100 rounded-2xl p-5 border border-green-200"
                >
                    <div className="flex items-center gap-3 mb-2">
                        <div className="bg-green-500 rounded-xl p-2"><CheckCircle size={18} className="text-white" /></div>
                        <span className="text-sm font-semibold text-green-700">Payé</span>
                    </div>
                    <p className="text-2xl font-extrabold text-green-900">{formatCurrency(totalPaid)}</p>
                    <p className="text-xs text-green-600 mt-1">{paidCount} payé(es)</p>
                </motion.div>

                <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.2 }}
                    className="bg-gradient-to-br from-orange-50 to-orange-100 rounded-2xl p-5 border border-orange-200"
                >
                    <div className="flex items-center gap-3 mb-2">
                        <div className="bg-orange-500 rounded-xl p-2"><AlertTriangle size={18} className="text-white" /></div>
                        <span className="text-sm font-semibold text-orange-700">En Attente</span>
                    </div>
                    <p className="text-2xl font-extrabold text-orange-900">{formatCurrency(totalPending)}</p>
                    <p className="text-xs text-orange-600 mt-1">
                        {pendingCount} à payer{partialCount > 0 && ` · dont ${partialCount} en acompte`}
                    </p>
                </motion.div>
            </div>

            {/* Progress Bar */}
            <div className="bg-base-100 rounded-2xl p-4 shadow-sm border border-base-200">
                <div className="flex justify-between items-center mb-2">
                    <span className="text-sm font-bold text-base-content/80">Taux de recouvrement</span>
                    <span className="text-sm font-bold text-primary">
                        {totalExpected > 0 ? Math.round((totalPaid / totalExpected) * 100) : 0}%
                    </span>
                </div>
                <div className="w-full bg-base-300 rounded-full h-3">
                    <motion.div
                        className="bg-gradient-to-r from-green-400 to-green-600 h-3 rounded-full"
                        initial={{ width: 0 }}
                        animate={{ width: `${totalExpected > 0 ? (totalPaid / totalExpected) * 100 : 0}%` }}
                        transition={{ duration: 0.8, ease: 'easeOut' }}
                    />
                </div>
            </div>

            {/* Filter Tabs */}
            <div className="flex gap-2">
                {(['all', 'pending', 'paid'] as const).map(f => (
                    <button
                        key={f}
                        onClick={() => setFilter(f)}
                        className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all ${
                            filter === f
                                ? f === 'pending' ? 'bg-orange-100 text-orange-700 border border-orange-200'
                                : f === 'paid' ? 'bg-green-100 text-green-700 border border-green-200'
                                : 'bg-primary/10 text-primary border border-primary/20'
                                : 'bg-base-200 text-base-content/60 hover:bg-base-300 border border-transparent'
                        }`}
                    >
                        {f === 'all' ? `Tout (${schedules.length})` : f === 'pending' ? `À payer (${pendingCount})` : `Payé (${paidCount})`}
                    </button>
                ))}
            </div>

            {/* Schedules List */}
            <div className="space-y-3">
                <AnimatePresence>
                    {filteredSchedules.map((schedule, i) => {
                        const etat = etatEcheance(schedule);
                        return (
                        <motion.div
                            key={schedule.id}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -10 }}
                            transition={{ delay: i * 0.03 }}
                        >
                            <Card className={`border-none shadow-sm hover:shadow-md transition-all ${
                                etat === 'paid' ? 'bg-green-50/50 border-l-4 border-l-green-400' : 
                                isOverdue(schedule.due_date) ? 'bg-red-50/30 border-l-4 border-l-red-400' :
                                etat === 'partial' ? 'bg-base-100 border-l-4 border-l-amber-400' :
                                'bg-base-100 border-l-4 border-l-orange-400'
                            }`}>
                                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4">
                                    {/* Tenant Info */}
                                    <div className="flex items-center gap-4 flex-1">
                                        <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${
                                            etat === 'paid' ? 'bg-green-100' : 'bg-orange-100'
                                        }`}>
                                            <User size={20} className={etat === 'paid' ? 'text-green-600' : 'text-orange-600'} />
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-base-content">
                                                {schedule.tenant_prenoms} {schedule.tenant_nom}
                                            </h4>
                                            <div className="flex items-center gap-3 text-xs text-base-content/60 mt-1">
                                                {schedule.lot_reference && (
                                                    <span className="bg-base-300 px-2 py-0.5 rounded-md">🏠 {schedule.lot_reference}</span>
                                                )}
                                                {schedule.reference_bail && (
                                                    <span className="bg-base-300 px-2 py-0.5 rounded-md">📋 {schedule.reference_bail}</span>
                                                )}
                                                {schedule.tenant_telephone && (
                                                    <span className="flex items-center gap-1">
                                                        <Phone size={12} /> {schedule.tenant_telephone}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Amount & Date */}
                                    <div className="text-right flex-shrink-0">
                                        <p className="text-lg font-extrabold text-base-content">{formatCurrency(schedule.total_amount)}</p>
                                        {etat === 'partial' && (
                                            <p className="text-xs font-semibold text-amber-700">
                                                Versé : {formatCurrency(montantEncaisse(schedule))} · Reste : {formatCurrency(resteDu(schedule))}
                                            </p>
                                        )}
                                        <p className="text-xs text-base-content/60">
                                            Échéance : {formatDate(schedule.due_date)}
                                        </p>
                                    </div>

                                    {/* Status & Action */}
                                    <div className="flex items-center gap-3 flex-shrink-0">
                                        {etat === 'partial' && (
                                            <span className="bg-amber-100 text-amber-700 px-3 py-2 rounded-xl text-sm font-bold">
                                                Acompte
                                            </span>
                                        )}
                                        {etat === 'paid' ? (
                                            <div className="flex items-center gap-2">
                                                <span className="bg-green-100 text-green-700 px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2">
                                                    <CheckCircle size={16} /> Payé
                                                </span>
                                                {schedule.dernier_paiement_id && (
                                                    <Button
                                                        variant="ghost"
                                                        className="rounded-xl px-3 shadow-sm bg-base-300 hover:bg-base-300 text-base-content/80 border-none h-10 w-10 p-0 flex items-center justify-center"
                                                        title="Télécharger la quittance"
                                                        // Document recréé à la demande : les fichiers déjà enregistrés portent l'ancienne présentation.
                                                        onClick={() => quittanceApi.pdfPaiement(schedule.dernier_paiement_id!, 'preview').catch(e => toast.error(e.message))}
                                                    >
                                                        <FileText size={16} />
                                                    </Button>
                                                )}
                                            </div>
                                        ) : (
                                            <Button
                                                variant="primary"
                                                className="rounded-xl px-5 shadow-md"
                                                onClick={() => openPayModal(schedule)}
                                                disabled={payingId === schedule.id}
                                            >
                                                {payingId === schedule.id ? (
                                                    <span className="animate-spin mr-2">⏳</span>
                                                ) : (
                                                    <CreditCard size={16} className="mr-2" />
                                                )}
                                                Encaisser
                                            </Button>
                                        )}
                                        {/* Online payment badge */}
                                        {schedule.online_payment_status && etat !== 'paid' && (
                                            <span className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border ${
                                                schedule.online_payment_status === 'pending'
                                                    ? 'bg-cyan-50 text-cyan-700 border-cyan-200'
                                                    : schedule.online_payment_status === 'approved'
                                                    ? 'bg-green-50 text-green-700 border-green-200'
                                                    : 'bg-base-200 text-base-content/60 border-base-300'
                                            }`}>
                                                <Wifi size={12} />
                                                {schedule.online_payment_status === 'pending' ? 'En ligne (en cours)' :
                                                 schedule.online_payment_status === 'approved' ? 'Payé en ligne' :
                                                 'En ligne (échoué)'}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </Card>
                        </motion.div>
                        );
                    })}
                </AnimatePresence>
            </div>

            {/* Pay Modal */}
            <Modal
                isOpen={showPayModal}
                onClose={() => setShowPayModal(false)}
                title="Confirmer le paiement"
            >
                {selectedSchedule && (
                    <div className="space-y-5">
                        <div className="bg-base-200 rounded-xl p-4 space-y-2">
                            <div className="flex justify-between">
                                <span className="text-sm text-base-content/60">Locataire</span>
                                <span className="font-bold">{selectedSchedule.tenant_prenoms} {selectedSchedule.tenant_nom}</span>
                            </div>
                            {etatEcheance(selectedSchedule) === 'partial' && (
                                <div className="flex justify-between">
                                    <span className="text-sm text-base-content/60">Déjà versé</span>
                                    <span className="font-semibold">
                                        {formatCurrency(montantEncaisse(selectedSchedule))} sur {formatCurrency(selectedSchedule.total_amount)}
                                    </span>
                                </div>
                            )}
                            <div className="flex justify-between">
                                {/* paySchedule sans montant encaisse le reste dû (T-006). */}
                                <span className="text-sm text-base-content/60">
                                    {etatEcheance(selectedSchedule) === 'partial' ? 'Reste à encaisser' : 'Montant'}
                                </span>
                                <span className="font-extrabold text-primary text-lg">{formatCurrency(resteDu(selectedSchedule))}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-sm text-base-content/60">Échéance</span>
                                <span className="font-semibold">{formatDate(selectedSchedule.due_date)}</span>
                            </div>
                        </div>

                        <div>
                            <label className="block text-sm font-semibold text-base-content/80 mb-2">Mode de paiement</label>
                            <select
                                value={paymentMethod}
                                onChange={(e) => setPaymentMethod(e.target.value)}
                                className="w-full border border-base-300 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/30 focus:border-primary outline-none"
                            >
                                <option value="especes">💵 Espèces</option>
                                <option value="virement">🏦 Virement bancaire</option>
                                <option value="mobile_money">📱 Mobile Money</option>
                                <option value="cheque">📝 Chèque</option>
                            </select>
                        </div>

                        <div>
                            <label className="block text-sm font-semibold text-base-content/80 mb-2">Référence (optionnel)</label>
                            <input
                                type="text"
                                value={paymentRef}
                                onChange={(e) => setPaymentRef(e.target.value)}
                                placeholder="N° de transaction, reçu..."
                                className="w-full border border-base-300 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/30 focus:border-primary outline-none"
                            />
                        </div>

                        <div className="flex gap-3 pt-2">
                            <Button
                                variant="ghost"
                                className="flex-1 rounded-xl"
                                onClick={() => setShowPayModal(false)}
                            >
                                Annuler
                            </Button>
                            <Button
                                variant="primary"
                                className="flex-1 rounded-xl shadow-lg"
                                onClick={handlePay}
                                disabled={payingId !== null}
                            >
                                {payingId !== null ? 'Traitement...' : '✅ Confirmer le paiement'}
                            </Button>
                        </div>
                    </div>
                )}
            </Modal>
        </div>
    );
};

export default FinanceSchedules;
