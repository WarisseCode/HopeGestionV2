// Contenu de la fiche d'un bien, commun à la fenêtre de la liste et à la page du bien (T-154) :
// une seule version à tenir à jour.
import React, { useState } from 'react';
import {
  Bath, BedDouble, CalendarDays, ChevronLeft, ChevronRight, Heart, Home, Loader2, MapPin, Maximize2,
  Navigation, PlayCircle, Share2,
} from 'lucide-react';
import NoPhotoPlaceholder from '../ui/NoPhotoPlaceholder';
import type { useGeolocation } from '../../hooks/useGeolocation';
import {
  disponibleAPartirDu, formatLocation, formatPrice, formatSurface, hasCoords, partagerBien, totalEntree,
  type PublicProperty,
} from '../../utils/biensPublics';

interface PhotosBienProps {
  bien: PublicProperty;
  titreId?: string;
  /** Titre principal de la page (h1) ou titre d'une fenêtre (h2) */
  principal?: boolean;
  className: string;
}

export const PhotosBien: React.FC<PhotosBienProps> = ({ bien, titreId, principal, className }) => {
  const [index, setIndex] = useState(0);
  const Titre = principal ? 'h1' : 'h2';
  const total = bien.photos.length;
  const fleche = 'absolute top-[30%] sm:top-1/2 -translate-y-1/2 w-11 h-11 inline-flex items-center justify-center bg-black/50 text-white rounded-full hover:bg-black/70 disabled:opacity-30';
  return (
    <div className={`relative bg-base-200 overflow-hidden ${className}`}>
      {total > 0 ? (
        <img src={bien.photos[index]} alt={`${bien.titre}, photo ${index + 1}`} className="w-full h-full object-cover" />
      ) : (
        <NoPhotoPlaceholder className="w-full h-full pb-16" iconSize={40} />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent pointer-events-none" />
      {total > 1 && (
        <>
          <button type="button" aria-label="Photo précédente" disabled={index === 0} onClick={() => setIndex(i => i - 1)} className={`${fleche} left-3`}>
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
          <button type="button" aria-label="Photo suivante" disabled={index === total - 1} onClick={() => setIndex(i => i + 1)} className={`${fleche} right-3`}>
            <ChevronRight size={22} aria-hidden="true" />
          </button>
          <span className="absolute top-4 left-4 px-2.5 py-1 rounded-full bg-black/60 text-white text-xs font-semibold tabular-nums">{index + 1} / {total}</span>
        </>
      )}
      <div className="absolute bottom-4 left-4 right-4 sm:left-6 sm:right-6 text-white pointer-events-none">
        <span className={`px-3 py-1 rounded-full text-xs font-bold mb-2 inline-block ${bien.type === 'Villa' ? 'bg-amber-500' : bien.type === 'Appartement' ? 'bg-teal-500' : 'bg-gray-500'}`}>
          {bien.type}
        </span>
        <Titre id={titreId} className="text-2xl font-bold break-words">{bien.titre}</Titre>
        <p className="flex items-center gap-1 text-white/80 mt-1">
          <MapPin size={14} aria-hidden="true" /> {formatLocation(bien)}
        </p>
      </div>
    </div>
  );
};

interface DetailsBienProps {
  bien: PublicProperty;
  geo: ReturnType<typeof useGeolocation>;
  favori: boolean;
  onFavori: () => void;
}

export const DetailsBien: React.FC<DetailsBienProps> = ({ bien, geo, favori, onFavori }) => {
  const distance = hasCoords(bien) ? geo.calculateDistance(bien.latitude, bien.longitude) : null;
  const libreLe = disponibleAPartirDu(bien);
  const total = totalEntree(bien);
  const caracteristiques = [
    { icone: Maximize2, valeur: bien.surface > 0 ? `${formatSurface(bien.surface)} m²` : 'N/C', nom: 'Surface' },
    { icone: Home, valeur: bien.pieces || 'N/C', nom: 'Pièces' },
    { icone: BedDouble, valeur: bien.chambres ?? 'N/C', nom: 'Chambres' },
    { icone: Bath, valeur: bien.sallesBain ?? 'N/C', nom: 'Salles de bain' },
  ];
  return (
    <>
      <div className="flex items-start justify-between gap-2 mb-6">
        <div>
          {bien.loyer > 0 ? (
            <>
              {bien.isBuilding && <span className="text-xs text-base-content/60 block">Immeuble entier</span>}
              <span className="text-3xl font-extrabold text-primary">{formatPrice(bien.loyer)}</span>
              <span className="text-base-content/60 ml-1">FCFA / mois</span>
            </>
          ) : (
            <span className="text-xl font-semibold text-base-content/60">Prix sur demande</span>
          )}
          <p className="flex items-center gap-1.5 mt-1 text-sm text-base-content/80">
            <CalendarDays size={15} aria-hidden="true" className="shrink-0" />
            {libreLe ? `Libre à partir du ${libreLe}` : 'Libre maintenant'}
          </p>
        </div>
        <div className="flex shrink-0">
          <button type="button" className="btn btn-circle btn-ghost" onClick={onFavori} aria-label="Favori" aria-pressed={favori} title={favori ? 'Retirer des favoris' : 'Ajouter aux favoris'}>
            <Heart size={20} className={favori ? 'fill-red-500 text-red-500' : ''} />
          </button>
          <button type="button" className="btn btn-circle btn-ghost" onClick={() => partagerBien(bien)} aria-label="Partager ce bien" title="Partager ce bien">
            <Share2 size={20} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mb-6">
        {caracteristiques.map(({ icone: Icone, valeur, nom }) => (
          <div key={nom} className="text-center p-3 sm:p-4 bg-base-200 rounded-xl">
            <Icone size={24} aria-hidden="true" className="mx-auto mb-2 text-primary" />
            <div className="font-bold">{valeur}</div>
            <div className="text-xs text-base-content/70">{nom}</div>
          </div>
        ))}
      </div>

      {/* Seulement ce que le gestionnaire a renseigné */}
      {(bien.caution || (bien.avance && bien.loyer > 0)) && (
        <div className="mb-6">
          <h3 className="font-bold text-lg mb-2">À prévoir à l'entrée</h3>
          <dl className="rounded-xl border border-base-300 divide-y divide-base-300 text-sm">
            {bien.caution && (
              <div className="flex justify-between gap-3 px-4 py-3">
                <dt className="text-base-content/70">Caution</dt>
                <dd className="font-semibold text-right">{formatPrice(bien.caution)} FCFA</dd>
              </div>
            )}
            {bien.avance && bien.loyer > 0 && (
              <div className="flex justify-between gap-3 px-4 py-3">
                <dt className="text-base-content/70">Avance ({bien.avance} mois de loyer)</dt>
                <dd className="font-semibold text-right">{formatPrice(bien.avance * bien.loyer)} FCFA</dd>
              </div>
            )}
            {total !== null && !!bien.avance && (
              <div className="flex justify-between gap-3 px-4 py-3 font-bold">
                <dt>Total</dt>
                <dd className="text-right text-primary">{formatPrice(total)} FCFA</dd>
              </div>
            )}
          </dl>
        </div>
      )}

      <div className="mb-6">
        <h3 className="font-bold text-lg mb-2">Description</h3>
        <p className="text-base-content/80 whitespace-pre-line break-words">{bien.description}</p>
      </div>

      {bien.amenities.length > 0 && (
        <div className="mb-6">
          <h3 className="font-bold text-lg mb-2">Équipements</h3>
          <div className="flex flex-wrap gap-2">
            {bien.amenities.map(a => (
              <span key={a} className="px-3 py-2 bg-primary/10 text-primary rounded-full text-sm font-medium">✓ {a}</span>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3">
        {/* Simple lien externe, pas d'iframe (la CSP frame-src bloquerait la plupart des hébergeurs) */}
        {bien.video && (
          <a href={bien.video} target="_blank" rel="noopener noreferrer" className="btn btn-outline rounded-xl py-3 gap-2">
            <PlayCircle size={18} aria-hidden="true" /> Voir la vidéo
          </a>
        )}
        {hasCoords(bien) && (geo.permissionGranted ? (
          <a href={geo.getDirectionsUrl(bien.latitude, bien.longitude)} target="_blank" rel="noopener noreferrer" className="btn btn-outline rounded-xl py-3 gap-2">
            <Navigation size={18} aria-hidden="true" /> Voir l'itinéraire
            {distance !== null && <span className="badge badge-ghost ml-2">{distance.toFixed(1)} km</span>}
          </a>
        ) : (
          <button type="button" onClick={geo.requestLocation} disabled={geo.loading} className="btn btn-outline rounded-xl h-auto min-h-12 py-2 gap-2">
            {geo.loading ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <Navigation size={18} aria-hidden="true" />}
            {geo.loading ? 'Localisation...' : "Activer ma position pour voir l'itinéraire"}
          </button>
        ))}
        {geo.error && hasCoords(bien) && <p role="alert" className="text-sm text-base-content">{geo.error}</p>}
      </div>
    </>
  );
};
