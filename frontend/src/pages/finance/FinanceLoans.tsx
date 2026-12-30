import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Eye, CheckCircle, Building2, Undo2, BadgeCheck } from 'lucide-react';
import { format } from 'date-fns';
import { financeApi } from '../../api/financeApi';
import type { Loan, LoanSchedule } from '../../api/financeApi';
import { ownerApi } from '../../api/ownerApi';
import type { Owner } from '../../api/ownerApi';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import Input from '../../components/ui/Input';
import Modal from '../../components/ui/Modal';
import { useUser } from '../../contexts/UserContext';
import { toast } from 'react-hot-toast';

const aujourdhui = () => format(new Date(), 'yyyy-MM-dd');
const jour = (d: string) => format(new Date(d), 'yyyy-MM-dd');
const dateFr = (d: string) => format(new Date(d), 'dd/MM/yyyy');
const argent = (v: unknown) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XOF' }).format(Number(v || 0));
const somme = (lignes: LoanSchedule[], champ: 'amount_total' | 'amount_principal' | 'amount_interest') =>
    lignes.reduce((t, l) => t + Number(l[champ]), 0);
const pretVide = () => ({
    name: '', amount: '', interest_rate: '', duration_months: '',
    start_date: aujourdhui(), day_of_month: 5, owner_id: '' as string | number
});

const Chiffre: React.FC<{ nom: string; valeur: string; fort?: boolean }> = ({ nom, valeur, fort }) => (
    <div className="flex justify-between gap-3 text-sm">
        <span className="text-base-content/70">{nom}</span>
        <span className={`text-right ${fort ? 'font-bold' : ''}`}>{valeur}</span>
    </div>
);

const FinanceLoans: React.FC<{ onChange?: () => void }> = ({ onChange }) => {
    const { user } = useUser();
    // Un propriétaire consulte ses prêts sans pouvoir y toucher (le serveur le refuse aussi).
    const canWrite = !['proprietaire', 'locataire'].includes(user?.userType || '');
    const [loans, setLoans] = useState<Loan[]>([]);
    const [owners, setOwners] = useState<Owner[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [formData, setFormData] = useState(pretVide);
    const [detail, setDetail] = useState<Loan | null>(null);
    const [envoi, setEnvoi] = useState(false);
    // Échéance dont on saisit la date de paiement
    const [paiement, setPaiement] = useState<{ id: number; date: string } | null>(null);
    // Clôture : le prêt est chargé avec ses échéances pour annoncer le montant exact avant de confirmer
    const [cloture, setCloture] = useState<{ pret: Loan; date: string; interets: string } | null>(null);

    const loadLoans = useCallback(async () => {
        try {
            setLoans(await financeApi.getLoans());
        } catch {
            toast.error("Erreur chargement prêts");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadLoans();
        // Les propriétaires servent à choisir le bénéficiaire d'un prêt (obligatoire en multi-owner).
        ownerApi.getOwners().then(setOwners).catch(() => {/* non bloquant */});
    }, [loadLoans]);

    /** Écriture : un seul envoi à la fois, puis liste, détail ouvert et totaux de la page à jour. */
    const executer = async (action: () => Promise<unknown>, succes: string): Promise<boolean> => {
        if (envoi) return false;
        setEnvoi(true);
        try {
            await action();
            toast.success(succes);
            loadLoans();
            if (detail) financeApi.getLoanDetails(detail.id).then(setDetail).catch(() => setDetail(null));
            onChange?.();
            return true;
        } catch (error) {
            toast.error((error as Error).message);
            return false;
        } finally {
            setEnvoi(false);
        }
    };

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (await executer(() => financeApi.createLoan(formData), "Prêt créé avec succès")) {
            setShowForm(false);
            setFormData(pretVide());
        }
    };

    const charger = async (id: number, suite: (pret: Loan) => void) => {
        try {
            suite(await financeApi.getLoanDetails(id));
        } catch {
            toast.error("Impossible de charger le détail");
        }
    };

    const rouvrir = (loan: Loan) => {
        if (!confirm(`Annuler la clôture du prêt « ${loan.name} » ? Les échéances soldées ce jour-là redeviendront à payer, avec leurs montants d'origine.`)) return;
        executer(() => financeApi.reopenLoan(loan.id), 'Clôture annulée');
    };

    const annulerPaiement = (loan: Loan, ligne: LoanSchedule, numero: number) => {
        if (!confirm(`Annuler le paiement de l'échéance n° ${numero} (${argent(ligne.amount_total)}) ? Elle redeviendra à payer.`)) return;
        executer(() => financeApi.unpayInstallment(loan.id, ligne.id), 'Paiement annulé');
    };

    const actionEcheance = (loan: Loan, ligne: LoanSchedule, numero: number) => {
        if (ligne.status === 'paid') {
            return (
                <span className="inline-flex flex-wrap items-center justify-end gap-1">
                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-bold bg-green-100 text-green-800">
                        <CheckCircle size={12} aria-hidden="true" /> {ligne.solde_anticipe ? 'Soldé' : 'Payé'}{ligne.payment_date ? ` le ${dateFr(ligne.payment_date)}` : ''}
                    </span>
                    {canWrite && !ligne.solde_anticipe && (
                        <button type="button" title="Annuler ce paiement" aria-label={`Annuler le paiement de l'échéance ${numero}`} disabled={envoi}
                            onClick={() => annulerPaiement(loan, ligne, numero)} className="grid place-items-center rounded-lg h-11 w-11 md:h-9 md:w-9 text-base-content/70 hover:bg-base-300">
                            <Undo2 size={16} aria-hidden="true" />
                        </button>
                    )}
                </span>
            );
        }
        const retard = jour(ligne.due_date) < aujourdhui();
        if (!canWrite) return <span className="text-xs">{retard ? 'En retard' : 'À payer'}</span>;
        if (paiement?.id !== ligne.id) {
            return (
                <button type="button" aria-label={`Payer l'échéance ${numero}`}
                    // Date proposée : celle de l'échéance si elle est passée, sinon aujourd'hui
                    onClick={() => setPaiement({ id: ligne.id, date: retard ? jour(ligne.due_date) : aujourdhui() })}
                    className="btn btn-sm min-h-11 md:min-h-9 bg-orange-100 text-orange-800 border-none hover:bg-orange-200">
                    {retard ? 'En retard · Payer' : 'Payer'}
                </button>
            );
        }
        return (
            <span className="inline-flex flex-wrap items-center justify-end gap-2">
                <input type="date" aria-label="Date du paiement" value={paiement.date} max={aujourdhui()} autoFocus
                    onChange={e => setPaiement({ id: ligne.id, date: e.target.value })} className="input input-bordered input-sm min-h-11 md:min-h-9 w-40 text-base md:text-sm" />
                <button type="button" disabled={envoi || !paiement.date} className="btn btn-sm btn-primary min-h-11 md:min-h-9"
                    onClick={async () => { if (await executer(() => financeApi.payInstallment(loan.id, ligne.id, paiement.date), 'Échéance payée')) setPaiement(null); }}>
                    Confirmer
                </button>
                <button type="button" className="btn btn-sm btn-ghost min-h-11 md:min-h-9" onClick={() => setPaiement(null)}>Annuler</button>
            </span>
        );
    };

    // Reste à rembourser après chaque échéance
    let reste = Number(detail?.amount || 0);
    const lignes = (detail?.schedule || []).map((ligne, i) => {
        reste -= Number(ligne.amount_principal);
        return { ligne, numero: i + 1, reste: Math.max(0, reste) };
    });
    const payees = lignes.filter(l => l.ligne.status === 'paid').map(l => l.ligne);
    const toutes = lignes.map(l => l.ligne);

    // Montant de la clôture : échéances dues entières, échéances futures sans leurs intérêts
    const aSolder = (cloture?.pret.schedule || []).filter(l => l.status !== 'paid');
    const dues = aSolder.filter(l => cloture && jour(l.due_date) <= cloture.date);
    const futures = aSolder.filter(l => !dues.includes(l));
    const frais = Number(cloture?.interets || 0) || 0;

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center gap-3">
                <h2 className="text-xl font-bold text-base-content/90">Prêts Bancaires & Financements</h2>
                {canWrite && <Button onClick={() => setShowForm(true)} className="btn-primary flex items-center gap-2 shrink-0">
                    <Plus size={18} /> Nouveau Prêt
                </Button>}
            </div>

            {loading ? (
                <div className="flex justify-center items-center py-20">
                    <div className="animate-spin rounded-full h-10 w-10 border-4 border-primary border-t-transparent" />
                </div>
            ) : loans.length === 0 ? (
                /* Empty state — cohérent avec les autres onglets (Dépenses, Échéances) */
                <Card className="border-none shadow-lg bg-base-100 text-center py-16">
                    <Building2 size={48} className="mx-auto text-base-content/40 mb-4" />
                    <h3 className="text-lg font-bold text-base-content/80">Aucun prêt enregistré</h3>
                    {canWrite && <p className="text-base-content/60 mt-2">
                        Cliquez sur <strong>"Nouveau Prêt"</strong> pour enregistrer un financement et générer son tableau d'amortissement.
                    </p>}
                </Card>
            ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {loans.map(loan => {
                    const retards = Number(loan.echeances_en_retard || 0);
                    return (
                    <Card key={loan.id} className="hover:shadow-md transition-shadow relative overflow-hidden">
                        <div className="flex justify-between items-start gap-2 mb-4">
                            <div className="min-w-0">
                                <h3 className="font-bold text-lg text-base-content/90 break-words">{loan.name}</h3>
                                <p className="text-sm text-base-content/60">Début : {dateFr(loan.start_date)}</p>
                            </div>
                            <span className={`px-2 py-1 rounded text-xs font-bold whitespace-nowrap ${loan.status === 'active' ? 'bg-green-100 text-green-800' : 'bg-base-300 text-base-content/80'}`}>
                                {loan.status === 'active' ? 'En cours' : loan.status === 'paid' ? 'Remboursé' : 'Annulé'}
                            </span>
                        </div>

                        <div className="space-y-2 mb-6">
                            <Chiffre nom="Montant emprunté" valeur={argent(loan.amount)} fort />
                            <Chiffre nom="Mensualité" valeur={argent(loan.monthly_payment)} fort />
                            <Chiffre nom="Durée" valeur={`${loan.duration_months} mois`} />
                            <Chiffre nom="Taux annuel" valeur={`${Number(loan.interest_rate).toLocaleString('fr-FR')} %`} />
                            <Chiffre nom="Coût des intérêts" valeur={argent(loan.interets_total)} />
                            <Chiffre nom="Capital restant dû" valeur={argent(loan.capital_restant)} fort />
                        </div>

                        <div className="w-full bg-base-300 rounded-full h-2 mb-4">
                            <div className="bg-teal-600 h-2 rounded-full transition-all"
                                style={{ width: `${loan.duration_months > 0 ? ((Number(loan.paid_installments) || 0) / loan.duration_months) * 100 : 0}%` }}
                            ></div>
                        </div>
                        <p className="text-xs text-base-content/70 mb-4">
                            {loan.paid_installments || 0} / {loan.duration_months} échéances payées
                            {retards > 0 && <span className="font-bold text-red-600"> · {retards} en retard</span>}
                        </p>

                        <div className="flex flex-wrap gap-2">
                            <Button variant="primary" className="flex-1" onClick={() => { setPaiement(null); charger(loan.id, setDetail); }}>
                                <Eye size={16} className="mr-2" /> Voir
                            </Button>
                            {canWrite && loan.status === 'active' && (
                                <Button variant="ghost" className="border border-base-300" onClick={() => charger(loan.id, pret => setCloture({ pret, date: aujourdhui(), interets: '' }))}>
                                    <BadgeCheck size={16} className="mr-2" /> Clôturer
                                </Button>
                            )}
                            {canWrite && loan.solde_anticipe && (
                                <Button variant="ghost" className="border border-base-300" onClick={() => rouvrir(loan)}>
                                    <Undo2 size={16} className="mr-2" /> Annuler la clôture
                                </Button>
                            )}
                        </div>
                    </Card>
                    );
                })}
            </div>
            )}

            <Modal isOpen={showForm} onClose={() => setShowForm(false)} title="Nouveau Prêt" size="sm" closeOnBackdrop={false}>
                <form onSubmit={handleCreate} className="space-y-4">
                    <Input label="Nom du prêt (Banque)" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} required placeholder="Ex. : Banque Atlantique, achat immeuble" />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Input amount label="Montant (Principal)" type="number" value={formData.amount} onChange={e => setFormData({...formData, amount: e.target.value})} required />
                        <Input label="Taux annuel (%)" type="number" step="0.01" min="0" value={formData.interest_rate} onChange={e => setFormData({...formData, interest_rate: e.target.value})} required />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Input label="Durée (Mois)" type="number" min="1" value={formData.duration_months} onChange={e => setFormData({...formData, duration_months: e.target.value})} required />
                        <Input label="Date Début" type="date" value={formData.start_date} onChange={e => setFormData({...formData, start_date: e.target.value})} required />
                    </div>

                    {/* Propriétaire — requis seulement si le compte gère plusieurs propriétaires.
                        Pour un mono-propriétaire, le backend le déduit automatiquement. */}
                    {owners.length > 1 && (
                        <div>
                            <label className="block text-sm font-bold text-base-content/80 mb-1">Propriétaire Concerné</label>
                            <select
                                className="select select-bordered w-full bg-base-200 border p-2 rounded"
                                aria-label="Propriétaire concerné"
                                value={formData.owner_id || ''}
                                onChange={e => setFormData({...formData, owner_id: e.target.value ? parseInt(e.target.value) : ''})}
                                required
                            >
                                <option value="">-- Sélectionner un propriétaire --</option>
                                {owners.map(o => (
                                    <option key={o.id} value={o.id}>{o.name} {o.first_name}</option>
                                ))}
                            </select>
                        </div>
                    )}

                    <p className="text-sm text-base-content/70 bg-base-200 p-3 rounded">
                        La première échéance tombe un mois après la date de début. Chaque échéance payée compte dans vos dépenses du mois. Frais de dossier et assurance ne sont pas inclus.
                    </p>

                    <div className="flex justify-end gap-3">
                        <Button type="button" variant="ghost" onClick={() => setShowForm(false)}>Annuler</Button>
                        <Button type="submit" variant="primary" disabled={envoi}>{envoi ? 'Enregistrement' : 'Calculer & Créer'}</Button>
                    </div>
                </form>
            </Modal>

            <Modal isOpen={!!detail} onClose={() => setDetail(null)} title={detail?.name || ''} size="xl">
                {detail && <>
                    <div className="grid sm:grid-cols-2 gap-x-8 gap-y-2 mb-6">
                        <Chiffre nom="Capital restant dû" valeur={argent(Number(detail.amount) - somme(payees, 'amount_principal'))} fort />
                        <Chiffre nom="Déjà payé" valeur={argent(somme(payees, 'amount_total'))} />
                        <Chiffre nom="Coût total des intérêts" valeur={argent(somme(toutes, 'amount_interest'))} />
                        <Chiffre nom="Dont intérêts déjà payés" valeur={argent(somme(payees, 'amount_interest'))} />
                    </div>

                    {/* Téléphone et tablette : une fiche par échéance, le tableau y dépasserait de l'écran */}
                    <ul className="lg:hidden divide-y divide-base-300">
                        {lignes.map(({ ligne, numero, reste }) => (
                            <li key={ligne.id} className="py-3 space-y-1">
                                <div className="flex justify-between gap-3 font-bold">
                                    <span>n° {numero} · {dateFr(ligne.due_date)}</span><span className="whitespace-nowrap">{argent(ligne.amount_total)}</span>
                                </div>
                                <Chiffre nom="Intérêts" valeur={argent(ligne.amount_interest)} />
                                <Chiffre nom="Capital" valeur={argent(ligne.amount_principal)} />
                                <Chiffre nom="Reste à rembourser" valeur={argent(reste)} />
                                <div className="flex justify-end pt-1">{actionEcheance(detail, ligne, numero)}</div>
                            </li>
                        ))}
                    </ul>

                    <div className="hidden lg:block">
                        <table className="table w-full text-left">
                            <thead className="bg-base-200">
                                <tr>
                                    <th className="p-3">N°</th>
                                    <th className="p-3">Date</th>
                                    <th className="p-3 text-right">Mensualité</th>
                                    <th className="p-3 text-right">Intérêts</th>
                                    <th className="p-3 text-right">Capital</th>
                                    <th className="p-3 text-right">Reste à rembourser</th>
                                    <th className="p-3 text-right">Statut</th>
                                </tr>
                            </thead>
                            <tbody>
                                {lignes.map(({ ligne, numero, reste }) => (
                                    <tr key={ligne.id} className="hover:bg-base-200">
                                        <td className="p-3">{numero}</td>
                                        <td className="p-3 whitespace-nowrap">{dateFr(ligne.due_date)}</td>
                                        <td className="p-3 text-right font-bold whitespace-nowrap">{argent(ligne.amount_total)}</td>
                                        <td className="p-3 text-right whitespace-nowrap">{argent(ligne.amount_interest)}</td>
                                        <td className="p-3 text-right whitespace-nowrap">{argent(ligne.amount_principal)}</td>
                                        <td className="p-3 text-right whitespace-nowrap">{argent(reste)}</td>
                                        <td className="p-3 text-right">{actionEcheance(detail, ligne, numero)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>}
            </Modal>

            <Modal isOpen={!!cloture} onClose={() => setCloture(null)} title="Clôturer le prêt" size="sm">
                {cloture && (
                    <form className="space-y-4" onSubmit={async e => {
                        e.preventDefault();
                        if (await executer(() => financeApi.closeLoan(cloture.pret.id, cloture.date, frais), 'Prêt clôturé')) setCloture(null);
                    }}>
                        <p className="text-sm">
                            À utiliser quand <strong>{cloture.pret.name}</strong> est remboursé avant la fin prévue. Les {aSolder.length} échéances restantes seront soldées.
                        </p>
                        <Input label="Date du remboursement" type="date" max={aujourdhui()} value={cloture.date} required onChange={e => setCloture({ ...cloture, date: e.target.value })} />
                        <Input amount label="Intérêts facturés par la banque pour la clôture (optionnel)" type="number" min="0" value={cloture.interets} onChange={e => setCloture({ ...cloture, interets: e.target.value })} />
                        <div className="rounded-xl border border-base-300 p-4 space-y-2">
                            {dues.length > 0 && <Chiffre nom={`Échéances déjà dues (${dues.length})`} valeur={argent(somme(dues, 'amount_total'))} />}
                            <Chiffre nom="Capital des échéances futures" valeur={argent(somme(futures, 'amount_principal'))} />
                            {frais > 0 && <Chiffre nom="Intérêts de clôture" valeur={argent(frais)} />}
                            <Chiffre nom="Total à payer" valeur={argent(somme(dues, 'amount_total') + somme(futures, 'amount_principal') + frais)} fort />
                            <Chiffre nom="Intérêts évités" valeur={argent(somme(futures, 'amount_interest'))} />
                        </div>
                        <div className="flex justify-end gap-3">
                            <Button type="button" variant="ghost" onClick={() => setCloture(null)}>Annuler</Button>
                            <Button type="submit" variant="primary" disabled={envoi}>{envoi ? 'Enregistrement' : 'Clôturer le prêt'}</Button>
                        </div>
                    </form>
                )}
            </Modal>
        </div>
    );
};

export default FinanceLoans;
