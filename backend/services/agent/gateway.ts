// Passerelle IA : le SEUL fichier qui parle au fournisseur du modèle.
//
// POURQUOI : on démarre avec un modèle gratuit (Mistral, offre d'essai) pour évaluer l'agent,
// puis on passera à un autre. Le format « chat/completions » étant partagé par la plupart des
// fournisseurs, en changer revient à modifier trois variables d'environnement. Un fournisseur
// au format différent (Claude) demandera une seconde implémentation de `AppelModele`, sans
// toucher à l'orchestrateur, aux outils ni à l'écran.
import axios from 'axios';

export interface AppelOutil { id: string; nom: string; arguments: string }

export type MessageModele =
    | { role: 'system' | 'user'; content: string }
    | { role: 'assistant'; content: string; appels?: AppelOutil[] }
    | { role: 'tool'; content: string; appelId: string; nom: string };

export interface DefinitionOutil {
    nom: string;
    description: string;
    /** Schéma JSON des paramètres. */
    parametres: Record<string, unknown>;
}

export interface ReponseModele {
    texte: string;
    appels: AppelOutil[];
    jetonsEntree: number;
    jetonsSortie: number;
}

export type AppelModele = (
    messages: MessageModele[], outils: DefinitionOutil[], delaiMs: number
) => Promise<ReponseModele>;

/** `sature` : limite de l'offre atteinte, l'utilisateur peut réessayer plus tard. */
export class ErreurModele extends Error {
    constructor(message: string, readonly sature = false) { super(message); }
}

export const configModele = () => ({
    cle: (process.env.AGENT_API_KEY || '').trim(),
    url: (process.env.AGENT_BASE_URL || 'https://api.mistral.ai/v1').trim().replace(/\/+$/, ''),
    modele: (process.env.AGENT_MODEL || 'mistral-small-latest').trim(),
});

export const modeleConfigure = (): boolean => configModele().cle !== '';

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

// L'offre gratuite limite le nombre de requêtes par seconde pour TOUT le compte : les départs
// sont espacés ici, tous utilisateurs confondus (un seul processus en production, voir PM2).
let prochainDepart = 0;
async function attendreSonTour(): Promise<void> {
    const brut = Number(process.env.AGENT_INTERVALLE_MS);
    const intervalle = Number.isFinite(brut) && process.env.AGENT_INTERVALLE_MS ? brut : 1100;
    const maintenant = Date.now();
    const depart = Math.max(maintenant, prochainDepart);
    prochainDepart = depart + intervalle;
    if (depart > maintenant) await pause(depart - maintenant);
}

const versFournisseur = (m: MessageModele) => {
    if (m.role === 'tool') return { role: 'tool', content: m.content, tool_call_id: m.appelId, name: m.nom };
    if (m.role === 'assistant' && m.appels?.length) {
        return {
            role: 'assistant', content: m.content,
            tool_calls: m.appels.map(a => ({
                id: a.id, type: 'function', function: { name: a.nom, arguments: a.arguments },
            })),
        };
    }
    return { role: m.role, content: m.content };
};

// Selon le modèle, `content` est un texte ou une liste de morceaux typés.
const lireTexte = (content: unknown): string => {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.filter(c => c?.type === 'text' && typeof c.text === 'string').map(c => c.text).join('');
};

export const appelerModele: AppelModele = async (messages, outils, delaiMs) => {
    const { cle, url, modele } = configModele();
    if (!cle) throw new ErreurModele('Clé du modèle absente.');
    const finLe = Date.now() + delaiMs;

    for (let essai = 1; ; essai++) {
        await attendreSonTour();
        const reste = finLe - Date.now();
        if (reste < 500) throw new ErreurModele('Délai dépassé.');
        // validateStatus : les refus sont traités ici. Laisser axios lever l'erreur mettrait la
        // clé (en-tête Authorization) dans un objet que les journaux du serveur affichent en entier.
        const rep = await axios.post(`${url}/chat/completions`, {
            model: modele,
            messages: messages.map(versFournisseur),
            tools: outils.map(o => ({
                type: 'function',
                function: { name: o.nom, description: o.description, parameters: o.parametres },
            })),
            tool_choice: 'auto',
            temperature: 0.1,
            max_tokens: 900,
        }, {
            headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
            timeout: reste,
            validateStatus: () => true,
        }).catch((e: any) => { throw new ErreurModele(`Fournisseur injoignable (${e?.code || 'réseau'}).`); });

        if (rep.status === 200) {
            const message = rep.data?.choices?.[0]?.message;
            if (!message) throw new ErreurModele('Réponse illisible du fournisseur.');
            return {
                texte: lireTexte(message.content),
                appels: (message.tool_calls || []).map((a: any, i: number) => ({
                    id: String(a.id || `appel${i}`),
                    nom: String(a.function?.name || ''),
                    arguments: typeof a.function?.arguments === 'string'
                        ? a.function.arguments : JSON.stringify(a.function?.arguments ?? {}),
                })),
                jetonsEntree: Number(rep.data?.usage?.prompt_tokens) || 0,
                jetonsSortie: Number(rep.data?.usage?.completion_tokens) || 0,
            };
        }

        // tool_use_failed : le modèle a mal rempli un outil. Ce n'est pas notre demande qui est
        // fausse, et un second tirage réussit en général.
        const passager = rep.status === 429 || rep.status >= 500 || rep.data?.error?.code === 'tool_use_failed';
        if (passager && essai < 3) {
            const demande = Number(rep.headers?.['retry-after']) * 1000;
            const attente = Number.isFinite(demande) && demande > 0 ? demande : 1500 * essai;
            if (Date.now() + attente < finLe - 1000) { await pause(attente); continue; }
        }
        // Le corps de l'erreur n'est pas recopié : il peut contenir la question envoyée.
        throw new ErreurModele(`Le fournisseur a répondu ${rep.status}.`, rep.status === 429);
    }
};
