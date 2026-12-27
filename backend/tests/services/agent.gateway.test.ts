/** Passerelle IA : format envoyé au fournisseur, nouvelle tentative, et clé jamais divulguée. */
import axios from 'axios';
import { appelerModele } from '../../services/agent/gateway';

jest.mock('axios');
const post = axios.post as jest.Mock;
const ok = (message: object) => ({ status: 200, headers: {}, data: { choices: [{ message }], usage: { prompt_tokens: 12, completion_tokens: 3 } } });
const avant = { ...process.env };
beforeEach(() => { post.mockReset(); Object.assign(process.env, { AGENT_API_KEY: 'cle-secrete', AGENT_INTERVALLE_MS: '0' }); delete process.env.AGENT_BASE_URL; delete process.env.AGENT_MODEL; });
afterAll(() => { process.env = avant; });

it('envoie outils et résultats au format attendu, et lit la réponse', async () => {
    post.mockResolvedValue(ok({ content: null, tool_calls: [{ id: 'abc123def', function: { name: 'lots_vacants', arguments: '{}' } }] }));
    const r = await appelerModele([
        { role: 'user', content: 'q' },
        { role: 'assistant', content: '', appels: [{ id: 'x1', nom: 'o', arguments: '{}' }] },
        { role: 'tool', content: '{"n":1}', appelId: 'x1', nom: 'o' },
    ], [{ nom: 'o', description: 'd', parametres: { type: 'object' } }], 5000);
    expect(r).toEqual({ texte: '', appels: [{ id: 'abc123def', nom: 'lots_vacants', arguments: '{}' }], jetonsEntree: 12, jetonsSortie: 3 });
    const [url, corps] = post.mock.calls[0];
    expect(url).toBe('https://api.mistral.ai/v1/chat/completions');
    expect(corps).toMatchObject({
        model: 'mistral-small-latest', tools: [{ type: 'function', function: { name: 'o' } }],
        messages: [{ role: 'user' }, { tool_calls: [{ id: 'x1', type: 'function', function: { name: 'o' } }] }, { role: 'tool', tool_call_id: 'x1', name: 'o' }],
    });
});
it('réessaie quand le fournisseur est saturé', async () => {
    post.mockResolvedValueOnce({ status: 429, headers: { 'retry-after': '0.01' }, data: {} }).mockResolvedValueOnce(ok({ content: 'Bonjour' }));
    expect((await appelerModele([], [], 5000)).texte).toBe('Bonjour');
});
it('réessaie quand le modèle a mal rempli un outil, mais pas sur une autre erreur 400', async () => {
    post.mockResolvedValueOnce({ status: 400, headers: { 'retry-after': '0.01' }, data: { error: { code: 'tool_use_failed' } } }).mockResolvedValueOnce(ok({ content: 'Bonjour' }));
    expect((await appelerModele([], [], 5000)).texte).toBe('Bonjour');
    post.mockReset().mockResolvedValue({ status: 400, headers: {}, data: {} });
    await expect(appelerModele([], [], 5000)).rejects.toThrow('400');
    expect(post).toHaveBeenCalledTimes(1);
});
it('clé refusée : une seule tentative, et la clé absente du message', async () => {
    post.mockResolvedValue({ status: 401, headers: {}, data: { message: 'cle-secrete' } });
    const e = await appelerModele([], [], 5000).catch(x => x);
    expect(e.message).toBe('Le fournisseur a répondu 401.');
    expect(post).toHaveBeenCalledTimes(1);
});
it("panne réseau : l'erreur d'origine, qui contient la clé, n'est pas transmise", async () => {
    post.mockRejectedValue(Object.assign(new Error('x'), { code: 'ECONNRESET', config: { headers: { Authorization: 'Bearer cle-secrete' } } }));
    const e = await appelerModele([], [], 5000).catch(x => x);
    expect(e.message).toContain('ECONNRESET');
    expect(JSON.stringify({ ...e, m: e.message })).not.toContain('cle-secrete');
});
