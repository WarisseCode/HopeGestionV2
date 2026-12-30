import React, { useState, useEffect } from 'react';
import { Plus, Trash2, Upload, ExternalLink, Pencil, Copy } from 'lucide-react';
import { format } from 'date-fns';
import { financeApi } from '../../api/financeApi';
import type { Expense, ExpenseCategory } from '../../api/financeApi';
import { ownerApi } from '../../api/ownerApi';
import type { Owner } from '../../api/ownerApi';
import { getImmeubles } from '../../api/bienApi';
import type { Immeuble } from '../../api/bienApi';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import Input from '../../components/ui/Input';
import ChampCategorie from '../../components/finance/ChampCategorie';
import { useUser } from '../../contexts/UserContext';
import { toast } from 'react-hot-toast';

const depenseVide = (): Partial<Expense> => ({
    date_expense: format(new Date(), 'yyyy-MM-dd'),
    amount: 0,
    category: '',
    description: '',
    supplier_name: '',
    building_id: undefined,
    owner_id: undefined
});

const montant = (item: Expense) =>
    new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XOF' }).format(Number(item.amount));

const FinanceExpenses: React.FC<{ onChange?: () => void }> = ({ onChange }) => {
    const { user } = useUser();
    // Un propriétaire consulte ses dépenses sans pouvoir y toucher (le serveur le refuse aussi).
    const canWrite = !['proprietaire', 'locataire'].includes(user?.userType || '');
    const [expenses, setExpenses] = useState<Expense[]>([]);
    const [categories, setCategories] = useState<ExpenseCategory[]>([]);
    const [owners, setOwners] = useState<Owner[]>([]);
    const [buildings, setBuildings] = useState<Immeuble[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    
    // Form state. `edition` : dépense en cours de modification, null pour une nouvelle.
    const [formData, setFormData] = useState<Partial<Expense>>(depenseVide);
    const [edition, setEdition] = useState<Expense | null>(null);
    const [sansJustificatif, setSansJustificatif] = useState(false);
    const [envoi, setEnvoi] = useState(false);
    const [proofFile, setProofFile] = useState<File | null>(null);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        setLoading(true);
        try {
            const [expData, catData, ownerData, buildingData] = await Promise.all([
                financeApi.getExpenses(),
                financeApi.getExpenseCategories(),
                ownerApi.getOwners(),
                getImmeubles()
            ]);
            setExpenses(expData);
            setCategories(catData);
            setOwners(ownerData);
            setBuildings(buildingData);
        } catch (error) {
            console.error(error);
            toast.error("Erreur chargement données");
        } finally {
            setLoading(false);
        }
    };

    const ouvrir = (donnees: Partial<Expense>, aModifier: Expense | null = null) => {
        setFormData(donnees);
        setEdition(aModifier);
        setProofFile(null);
        setSansJustificatif(false);
        setShowForm(true);
    };

    const copie = (item: Expense): Partial<Expense> => ({
        // Même calcul que la date affichée dans le tableau
        date_expense: format(new Date(item.date_expense), 'yyyy-MM-dd'),
        amount: Number(item.amount),
        category: item.category,
        description: item.description || '',
        supplier_name: item.supplier_name || '',
        building_id: item.building_id || undefined,
        owner_id: item.owner_id || undefined
    });
    const modifier = (item: Expense) => ouvrir(copie(item), item);
    // Dépense qui revient : tout est repris, sauf la date et le justificatif.
    const dupliquer = (item: Expense) => ouvrir({ ...copie(item), date_expense: depenseVide().date_expense });

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (envoi) return;
        setEnvoi(true);
        try {
            await financeApi.saveExpense(formData, { id: edition?.id, fichier: proofFile, retirerJustificatif: sansJustificatif });
            toast.success(edition ? "Dépense modifiée" : "Dépense enregistrée");
            setShowForm(false);
            loadData();
            onChange?.();
        } catch (error) {
            toast.error((error as Error).message);
        } finally {
            setEnvoi(false);
        }
    };

    const handleDelete = async (item: Expense) => {
        if (!confirm(`Supprimer la dépense « ${item.category} » de ${montant(item)} du ${format(new Date(item.date_expense), 'dd/MM/yyyy')} ? Elle ne pourra pas être récupérée.`)) return;
        try {
            await financeApi.deleteExpense(item.id);
            toast.success("Dépense supprimée");
            setExpenses(liste => liste.filter(e => e.id !== item.id));
            onChange?.();
        } catch (error) {
            toast.error((error as Error).message);
        }
    };

    const actions = (item: Expense) => (
        <div className="flex items-center justify-end gap-1">
            {([
                ['Modifier', Pencil, modifier, 'hover:text-primary'],
                ['Dupliquer', Copy, dupliquer, 'hover:text-primary'],
                ['Supprimer', Trash2, handleDelete, 'hover:text-red-500'],
            ] as const).map(([nom, Icone, action, survol]) => (
                <button key={nom} type="button" title={nom} aria-label={`${nom} la dépense ${item.category}`} onClick={() => action(item)}
                    className={`grid place-items-center rounded-lg h-11 w-11 md:h-9 md:w-9 text-base-content/70 hover:bg-base-300 ${survol}`}>
                    <Icone size={18} aria-hidden="true" />
                </button>
            ))}
        </div>
    );

    const justificatif = (item: Expense, texte?: string) => item.proof_url && (
        <a href={item.proof_url} target="_blank" rel="noreferrer" title="Voir le justificatif" aria-label="Voir le justificatif"
            className="inline-flex items-center gap-1 text-teal-600 hover:text-teal-700">
            <ExternalLink size={16} aria-hidden="true" /> {texte}
        </a>
    );

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center">
                <h2 className="text-xl font-bold text-base-content/90">Gestion des Dépenses</h2>
                {canWrite && <Button onClick={() => ouvrir(depenseVide())} className="btn-primary flex items-center gap-2">
                    <Plus size={18} /> Ajouter Dépense
                </Button>}
            </div>

            {/* Form Modal */}
            {showForm && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                    <Card className="max-w-3xl w-full bg-base-100 relative max-h-[90vh] overflow-y-auto">
                        <h3 className="text-lg font-bold mb-4">{edition ? 'Modifier la dépense' : 'Nouvelle Dépense'}</h3>
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {/* Left Column: Core Info */}
                                <div className="space-y-4">
                                    <Input 
                                        label="Date" 
                                        type="date" 
                                        value={formData.date_expense} 
                                        onChange={(e) => setFormData({...formData, date_expense: e.target.value})}
                                        required
                                    />
                                    <Input amount 
                                        label="Montant (FCFA)" 
                                        type="number" 
                                        value={formData.amount} 
                                        onChange={(e) => setFormData({...formData, amount: parseFloat(e.target.value)})}
                                        required
                                    />

                                    {/* Building Selection */}
                                    <div>
                                        <label className="block text-sm font-bold text-base-content/80 mb-1">Immeuble Concerné (Optionnel)</label>
                                        <select 
                                            className="select select-bordered w-full bg-base-200 border p-2 rounded"
                                            value={formData.building_id || ''}
                                            onChange={(e) => {
                                                const bId = e.target.value ? parseInt(e.target.value) : undefined;
                                                const selectedBuilding = buildings.find(b => b.id === bId);
                                                setFormData({
                                                    ...formData, 
                                                    building_id: bId,
                                                    // Auto-select owner if building is selected
                                                    owner_id: selectedBuilding?.owner_id || formData.owner_id
                                                });
                                            }}
                                        >
                                            <option value="">-- Aucun / Dépense Générale --</option>
                                            {buildings.map(b => (
                                                <option key={b.id} value={b.id}>{b.nom}</option>
                                            ))}
                                        </select>
                                    </div>

                                    {/* Owner Selection */}
                                    <div>
                                        <label className="block text-sm font-bold text-base-content/80 mb-1">Propriétaire Concerné</label>
                                        <select 
                                            className="select select-bordered w-full bg-base-200 border p-2 rounded"
                                            value={formData.owner_id || ''}
                                            onChange={(e) => setFormData({...formData, owner_id: e.target.value ? parseInt(e.target.value) : undefined})}
                                            required={!formData.building_id} // Required if no building selected
                                            disabled={!!formData.building_id} // Disabled if building determines owner
                                        >
                                            <option value="">-- Sélectionner un propriétaire --</option>
                                            {owners.map(o => (
                                                <option key={o.id} value={o.id}>{o.name} {o.first_name}</option>
                                            ))}
                                        </select>
                                        {!formData.building_id && (
                                            <p className="text-xs text-orange-600 mt-1">
                                                * Requis pour l'isolation des données
                                            </p>
                                        )}
                                    </div>
                                </div>

                                {/* Right Column: Details & Proof */}
                                <div className="space-y-4">
                                    <ChampCategorie
                                        categories={categories}
                                        valeur={formData.category || ''}
                                        onChoisir={category => setFormData(f => ({ ...f, category }))}
                                        onListe={setCategories}
                                    />

                                    <Input 
                                        label="Fournisseur / Bénéficiaire" 
                                        value={formData.supplier_name} 
                                        onChange={(e) => setFormData({...formData, supplier_name: e.target.value})}
                                    />

                                    <div>
                                        <label className="block text-sm font-bold text-base-content/80 mb-1">Justificatif (Optionnel)</label>
                                        <label className={`flex flex-col items-center justify-center gap-2 p-6 rounded border-2 border-dashed cursor-pointer transition-colors text-sm h-32 ${
                                            proofFile 
                                                ? 'bg-green-50 border-green-300 text-green-700' 
                                                : 'bg-teal-50 border-teal-200 text-teal-700 hover:bg-teal-100'
                                        }`}>
                                            <Upload size={24} />
                                            <span className="text-center">{proofFile ? proofFile.name : edition?.proof_url && !sansJustificatif ? 'Cliquez pour remplacer le fichier' : 'Cliquez pour ajouter un fichier'}</span>
                                            <input 
                                                type="file" 
                                                accept="image/*,.pdf" 
                                                className="hidden" 
                                                onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                                            />
                                        </label>
                                        {edition?.proof_url && !proofFile && !sansJustificatif && (
                                            <div className="flex justify-between items-center min-h-11 text-sm">
                                                {justificatif(edition, 'Voir le fichier actuel')}
                                                <button type="button" className="text-red-500 hover:underline min-h-11" onClick={() => setSansJustificatif(true)}>Retirer</button>
                                            </div>
                                        )}
                                        {sansJustificatif && !proofFile && (
                                            <div className="flex justify-between items-center min-h-11 text-sm">
                                                <span>Le fichier sera retiré à l'enregistrement.</span>
                                                <button type="button" className="link link-primary min-h-11" onClick={() => setSansJustificatif(false)}>Le garder</button>
                                            </div>
                                        )}
                                        {proofFile && (
                                            <button 
                                                type="button" 
                                                className="text-xs text-red-500 mt-1 hover:underline w-full text-center"
                                                onClick={() => setProofFile(null)}
                                            >
                                                Retirer le fichier
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Full Width Description */}
                            <div>
                                <label className="block text-sm font-bold text-base-content/80 mb-1">Description</label>
                                <textarea 
                                    className="textarea textarea-bordered w-full bg-base-200 border p-2 rounded"
                                    value={formData.description}
                                    onChange={(e) => setFormData({...formData, description: e.target.value})}
                                    rows={3}
                                    placeholder="Détails supplémentaires..."
                                />
                            </div>

                            <div className="flex justify-end gap-3 pt-4 border-t">
                                <Button type="button" variant="ghost" onClick={() => setShowForm(false)}>Annuler</Button>
                                <Button type="submit" variant="primary" disabled={envoi}>{envoi ? 'Enregistrement' : 'Enregistrer'}</Button>
                            </div>
                        </form>
                    </Card>
                </div>
            )}

            {/* List */}
            <Card className="overflow-hidden p-0 border-none shadow-sm">
                {/* Téléphone : le tableau y dépassait de l'écran et coupait les actions. */}
                <ul className="md:hidden divide-y divide-base-300">
                    {!expenses.length && <li className="p-8 text-center text-base-content/60">{loading ? 'Chargement' : 'Aucune dépense enregistrée'}</li>}
                    {expenses.map(item => (
                        <li key={item.id} className="p-4">
                            <div className="flex justify-between gap-3">
                                <span className="font-bold min-w-0 break-words">{item.category}</span>
                                <span className="font-bold text-red-600 whitespace-nowrap">-{montant(item)}</span>
                            </div>
                            <p className="text-sm text-base-content/70 break-words">
                                {[format(new Date(item.date_expense), 'dd/MM/yyyy'), item.supplier_name, item.building_name].filter(Boolean).join(' · ')}
                            </p>
                            {item.description && <p className="text-sm text-base-content/70 break-words">{item.description}</p>}
                            <div className="flex items-center justify-between min-h-11 text-sm">
                                <span>{justificatif(item, 'Justificatif')}</span>
                                {canWrite && actions(item)}
                            </div>
                        </li>
                    ))}
                </ul>
                {/* Masqué par un bloc : la classe « table » de daisyUI annule « hidden » posée sur le tableau lui-même. */}
                <div className="hidden md:block">
                <table className="table w-full text-left">
                    <thead className="bg-base-200">
                        <tr>
                            <th className="p-4">Date</th>
                            <th className="p-4">Catégorie</th>
                            <th className="p-4">Description</th>
                            <th className="p-4">Montant</th>
                            <th className="p-4">Justif.</th>
                            {canWrite && <th className="p-4 text-right">Actions</th>}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                        {expenses.length === 0 ? (
                            <tr><td colSpan={6} className="p-8 text-center text-base-content/50">{loading ? 'Chargement' : 'Aucune dépense enregistrée'}</td></tr>
                        ) : (
                            expenses.map(item => (
                                <tr key={item.id} className="hover:bg-base-200">
                                    <td className="p-4 whitespace-nowrap">{format(new Date(item.date_expense), 'dd/MM/yyyy')}</td>
                                    <td className="p-4">
                                        <span className="inline-block bg-base-300 px-2 py-1 rounded text-xs font-bold text-base-content/70">
                                            {item.category}
                                        </span>
                                    </td>
                                    <td className="p-4">
                                        <div className="font-medium text-base-content/90">{item.supplier_name}</div>
                                        <div className="text-xs text-base-content/60">{[item.description, item.building_name].filter(Boolean).join(' · ')}</div>
                                    </td>
                                    <td className="p-4 font-mono font-bold text-red-600">
                                        -{new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XOF' }).format(Number(item.amount))}
                                    </td>
                                    <td className="p-4">
                                        {justificatif(item) || <span className="text-base-content/40">—</span>}
                                    </td>
                                    {canWrite && <td className="p-4 text-right">{actions(item)}</td>}
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
                </div>
            </Card>
        </div>
    );
};

export default FinanceExpenses;
