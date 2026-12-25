// Page d'un bien, ouverte par les liens partagés (T-154)
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarCheck, Home, Phone, RefreshCw } from 'lucide-react';
import PublicLayout from '../../layout/PublicLayout';
import ContactAgence from '../../components/public/ContactAgence';
import { DetailsBien, PhotosBien } from '../../components/public/FicheBien';
import { useGeolocation } from '../../hooks/useGeolocation';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';
import { hasCoords, lireBien, useFavoris, type PublicProperty } from '../../utils/biensPublics';

const CarteBiens = lazy(() => import('../../components/public/CarteBiens'));

const Bien: React.FC<{ id: string }> = ({ id }) => {
  const [bien, setBien] = useState<PublicProperty | null>(null);
  const [erreur, setErreur] = useState<'introuvable' | 'panne' | null>(null);
  const [essai, setEssai] = useState(0);
  const [contact, setContact] = useState(false);
  const geo = useGeolocation();
  const { favorites, toggleFavorite } = useFavoris();

  useEffect(() => {
    let annule = false;
    apiCall<PublicProperty>(`${API_URL}/public/lots/${encodeURIComponent(id)}`)
      .then(b => { if (!annule) setBien(lireBien(b)); })
      .catch(err => {
        const { status } = err as { status?: number };
        if (!annule) setErreur(status === 404 || status === 400 ? 'introuvable' : 'panne');
      });
    return () => { annule = true; };
  }, [id, essai]);

  // Nom de l'onglet, remis en place en quittant la page
  useEffect(() => {
    if (!bien) return;
    const avant = document.title;
    document.title = `${bien.titre} | HopeGestion`;
    return () => { document.title = avant; };
  }, [bien]);

  useEffect(() => {
    if (!contact) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setContact(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [contact]);

  if (erreur) {
    const Icone = erreur === 'panne' ? RefreshCw : Home;
    return (
      <div role="alert" className="text-center py-20">
        <div className="w-20 h-20 bg-base-100 rounded-full flex items-center justify-center text-base-content/50 mx-auto mb-6">
          <Icone size={36} aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold mb-3">{erreur === 'panne' ? 'Le bien ne se charge pas' : "Ce bien n'est plus disponible"}</h1>
        <p className="text-base-content/70 mb-8 max-w-sm mx-auto">
          {erreur === 'panne' ? 'Vérifiez votre connexion internet, puis réessayez.' : "Il a peut-être été loué ou retiré. D'autres biens sont proposés."}
        </p>
        {erreur === 'panne' ? (
          <button type="button" className="btn btn-primary rounded-xl" onClick={() => { setErreur(null); setEssai(n => n + 1); }}>Réessayer</button>
        ) : (
          <Link to="/biens-disponibles" className="btn btn-primary rounded-xl">Voir les biens disponibles</Link>
        )}
      </div>
    );
  }

  if (!bien) {
    return (
      <div aria-busy="true" aria-label="Chargement du bien" className="animate-pulse space-y-4">
        <div className="h-64 sm:h-96 bg-base-300 rounded-2xl" />
        <div className="h-8 w-1/2 bg-base-300 rounded" />
        <div className="h-24 bg-base-300 rounded-xl" />
      </div>
    );
  }

  return (
    <>
      <article className="bg-base-100 rounded-2xl border border-base-300 shadow-sm">
        <PhotosBien bien={bien} principal className="h-72 sm:h-[26rem] rounded-t-2xl" />
        <div className="p-4 sm:p-6">
          <DetailsBien bien={bien} geo={geo} favori={favorites.includes(bien.id)} onFavori={() => toggleFavorite(bien.id)} />
          {hasCoords(bien) && (
            <section className="mt-6">
              <h3 className="font-bold text-lg mb-2">Emplacement</h3>
              <Suspense fallback={<div className="h-64 rounded-2xl bg-base-300 animate-pulse" />}>
                <CarteBiens biens={[bien]} className="h-64 sm:h-80" />
              </Suspense>
            </section>
          )}
        </div>
        {/* Reste collée en bas de l'écran tant que la fiche est affichée */}
        <div className="sticky bottom-0 z-10 flex gap-2 sm:gap-3 p-3 sm:px-6 border-t border-base-300 bg-base-100 rounded-b-2xl">
          <Link to={`/reserver/${bien.id}`} className="btn btn-primary flex-1 min-h-12 rounded-xl gap-2 px-2">
            <CalendarCheck size={18} aria-hidden="true" /> Réserver
          </Link>
          <button type="button" onClick={() => setContact(true)} className="btn btn-outline flex-1 min-h-12 rounded-xl gap-2 px-2">
            <Phone size={18} aria-hidden="true" /> Contacter
          </button>
        </div>
      </article>
      {contact && <ContactAgence bien={bien} onClose={() => setContact(false)} />}
    </>
  );
};

const BienPublicPage: React.FC = () => {
  const { id = '' } = useParams();
  // Le site garde sinon la position de défilement de la page précédente
  useEffect(() => { window.scrollTo(0, 0); }, [id]);
  return (
    <PublicLayout>
      <div className="bg-base-200 min-h-screen pt-24 pb-12">
        <div className="max-w-4xl mx-auto px-4 md:px-8">
          <Link to="/biens-disponibles" className="min-h-11 inline-flex items-center gap-2 mb-2 text-sm font-semibold text-base-content hover:text-primary">
            <ArrowLeft size={18} aria-hidden="true" /> Tous les biens
          </Link>
          {/* key : repart de zéro quand on passe d'un bien à un autre */}
          <Bien key={id} id={id} />
        </div>
      </div>
    </PublicLayout>
  );
};

export default BienPublicPage;
