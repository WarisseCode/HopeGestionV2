// Bulle flottante de l'assistant : on la fait glisser, elle se colle au côté le plus proche.
//
// Elle ne circule que dans la zone de contenu (`zone`), donc jamais sur le menu, l'en-tête ou la
// barre du bas. La place est gardée sous la forme « côté + proportion » et non en pixels : elle
// reste juste quand la fenêtre change de taille, que le menu se replie ou que le téléphone tourne.
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';

// Chargé à la première ouverture seulement.
const AssistantPanel = lazy(() => import('./AssistantPanel'));

type Cote = 'gauche' | 'droite' | 'haut' | 'bas';
interface Place { cote: Cote; part: number } // part : 0 = début du côté, 1 = fin
interface Point { x: number; y: number }
interface Zone { x: number; y: number; l: number; h: number }

const TAILLE = 56;
const MARGE = 12;
const SEUIL_GLISSER = 6; // en dessous, c'est un clic dont le doigt a un peu bougé
const FENETRE = { l: 400, h: 620 };
const HAUTEUR_MIN = 420; // en dessous (téléphone couché), la conversation prend tout l'écran
const CLE = 'assistant_place';
const DEFAUT: Place = { cote: 'droite', part: 1 };

const borner = (v: number, min: number, max: number) => Math.max(min, Math.min(v, Math.max(min, max)));

const lirePlace = (): Place => {
  try {
    const p = JSON.parse(localStorage.getItem(CLE) || 'null');
    if (p && ['gauche', 'droite', 'haut', 'bas'].includes(p.cote) && Number.isFinite(p.part)) return { cote: p.cote, part: borner(p.part, 0, 1) };
  } catch { /* stockage bloqué ou valeur abîmée : place par défaut */ }
  return DEFAUT;
};

/** Garde un rectangle l × h entièrement dans la zone. */
const dansZone = (p: Point, z: Zone, l: number, h: number): Point => ({
  x: borner(p.x, z.x + MARGE, z.x + z.l - l - MARGE),
  y: borner(p.y, z.y + MARGE, z.y + z.h - h - MARGE),
});

const versPoint = ({ cote, part }: Place, z: Zone): Point => {
  const course = { x: z.l - TAILLE - 2 * MARGE, y: z.h - TAILLE - 2 * MARGE };
  return dansZone({
    x: z.x + MARGE + (cote === 'gauche' ? 0 : cote === 'droite' ? course.x : part * course.x),
    y: z.y + MARGE + (cote === 'haut' ? 0 : cote === 'bas' ? course.y : part * course.y),
  }, z, TAILLE, TAILLE);
};

const versPlace = (p: Point, z: Zone, impose?: Cote): Place => {
  const course = { x: Math.max(1, z.l - TAILLE - 2 * MARGE), y: Math.max(1, z.h - TAILLE - 2 * MARGE) };
  const dx = p.x - z.x - MARGE, dy = p.y - z.y - MARGE;
  const distances: [Cote, number][] = [['droite', course.x - dx], ['gauche', dx], ['bas', course.y - dy], ['haut', dy]];
  const cote = impose ?? distances.reduce((a, b) => (b[1] < a[1] ? b : a))[0];
  return { cote, part: borner(cote === 'gauche' || cote === 'droite' ? dy / course.y : dx / course.x, 0, 1) };
};

/** Glisser à la souris, au doigt ou au stylet. `onFin(null)` : simple clic, ou geste annulé. */
function useGlisser(onBouge: (p: Point) => void, onFin: (p: Point | null) => void) {
  const geste = useRef<{ id: number; depart: Point; origine: Point; dernier: Point | null } | null>(null);
  const aGlisse = useRef(false);
  return {
    /** Le navigateur envoie un « clic » à la fin d'un glissement : à ignorer (sauf au clavier, detail = 0). */
    estUnClic: (e: React.MouseEvent) => e.detail === 0 || !aGlisse.current,
    commencer: (e: React.PointerEvent<HTMLElement>, origine: Point) => {
      if (e.button !== 0 || geste.current) return;
      aGlisse.current = false;
      geste.current = { id: e.pointerId, depart: { x: e.clientX, y: e.clientY }, origine, dernier: null };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    suite: {
      onPointerMove: (e: React.PointerEvent) => {
        const g = geste.current;
        if (!g || g.id !== e.pointerId) return;
        const dx = e.clientX - g.depart.x, dy = e.clientY - g.depart.y;
        if (!g.dernier && Math.hypot(dx, dy) < SEUIL_GLISSER) return;
        aGlisse.current = true;
        g.dernier = { x: g.origine.x + dx, y: g.origine.y + dy };
        onBouge(g.dernier);
      },
      onPointerUp: (e: React.PointerEvent) => {
        const g = geste.current;
        if (!g || g.id !== e.pointerId) return;
        geste.current = null;
        onFin(g.dernier);
      },
      onPointerCancel: (e: React.PointerEvent) => {
        if (geste.current?.id !== e.pointerId) return;
        geste.current = null;
        onFin(null);
      },
    },
  };
}

interface Props {
  /** Zone de contenu dans laquelle la bulle et la fenêtre se déplacent. */
  zone: React.RefObject<HTMLElement | null>;
  isMobile: boolean;
  restants: number | null;
  onRestants: (n: number) => void;
}

const AssistantFlottant: React.FC<Props> = ({ zone, isMobile, restants, onRestants }) => {
  const [aire, setAire] = useState<Zone | null>(null);
  const [place, setPlace] = useState<Place>(lirePlace);
  const [enCours, setEnCours] = useState<Point | null>(null); // bulle pendant le geste
  const [fenetre, setFenetre] = useState<Point | null>(null); // null : à côté de la bulle
  const [monte, setMonte] = useState(false);
  const [ouvert, setOuvert] = useState(false);

  useEffect(() => {
    const el = zone.current;
    if (!el) return;
    // clientWidth : sans la barre de défilement, que la bulle ne doit pas couvrir.
    const mesurer = () => { const r = el.getBoundingClientRect(); setAire({ x: r.left, y: r.top, l: el.clientWidth, h: el.clientHeight }); };
    mesurer();
    const obs = new ResizeObserver(mesurer);
    obs.observe(el);
    window.addEventListener('resize', mesurer);
    return () => { obs.disconnect(); window.removeEventListener('resize', mesurer); };
  }, [zone]);

  // À la fermeture, le clavier revient sur la bulle (redevenue visible à ce moment-là).
  const boutonBulle = useRef<HTMLButtonElement>(null);
  const etaitOuvert = useRef(false);
  useEffect(() => {
    if (etaitOuvert.current && !ouvert) boutonBulle.current?.focus({ preventScroll: true });
    etaitOuvert.current = ouvert;
  }, [ouvert]);

  const poser = (p: Place) => {
    setPlace(p);
    setFenetre(null); // la fenêtre suit la bulle à sa nouvelle place
    try { localStorage.setItem(CLE, JSON.stringify(p)); } catch { /* non mémorisée, sans gravité */ }
  };

  const bulle = useGlisser(
    p => { if (aire) setEnCours(dansZone(p, aire, TAILLE, TAILLE)); },
    p => { setEnCours(null); if (p && aire) poser(versPlace(dansZone(p, aire, TAILLE, TAILLE), aire)); },
  );
  const l = aire ? Math.min(FENETRE.l, aire.l - 2 * MARGE) : 0;
  const h = aire ? Math.min(FENETRE.h, aire.h - 2 * MARGE) : 0;
  const titre = useGlisser(p => { if (aire) setFenetre(dansZone(p, aire, l, h)); }, () => undefined);

  if (!aire) return null;
  const pleinEcran = isMobile || aire.h < HAUTEUR_MIN;
  const fixe = versPoint(place, aire);
  const position = enCours ?? fixe;
  // La fenêtre s'ouvre par-dessus la bulle, vers l'intérieur de l'écran.
  const aDroite = fixe.x + TAILLE / 2 > aire.x + aire.l / 2, enBas = fixe.y + TAILLE / 2 > aire.y + aire.h / 2;
  const coin = dansZone(fenetre ?? { x: aDroite ? fixe.x + TAILLE - l : fixe.x, y: enBas ? fixe.y + TAILLE - h : fixe.y }, aire, l, h);

  const auClavier = (e: React.KeyboardEvent) => {
    const cote = ({ ArrowLeft: 'gauche', ArrowRight: 'droite', ArrowUp: 'haut', ArrowDown: 'bas' } as Record<string, Cote>)[e.key];
    if (!cote) return;
    e.preventDefault();
    poser(versPlace(fixe, aire, cote));
  };

  return (
    <>
      {/* z-[15] : au-dessus de la page, mais sous l'en-tête (z-20), dont la recherche et les menus
          s'ouvrent par-dessus le contenu, et sous les fenêtres modales.
          Masquée et non retirée pendant la conversation : le clavier y revient à la fermeture. */}
      <button
        ref={boutonBulle}
        type="button"
        onPointerDown={e => bulle.commencer(e, fixe)}
        {...bulle.suite}
        onClick={e => { if (bulle.estUnClic(e)) { setMonte(true); setOuvert(true); } }}
        onKeyDown={auClavier}
        aria-label="Ouvrir l'assistant"
        aria-describedby="assistant-aide"
        title="Assistant (glisser pour déplacer)"
        style={{ left: position.x, top: position.y, width: TAILLE, height: TAILLE }}
        className={`fixed z-[15] grid place-items-center rounded-full bg-primary text-primary-content shadow-lg ring-2 ring-base-100 touch-none select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary print:hidden ${
          enCours ? 'cursor-grabbing shadow-2xl' : 'cursor-grab motion-safe:transition-[left,top] motion-safe:duration-200'} ${ouvert ? 'invisible' : ''}`}
      >
        <Sparkles size={24} aria-hidden="true" />
      </button>
      <span id="assistant-aide" className="sr-only">Les flèches du clavier déplacent ce bouton d'un côté à l'autre de l'écran.</span>

      {/* Reste monté une fois ouvert : fermer ou changer de page garde la réponse en cours */}
      {monte && (
        <Suspense fallback={null}>
          <AssistantPanel
            ouvert={ouvert}
            isMobile={pleinEcran}
            style={pleinEcran ? undefined : { left: coin.x, top: coin.y, width: l, height: h }}
            poignee={pleinEcran ? undefined : {
              // Un bouton du titre reste un bouton : il ne démarre pas un déplacement.
              onPointerDown: e => { if (!(e.target as HTMLElement).closest('button')) titre.commencer(e, coin); },
              ...titre.suite,
            }}
            restants={restants}
            onRestants={onRestants}
            onClose={() => setOuvert(false)}
          />
        </Suspense>
      )}
    </>
  );
};

export default AssistantFlottant;
