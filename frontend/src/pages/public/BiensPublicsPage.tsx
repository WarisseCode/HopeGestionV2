// frontend/src/pages/public/BiensPublicsPage.tsx
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  MapPin, 
  Home, 
  Maximize2, 
  Filter, 
  Search, 
  X, 
  Phone,
  Grid3X3,
  List,
  Heart,
  Share2,
  Navigation,
  Locate,
  Loader2,
  CalendarCheck,
  BedDouble, Bath,
  PlayCircle,
} from 'lucide-react';
import { useSearchParams, Link } from 'react-router-dom';
import PublicLayout from '../../layout/PublicLayout';
import Button from '../../components/ui/Button';
import NoPhotoPlaceholder from '../../components/ui/NoPhotoPlaceholder';
import { useGeolocation } from '../../hooks/useGeolocation';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';

// Property interface matching API response

// Property interface matching API response
interface PublicProperty {
  id: string | number;
  originalId?: number;
  isBuilding?: boolean;
  // Immeuble loué en entier : id du bâtiment (l'`id` est celui de son lot technique)
  buildingId?: number;
  // URL de la vidéo choisie par le gestionnaire (immeuble entier uniquement)
  video?: string | null;
  ref_lot: string;
  type: string;
  titre: string;
  description: string;
  surface: number;
  loyer: number;
  pieces: number;
  // null = non renseigné par le gestionnaire (avant : toujours 0, affiché « 0 Chambres »).
  chambres: number | null;
  sallesBain: number | null;
  ville: string;
  quartier: string;
  // null = coordonnées inconnues (avant : coordonnées d'Abidjan par défaut).
  latitude: number | null;
  longitude: number | null;
  image: string | null; // null = aucune photo (API publique)
  photos: string[];
  amenities: string[];
  disponible: boolean;
}

// « Quartier, Ville » sans virgule orpheline quand l'un des deux manque.
const formatLocation = (p: Pick<PublicProperty, 'quartier' | 'ville'>): string =>
  [p.quartier, p.ville].filter(Boolean).join(', ') || 'Localisation non précisée';

const hasCoords = (p: Pick<PublicProperty, 'latitude' | 'longitude'>): p is { latitude: number; longitude: number } =>
  typeof p.latitude === 'number' && typeof p.longitude === 'number';

const BiensPublicsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedType, setSelectedType] = useState<string>('');
  const [selectedCity, setSelectedCity] = useState<string>('');
  // priceRange[1] = 0 : aucun plafond (« Tous les prix »). Avant, « Tous les prix » valait
  // 1 000 000 FCFA et cachait les biens plus chers, dont les immeubles loués en entier.
  const [priceRange, setPriceRange] = useState<[number, number]>([0, 0]);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showFilters, setShowFilters] = useState(false);
  const [selectedProperty, setSelectedProperty] = useState<PublicProperty | null>(null);
  const [sortBy, setSortBy] = useState<'price-asc' | 'price-desc' | 'recent' | 'distance'>('recent');
  const [highlightedPropertyId, setHighlightedPropertyId] = useState<string | number | null>(null);
  const [maxDistance, setMaxDistance] = useState<number>(0); // 0 = no distance filter
  
  const propertyRefs = useRef<Map<string | number, HTMLDivElement>>(new Map());
  
  // Favorites (localStorage)
  const [favorites, setFavorites] = useState<(string | number)[]>(() => {
    try { return JSON.parse(localStorage.getItem('hopegestion_favorites') || '[]'); }
    catch { return []; }
  });

  const toggleFavorite = (id: string | number, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites(prev => {
      const next = prev.includes(id) ? prev.filter(f => f !== id) : [...prev, id];
      localStorage.setItem('hopegestion_favorites', JSON.stringify(next));
      return next;
    });
  };

  const shareProperty = (property: PublicProperty, e: React.MouseEvent) => {
    e.stopPropagation();
    const url = `${window.location.origin}/biens?property=${property.id}`;
    if (navigator.share) {
      navigator.share({ title: property.titre, text: property.description, url });
    } else {
      navigator.clipboard.writeText(url).then(() => alert('Lien copié !'));
    }
  };

  // Photo carousel state for modal
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  
  // Geolocation hook
  const { 
    latitude, 
    longitude, 
    loading: geoLoading, 
    error: geoError, 
    permissionGranted,
    requestLocation,
    calculateDistance,
    getDirectionsUrl
  } = useGeolocation();

  // Distance (km) au bien, ou null s'il n'a pas de coordonnées ou si la position est inconnue.
  const distanceTo = useCallback(
    (p: Pick<PublicProperty, 'latitude' | 'longitude'>) =>
      hasCoords(p) ? calculateDistance(p.latitude, p.longitude) : null,
    [calculateDistance]
  );

  // Fetch properties from API
  const [properties, setProperties] = useState<PublicProperty[]>([]);
  const [loadingProperties, setLoadingProperties] = useState(true);

  useEffect(() => {
    const fetchProperties = async () => {
      try {
        const data = await apiCall<any[]>(`${API_URL}/public/lots`);
        setProperties(data);
      } catch (err) {
        console.error('Error fetching properties:', err);
      } finally {
        setLoadingProperties(false);
      }
    };
    fetchProperties();
  }, []);

  // Derive types and cities from fetched data
  const types = useMemo(() => [...new Set(properties.map(p => p.type))], [properties]);
  const cities = useMemo(() => [...new Set(properties.map(p => p.ville).filter(Boolean))], [properties]);

  // Handle property URL parameter - scroll to and highlight property from carousel
  useEffect(() => {
    const propertyId = searchParams.get('property');
    if (propertyId) {
      // l'id dans l'URL est probablement un string normal ou un "b-ID"
      const idStr = propertyId;
      const idNum = parseInt(propertyId);
      
      const property = properties.find(p => p.id === idStr || p.id === idNum || p.originalId === idNum);
      
      if (property) {
        // Set the highlighted property for visual feedback
        setHighlightedPropertyId(property.id);
        
        // Wait for rendering then scroll to the property
        setTimeout(() => {
          const propertyElement = propertyRefs.current.get(property.id);
          if (propertyElement) {
            propertyElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
            
            // Open the property modal after a short delay
            setTimeout(() => {
              setSelectedProperty(property);
            }, 500);
          }
        }, 300);
        
        // Clear the URL parameter after handling
        setSearchParams({});
        
        // Remove highlight after animation
        setTimeout(() => {
          setHighlightedPropertyId(null);
        }, 3000);
      }
    }
  }, [searchParams, setSearchParams, properties]);

  // Filter and sort properties
  const filteredProperties = useMemo(() => {
    const filtered = properties.filter(p => {
      if (selectedType && p.type !== selectedType) return false;
      if (selectedCity && p.ville !== selectedCity) return false;
      if (Number(p.loyer) < priceRange[0] || (priceRange[1] > 0 && Number(p.loyer) > priceRange[1])) return false;
      if (searchQuery) {
        const query = searchQuery.toLowerCase();
        const matchesSearch = p.titre.toLowerCase().includes(query) || 
               p.quartier.toLowerCase().includes(query) ||
               p.ville.toLowerCase().includes(query);
        if (!matchesSearch) return false;
      }
      
      // Distance filter (only if geolocation is active and distance filter is set)
      if (maxDistance > 0 && permissionGranted && latitude && longitude) {
        const distance = distanceTo(p);
        if (distance === null || distance > maxDistance) return false;
      }
      
      return p.disponible;
    });

    // Sort
    if (sortBy === 'price-asc') {
      return [...filtered].sort((a, b) => a.loyer - b.loyer);
    } else if (sortBy === 'price-desc') {
      return [...filtered].sort((a, b) => b.loyer - a.loyer);
    } else if (sortBy === 'distance' && permissionGranted) {
      return [...filtered].sort((a, b) => {
        const distA = distanceTo(a) ?? Infinity;
        const distB = distanceTo(b) ?? Infinity;
        return distA - distB;
      });
    }

    return filtered;
  }, [properties, selectedType, selectedCity, priceRange, searchQuery, sortBy, maxDistance, permissionGranted, latitude, longitude, distanceTo]);

  const formatPrice = (price: number) => {
    return new Intl.NumberFormat('fr-FR').format(price);
  };

  const clearFilters = () => {
    setSelectedType('');
    setSelectedCity('');
    setPriceRange([0, 0]);
    setSearchQuery('');
    setMaxDistance(0);
  };


  return (
    <PublicLayout>
      {/* Hero Section */}
      <section className="pt-28 pb-12 bg-gradient-to-br from-primary/10 via-base-200 to-secondary/10 relative overflow-hidden">
        <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/cubes.png')] opacity-5" />
        <div className="max-w-7xl mx-auto px-4 md:px-8 relative z-10">
          <motion.div 
            className="text-center"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <h1 className="text-4xl md:text-6xl font-extrabold text-base-content mb-4">
              Trouvez votre <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary to-secondary">Bien Idéal</span>
            </h1>
            <p className="text-lg text-base-content/70 max-w-2xl mx-auto mb-8">
              Explorez notre catalogue de biens immobiliers disponibles à la location. 
              Appartements, villas, studios et plus encore.
            </p>
            
            {/* Search Bar */}
            <div className="max-w-3xl mx-auto bg-base-100 rounded-2xl shadow-xl p-2 flex gap-2">
              <div className="flex-1 flex items-center gap-3 px-4">
                <Search size={20} className="text-base-content/50" />
                <input
                  type="text"
                  placeholder="Rechercher par quartier, ville ou type de bien..."
                  className="w-full py-3 bg-transparent outline-none text-base-content"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <Button 
                variant="primary" 
                className="rounded-xl px-6"
                onClick={() => setShowFilters(!showFilters)}
              >
                <Filter size={18} className="mr-2" />
                Filtres
              </Button>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Filters Panel */}
      <AnimatePresence>
        {showFilters && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="bg-base-100 border-b border-base-200 overflow-hidden"
          >
            <div className="max-w-7xl mx-auto px-4 md:px-8 py-6">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                {/* Type */}
                <div>
                  <label className="block text-sm font-medium mb-2">Type de bien</label>
                  <select 
                    className="select select-bordered w-full"
                    value={selectedType}
                    onChange={(e) => setSelectedType(e.target.value)}
                  >
                    <option value="">Tous les types</option>
                    {types.map(type => (
                      <option key={type} value={type}>{type}</option>
                    ))}
                  </select>
                </div>

                {/* Ville */}
                <div>
                  <label className="block text-sm font-medium mb-2">Ville</label>
                  <select 
                    className="select select-bordered w-full"
                    value={selectedCity}
                    onChange={(e) => setSelectedCity(e.target.value)}
                  >
                    <option value="">Toutes les villes</option>
                    {cities.map(city => (
                      <option key={city} value={city}>{city}</option>
                    ))}
                  </select>
                </div>

                {/* Price Range */}
                <div>
                  <label className="block text-sm font-medium mb-2">Budget max.</label>
                  <select 
                    className="select select-bordered w-full"
                    value={priceRange[1]}
                    onChange={(e) => setPriceRange([0, parseInt(e.target.value)])}
                  >
                    <option value={0}>Tous les prix</option>
                    <option value={100000}>Jusqu'à 100.000 FCFA</option>
                    <option value={200000}>Jusqu'à 200.000 FCFA</option>
                    <option value={300000}>Jusqu'à 300.000 FCFA</option>
                    <option value={500000}>Jusqu'à 500.000 FCFA</option>
                    <option value={1000000}>Jusqu'à 1.000.000 FCFA</option>
                  </select>
                </div>

                {/* Sort */}
                <div>
                  <label className="block text-sm font-medium mb-2">Trier par</label>
                  <select 
                    className="select select-bordered w-full"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as 'price-asc' | 'price-desc' | 'recent' | 'distance')}
                  >
                    <option value="recent">Plus récents</option>
                    <option value="price-asc">Prix croissant</option>
                    <option value="price-desc">Prix décroissant</option>
                    {permissionGranted && <option value="distance">Plus proches</option>}
                  </select>
                </div>
              </div>
              
              {/* Geolocation Section */}
              <div className="mt-4 p-4 bg-base-200 rounded-xl">
                <div className="flex flex-col md:flex-row items-start md:items-center gap-4">
                  {/* Enable Location Button */}
                  <div className="flex-shrink-0">
                    {!permissionGranted ? (
                      <button
                        onClick={requestLocation}
                        disabled={geoLoading}
                        className="btn btn-primary gap-2"
                      >
                        {geoLoading ? (
                          <Loader2 size={18} className="animate-spin" />
                        ) : (
                          <Locate size={18} />
                        )}
                        {geoLoading ? 'Localisation...' : 'Activer ma position'}
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 text-success">
                        <Locate size={18} />
                        <span className="font-medium">Position activée</span>
                      </div>
                    )}
                  </div>
                  
                  {/* Distance Filter (only visible when location is enabled) */}
                  {permissionGranted && (
                    <div className="flex-1">
                      <label className="block text-sm font-medium mb-2">Distance maximum</label>
                      <select 
                        className="select select-bordered w-full md:w-auto"
                        value={maxDistance}
                        onChange={(e) => setMaxDistance(parseInt(e.target.value))}
                      >
                        <option value={0}>Toutes distances</option>
                        <option value={1}>1 km</option>
                        <option value={2}>2 km</option>
                        <option value={5}>5 km</option>
                        <option value={10}>10 km</option>
                        <option value={20}>20 km</option>
                        <option value={50}>50 km</option>
                      </select>
                    </div>
                  )}
                  
                  {/* Error message */}
                  {geoError && (
                    <div className="text-sm text-error">{geoError}</div>
                  )}
                </div>
              </div>
              
              <div className="flex justify-between items-center mt-4 pt-4 border-t border-base-200">
                <span className="text-sm text-base-content/60">
                  {filteredProperties.length} bien(s) trouvé(s)
                </span>
                <button 
                  onClick={clearFilters}
                  className="text-sm text-primary hover:underline flex items-center gap-1"
                >
                  <X size={14} />
                  Réinitialiser les filtres
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <section className="py-12 bg-base-200 min-h-screen">
        <div className="max-w-7xl mx-auto px-4 md:px-8">
          {/* Controls */}
          <div className="flex justify-between items-center mb-8">
            <h2 className="text-xl font-bold text-base-content">
              {filteredProperties.length} biens disponibles
            </h2>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setViewMode('grid')}
                className={`p-2 rounded-lg ${viewMode === 'grid' ? 'bg-primary text-primary-content' : 'bg-base-100'}`}
              >
                <Grid3X3 size={20} />
              </button>
              <button
                onClick={() => setViewMode('list')}
                className={`p-2 rounded-lg ${viewMode === 'list' ? 'bg-primary text-primary-content' : 'bg-base-100'}`}
              >
                <List size={20} />
              </button>
            </div>
          </div>

          {/* Properties Grid */}
          <div 
            className={`grid gap-6 ${viewMode === 'grid' ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}
          >
            {filteredProperties.map((property) => (
              <div
                key={property.id}
                ref={(el) => {
                  if (el) propertyRefs.current.set(property.id, el);
                }}
                className={`bg-base-100 rounded-2xl overflow-hidden shadow-lg border border-base-300 hover:shadow-2xl transition-all duration-300 group cursor-pointer ${
                  viewMode === 'list' ? 'flex flex-col md:flex-row' : ''
                } ${
                  highlightedPropertyId === property.id 
                    ? 'border-teal-500 ring-4 ring-teal-500/30 animate-pulse' 
                    : ''
                }`}
                onClick={() => {
                  setActivePhotoIndex(0);
                  setSelectedProperty(property);
                }}
              >
                {/* Image */}
                <div className={`relative overflow-hidden ${viewMode === 'list' ? 'h-52 md:h-auto md:w-80 md:flex-shrink-0' : 'h-52'}`}>
                  {property.image ? (
                    <img
                      src={property.image}
                      alt={property.titre}
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110"
                    />
                  ) : (
                    <NoPhotoPlaceholder className="w-full h-full" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent" />
                  
                  {/* Badges */}
                  <div className="absolute top-3 left-3 flex gap-2">
                    <span className={`px-3 py-1 rounded-full text-xs font-bold shadow-lg
                      ${property.type === 'Villa' ? 'bg-amber-500 text-white' : 
                        property.type === 'Appartement' ? 'bg-teal-500 text-white' :
                        property.type === 'Studio' ? 'bg-teal-600 text-white' :
                        'bg-gray-500 text-white'}`}
                    >
                      {property.type}
                    </span>
                  </div>
                  
                  {/* Actions & Distance Badge */}
                  <div className="absolute top-3 right-3 flex gap-2">
                    {/* Distance Badge */}
                    {permissionGranted && distanceTo(property) !== null && (
                      <span className="px-3 py-1 rounded-full text-xs font-bold bg-primary text-primary-content shadow-lg flex items-center gap-1">
                        <Navigation size={12} />
                        {distanceTo(property)?.toFixed(1)} km
                      </span>
                    )}
                    <button
                      className={`p-2 rounded-full transition-all hover:scale-110 opacity-0 group-hover:opacity-100 ${
                        favorites.includes(property.id) ? 'bg-red-500 text-white' : 'bg-base-100/90 text-base-content/70'
                      }`}
                      onClick={(e) => toggleFavorite(property.id, e)}
                      title={favorites.includes(property.id) ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                    >
                      <Heart size={16} className={favorites.includes(property.id) ? 'fill-white' : ''} />
                    </button>
                    <button
                      className="p-2 bg-base-100/90 rounded-full hover:bg-base-100 transition-colors opacity-0 group-hover:opacity-100"
                      onClick={(e) => shareProperty(property, e)}
                      title="Partager ce bien"
                    >
                      <Share2 size={16} className="text-base-content/70" />
                    </button>
                  </div>
                  
                  {/* Price */}
                  <div className="absolute bottom-3 left-3">
                    <div className="bg-base-100/95 backdrop-blur px-4 py-2 rounded-xl">
                      {property.loyer > 0 ? (
                        <>
                          {property.isBuilding && <span className="text-xs text-base-content/60 block leading-none mb-0.5">Immeuble entier</span>}
                          <span className="text-xl font-extrabold text-primary">{formatPrice(property.loyer)}</span>
                          <span className="text-xs text-base-content/70 ml-1">FCFA/mois</span>
                        </>
                      ) : (
                        <span className="text-sm font-semibold text-base-content/60">Sur demande</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Content */}
                <div className="p-5 flex-1">
                  <h3 className="font-bold text-lg text-base-content mb-2 group-hover:text-primary transition-colors">
                    {property.titre}
                  </h3>
                  
                  <div className="flex items-center gap-1 text-base-content/60 text-sm mb-3">
                    <MapPin size={14} className="text-primary" />
                    <span>{formatLocation(property)}</span>
                  </div>
                  
                  <p className="text-sm text-base-content/70 mb-4 line-clamp-2">
                    {property.description}
                  </p>
                  
                  {/* Specs */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-base-content/70 mb-4">
                    {property.surface > 0 && (
                      <div className="flex items-center gap-1">
                        <Maximize2 size={14} />
                        <span>{property.surface} m²</span>
                      </div>
                    )}
                    {property.pieces > 0 && (
                      <div className="flex items-center gap-1">
                        <Home size={14} />
                        <span>{property.pieces} pièce{property.pieces > 1 ? 's' : ''}</span>
                      </div>
                    )}
                    {(property.chambres ?? 0) > 0 && (
                      <div className="flex items-center gap-1">
                        <BedDouble size={14} aria-hidden="true" />
                        <span>{property.chambres} ch.</span>
                      </div>
                    )}
                    {(property.sallesBain ?? 0) > 0 && (
                      <div className="flex items-center gap-1">
                        <Bath size={14} aria-hidden="true" />
                        <span>{property.sallesBain} sdb</span>
                      </div>
                    )}
                  </div>

                  {/* Amenities : seulement ceux cochés par le gestionnaire */}
                  {property.amenities.length > 0 && (
                  <div className="flex flex-wrap gap-1 mb-4">
                    {property.amenities.slice(0, 4).map((amenity, idx) => (
                      <span 
                        key={idx} 
                        className="text-xs px-2 py-1 bg-base-200 rounded-full"
                      >
                        {amenity}
                      </span>
                    ))}
                  </div>
                  )}

                  {/* CTA */}
                  <div className="flex gap-2">
                    <Link 
                      to={`/reserver/${property.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="btn btn-primary flex-1 rounded-xl gap-2"
                    >
                      <CalendarCheck size={16} />
                      Réserver
                    </Link>
                    <Button variant="ghost" className="rounded-xl border border-base-300">
                      <Phone size={16} />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Empty State */}
          {!loadingProperties && filteredProperties.length === 0 && (
            <div className="text-center py-24">
              <div className="w-24 h-24 bg-base-200 rounded-full flex items-center justify-center text-base-content/30 mx-auto mb-6 shadow-inner">
                <Home size={48} />
              </div>
              <h3 className="text-2xl font-bold text-base-content mb-3">Aucun bien trouvé</h3>
              <p className="text-base-content/60 mb-8 max-w-sm mx-auto">
                Aucun bien ne correspond à vos critères actuels. Élargissez votre recherche.
              </p>
              <Button variant="primary" onClick={clearFilters}>Réinitialiser les filtres</Button>
            </div>
          )}

          {/* Skeleton Loader */}
          {loadingProperties && (
            <div className="grid gap-6 grid-cols-1 md:grid-cols-2 lg:grid-cols-3">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="bg-base-100 rounded-2xl overflow-hidden shadow-lg border border-base-200 animate-pulse">
                  <div className="h-52 bg-base-300" />
                  <div className="p-5 space-y-3">
                    <div className="h-5 bg-base-300 rounded w-3/4" />
                    <div className="h-4 bg-base-300 rounded w-1/2" />
                    <div className="h-3 bg-base-300 rounded w-full" />
                    <div className="h-3 bg-base-300 rounded w-5/6" />
                    <div className="flex gap-2 mt-4">
                      <div className="h-10 bg-base-300 rounded-xl flex-1" />
                      <div className="h-10 w-10 bg-base-300 rounded-xl" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Property Detail Modal */}
      <AnimatePresence>
        {selectedProperty && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            onClick={() => setSelectedProperty(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-base-100 rounded-3xl max-w-4xl w-full max-h-[90vh] overflow-y-auto shadow-2xl flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header Image / Carousel */}
              <div className="relative h-72 bg-base-200">
                {selectedProperty.photos && selectedProperty.photos.length > 1 ? (
                  <>
                    <img
                      src={selectedProperty.photos[activePhotoIndex]}
                      alt={selectedProperty.titre}
                      className="w-full h-full object-cover transition-all duration-300"
                    />
                    {/* Carousel Controls */}
                    <button
                      onClick={() => setActivePhotoIndex(i => Math.max(0, i - 1))}
                      disabled={activePhotoIndex === 0}
                      className="absolute left-3 top-1/2 -translate-y-1/2 p-2 bg-black/50 text-white rounded-full hover:bg-black/70 disabled:opacity-30"
                    >‹</button>
                    <button
                      onClick={() => setActivePhotoIndex(i => Math.min(selectedProperty.photos.length - 1, i + 1))}
                      disabled={activePhotoIndex === selectedProperty.photos.length - 1}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-2 bg-black/50 text-white rounded-full hover:bg-black/70 disabled:opacity-30"
                    >›</button>
                    {/* Dots */}
                    <div className="absolute bottom-16 left-0 right-0 flex justify-center gap-1.5">
                      {selectedProperty.photos.map((_: string, i: number) => (
                        <button key={i} onClick={() => setActivePhotoIndex(i)}
                          className={`w-2 h-2 rounded-full transition-all ${ i === activePhotoIndex ? 'bg-base-100 scale-125' : 'bg-base-100/50' }`}
                        />
                      ))}
                    </div>
                  </>
                ) : selectedProperty.image ? (
                  <img
                    src={selectedProperty.image}
                    alt={selectedProperty.titre}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <NoPhotoPlaceholder className="w-full h-full pb-16" iconSize={40} />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                <button
                  onClick={() => setSelectedProperty(null)}
                  className="absolute top-4 right-4 p-2 bg-base-100/90 rounded-full hover:bg-base-100"
                >
                  <X size={20} />
                </button>
                <div className="absolute bottom-4 left-6 text-white">
                  <span className={`px-3 py-1 rounded-full text-xs font-bold mb-2 inline-block
                    ${selectedProperty.type === 'Villa' ? 'bg-amber-500' : 
                      selectedProperty.type === 'Appartement' ? 'bg-teal-500' :
                      'bg-gray-500'}`}
                  >
                    {selectedProperty.type}
                  </span>
                  <h2 className="text-2xl font-bold">{selectedProperty.titre}</h2>
                  <div className="flex items-center gap-1 text-white/80 mt-1">
                    <MapPin size={14} />
                    <span>{formatLocation(selectedProperty)}</span>
                  </div>
                </div>
              </div>

              {/* Modal Content */}
              <div className="p-6 max-h-96 overflow-y-auto">
                <div className="flex items-center justify-between mb-6">
                  <div>
                    {selectedProperty.loyer > 0 ? (
                      <>
                        {selectedProperty.isBuilding && <span className="text-xs text-base-content/60 block">Immeuble entier</span>}
                        <span className="text-3xl font-extrabold text-primary">
                          {formatPrice(selectedProperty.loyer)}
                        </span>
                        <span className="text-base-content/60 ml-1">FCFA / mois</span>
                      </>
                    ) : (
                      <span className="text-xl font-semibold text-base-content/60">Prix sur demande</span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button className="btn btn-circle btn-ghost">
                      <Heart size={20} />
                    </button>
                    <button className="btn btn-circle btn-ghost">
                      <Share2 size={20} />
                    </button>
                  </div>
                </div>

                {/* Specs Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mb-6">
                  <div className="text-center p-4 bg-base-200 rounded-xl">
                    <Maximize2 size={24} className="mx-auto mb-2 text-primary" />
                    <div className="font-bold">{selectedProperty.surface > 0 ? `${selectedProperty.surface} m²` : 'N/C'}</div>
                    <div className="text-xs text-base-content/60">Surface</div>
                  </div>
                  <div className="text-center p-4 bg-base-200 rounded-xl">
                    <Home size={24} className="mx-auto mb-2 text-primary" />
                    <div className="font-bold">{selectedProperty.pieces || 'N/C'}</div>
                    <div className="text-xs text-base-content/60">Pièces</div>
                  </div>
                  <div className="text-center p-4 bg-base-200 rounded-xl">
                    <span className="text-2xl">🛏️</span>
                    <div className="font-bold">{selectedProperty.chambres ?? 'N/C'}</div>
                    <div className="text-xs text-base-content/60">Chambres</div>
                  </div>
                  <div className="text-center p-4 bg-base-200 rounded-xl">
                    <span className="text-2xl">🚿</span>
                    <div className="font-bold">{selectedProperty.sallesBain ?? 'N/C'}</div>
                    <div className="text-xs text-base-content/60">SDB</div>
                  </div>
                </div>

                {/* Description */}
                <div className="mb-6">
                  <h3 className="font-bold text-lg mb-2">Description</h3>
                  <p className="text-base-content/70">{selectedProperty.description}</p>
                </div>

                {/* Amenities : seulement ceux cochés par le gestionnaire */}
                {selectedProperty.amenities.length > 0 && (
                <div className="mb-6">
                  <h3 className="font-bold text-lg mb-2">Équipements</h3>
                  <div className="flex flex-wrap gap-2">
                    {selectedProperty.amenities.map((amenity, idx) => (
                      <span 
                        key={idx} 
                        className="px-3 py-2 bg-primary/10 text-primary rounded-full text-sm font-medium"
                      >
                        ✓ {amenity}
                      </span>
                    ))}
                  </div>
                </div>
                )}

                {/* Contact & Directions */}
                <div className="flex flex-col gap-3">
                  {/* Vidéo choisie par le gestionnaire : simple lien externe,
                      pas d'iframe (la CSP frame-src bloquerait la plupart des hébergeurs) */}
                  {selectedProperty.video && (
                    <a
                      href={selectedProperty.video}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-outline rounded-xl py-3 gap-2"
                    >
                      <PlayCircle size={18} />
                      Voir la vidéo
                    </a>
                  )}
                  {/* Itinéraire : seulement si le bien a des coordonnées GPS */}
                  {selectedProperty && hasCoords(selectedProperty) && (
                    permissionGranted ? (
                      <a
                        href={getDirectionsUrl(selectedProperty.latitude as number, selectedProperty.longitude as number)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-secondary-fade rounded-xl py-3 gap-2"
                      >
                        <Navigation size={18} />
                        Voir l'itinéraire
                        {distanceTo(selectedProperty) !== null && (
                          <span className="badge badge-ghost ml-2">
                            {distanceTo(selectedProperty)?.toFixed(1)} km
                          </span>
                        )}
                      </a>
                    ) : (
                      <button
                        onClick={requestLocation}
                        disabled={geoLoading}
                        className="btn btn-secondary rounded-xl py-3 gap-2"
                      >
                        {geoLoading ? (
                          <Loader2 size={18} className="animate-spin" />
                        ) : (
                          <Navigation size={18} />
                        )}
                        {geoLoading ? 'Localisation...' : 'Activer ma position pour voir l\'itinéraire'}
                      </button>
                    )
                  )}
                  
                  <div className="flex gap-3">
                    <Link 
                      to={`/reserver/${selectedProperty.id}`}
                      className="btn btn-primary flex-1 rounded-xl py-3 gap-2"
                    >
                      <CalendarCheck size={18} />
                      Réserver ce bien
                    </Link>
                    <Button variant="secondary" className="flex-1 rounded-xl py-3 border border-base-300">
                      <Phone size={18} className="mr-2" />
                      Contacter
                    </Button>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </PublicLayout>
  );
};

export default BiensPublicsPage;
