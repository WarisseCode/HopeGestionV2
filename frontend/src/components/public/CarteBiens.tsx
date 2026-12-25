// Carte des biens (T-154). Fond OpenStreetMap : gratuit, sans clé ; sa mention est obligatoire.
import React, { useEffect, useMemo } from 'react';
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatPrice, hasCoords, type PublicProperty } from '../../utils/biensPublics';

interface CarteBiensProps {
  biens: PublicProperty[];
  /** Absent : simple repère, sans fenêtre (page d'un bien) */
  onVoir?: (bien: PublicProperty) => void;
  className?: string;
}

const prix = (b: PublicProperty) => (b.loyer > 0 ? `${formatPrice(b.loyer)} FCFA` : 'Sur demande');

// Cadre la carte sur les biens affichés, y compris quand les filtres changent
const Cadrer: React.FC<{ points: [number, number][] }> = ({ points }) => {
  const map = useMap();
  useEffect(() => {
    if (points.length) map.fitBounds(L.latLngBounds(points), { padding: [50, 50], maxZoom: 15 });
  }, [map, points]);
  return null;
};

const CarteBiens: React.FC<CarteBiensProps> = ({ biens, onVoir, className = '' }) => {
  // Les lots d'un même immeuble ont la même position : un seul repère, sinon un seul serait cliquable
  const groupes = useMemo(() => {
    const parPosition = new Map<string, { position: [number, number]; biens: PublicProperty[] }>();
    for (const b of biens) {
      if (!hasCoords(b)) continue;
      const cle = `${b.latitude.toFixed(5)},${b.longitude.toFixed(5)}`;
      const g = parPosition.get(cle) ?? { position: [b.latitude, b.longitude] as [number, number], biens: [] };
      g.biens.push(b);
      parPosition.set(cle, g);
    }
    return [...parPosition.values()];
  }, [biens]);
  const points = useMemo(() => groupes.map(g => g.position), [groupes]);

  return (
    // isolate : les étages internes de la carte (z-index 400 à 1000) passeraient devant la barre
    // du site et les fenêtres
    <div className={`isolate overflow-hidden rounded-2xl border border-base-300 ${className}`}>
      {/* Molette coupée : elle zoomerait la carte quand on fait simplement défiler la page */}
      <MapContainer center={points[0] ?? [6.37, 2.43]} zoom={14} scrollWheelZoom={false} className="w-full h-full">
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          maxZoom={19}
        />
        <Cadrer points={points} />
        {groupes.map(g => {
          const titre = g.biens.length > 1 ? `${g.biens.length} biens` : prix(g.biens[0]);
          return (
            <Marker
              key={g.position.join()}
              position={g.position}
              title={titre}
              alt={titre}
              // Étiquette dessinée en HTML : l'image par défaut de Leaflet se perd à la construction
              // du site. Son texte ne contient que des nombres, jamais une saisie.
              icon={L.divIcon({
                className: 'group outline-none',
                iconSize: [0, 0],
                html: `<span class="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-primary text-primary-content border-2 border-white shadow-lg px-3 py-1.5 text-xs font-bold group-focus-visible:ring-4 group-focus-visible:ring-sky-400">${titre}</span>`,
              })}
            >
              {onVoir && (
                <Popup>
                  <ul className="m-0 p-0 list-none max-h-56 overflow-y-auto">
                    {g.biens.map(b => (
                      <li key={b.id}>
                        <button type="button" onClick={() => onVoir(b)} className="w-full min-h-11 text-left py-1.5 cursor-pointer text-gray-900 hover:underline">
                          <span className="block font-semibold">{b.titre}</span>
                          <span className="block text-xs text-gray-700">{prix(b)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </Popup>
              )}
            </Marker>
          );
        })}
      </MapContainer>
    </div>
  );
};

export default CarteBiens;
