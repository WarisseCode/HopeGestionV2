import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Menu, X } from 'lucide-react';
import { BRANDING } from '../../config';
import { useConnecte } from '../../hooks/useConnecte';

const PublicNavbar: React.FC = () => {
    const [scrolled, setScrolled] = useState(false);
    const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
    const location = useLocation();
    const connecte = useConnecte();

    const closeMobileMenu = () => setIsMobileMenuOpen(false);

    useEffect(() => {
        const handleScroll = () => setScrolled(window.scrollY > 20);
        window.addEventListener('scroll', handleScroll);
        return () => window.removeEventListener('scroll', handleScroll);
    }, []);

    const navLinks = [
        { name: 'Fonctionnalités', path: '/fonctionnalites' },
        { name: 'Qui sommes-nous', path: '/a-propos' },
        { name: 'Tarifs', path: '/#tarifs' },
        { name: 'FAQ', path: '/#faq' },
        { name: 'Contact', path: '/#contact' },
    ];

    return (
        <>
            <motion.div
                initial={{ y: -100 }}
                animate={{ y: 0 }}
                className={`navbar fixed top-0 z-50 transition-all duration-300 px-4 md:px-8 md:py-3
                    ${scrolled || isMobileMenuOpen ? 'bg-base-100/90 backdrop-blur-md shadow-sm' : 'bg-transparent'}`}
            >
                <div className="navbar-start">
                    <Link to="/" className="hover:opacity-80 transition-opacity flex items-center gap-2">
                        <img src={BRANDING.logos.main} alt={BRANDING.name} className="h-10 md:h-12 w-auto" />
                    </Link>
                </div>

                <div className="navbar-center hidden lg:flex">
                    <ul className="menu menu-horizontal px-1 font-medium">
                        {navLinks.map((link) => (
                            <li key={link.name}>
                                {link.path.startsWith('/#') && location.pathname === '/' ? (
                                    <a href={link.path.substring(1)}>{link.name}</a>
                                ) : (
                                    <Link to={link.path}>{link.name}</Link>
                                )}
                            </li>
                        ))}
                        <li>
                            <Link
                                to="/biens-disponibles"
                                className={`font-semibold text-primary hover:text-primary transition-colors ${
                                    location.pathname.startsWith('/biens-disponibles') ? 'text-primary font-bold' : ''
                                }`}
                            >
                                Biens disponibles
                            </Link>
                        </li>
                    </ul>
                </div>

                <div className="navbar-end gap-2">
                    {/* /dashboard dirige chacun vers son espace (gestionnaire, propriétaire, locataire) */}
                    {connecte ? (
                        <Link to="/dashboard" className="btn btn-primary btn-sm md:btn-md rounded-full px-4 md:px-6 hidden sm:flex">
                            Mon espace
                        </Link>
                    ) : (
                        <>
                            <Link to="/login" className="btn btn-ghost btn-sm md:btn-md hidden sm:flex">
                                Connexion
                            </Link>
                            <Link to="/signup" className="btn btn-primary btn-sm md:btn-md rounded-full px-4 md:px-6 hidden sm:flex">
                                Commencer
                            </Link>
                        </>
                    )}
                    {/* Hamburger — visible en dessous de lg */}
                    <button
                        type="button"
                        onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
                        className="btn btn-ghost btn-sm btn-square lg:hidden"
                        aria-label={isMobileMenuOpen ? 'Fermer le menu' : 'Ouvrir le menu'}
                        aria-expanded={isMobileMenuOpen ? 'true' : 'false'}
                    >
                        {isMobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
                    </button>
                </div>
            </motion.div>

            {/* Menu mobile déroulant */}
            <AnimatePresence>
                {isMobileMenuOpen && (
                    <motion.div
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -8 }}
                        transition={{ duration: 0.18 }}
                        className="fixed top-16 left-0 right-0 z-40 bg-base-100/95 backdrop-blur-md shadow-lg border-b border-base-200 lg:hidden"
                    >
                        <ul className="menu w-full p-4 pb-2 gap-1" onClick={closeMobileMenu}>
                            {navLinks.map((link) => (
                                <li key={link.name}>
                                    {link.path.startsWith('/#') && location.pathname === '/' ? (
                                        <a
                                            href={link.path.substring(1)}
                                            className="py-3 text-base font-medium"
                                        >
                                            {link.name}
                                        </a>
                                    ) : (
                                        <Link to={link.path} className="py-3 text-base font-medium">
                                            {link.name}
                                        </Link>
                                    )}
                                </li>
                            ))}
                            <li>
                                <Link to="/biens-disponibles" className="py-3 text-base font-semibold text-primary">
                                    Biens disponibles
                                </Link>
                            </li>
                        </ul>
                        {/* Connexion / Commencer : hors du .menu daisyUI (un divider ou un flex dans un <li> de menu
                            y est mal rendu). Masqués à partir de sm, où ils sont déjà visibles dans la barre. */}
                        <div className="px-4 pb-4 sm:hidden">
                            <div className="divider my-0" />
                            <div className="flex gap-3">
                                {connecte ? (
                                    <Link to="/dashboard" onClick={closeMobileMenu} className="btn btn-primary min-h-11 rounded-full flex-1">
                                        Mon espace
                                    </Link>
                                ) : (
                                    <>
                                        <Link to="/login" onClick={closeMobileMenu} className="btn btn-ghost min-h-11 flex-1">
                                            Connexion
                                        </Link>
                                        <Link to="/signup" onClick={closeMobileMenu} className="btn btn-primary min-h-11 rounded-full flex-1">
                                            Commencer
                                        </Link>
                                    </>
                                )}
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </>
    );
};

export default PublicNavbar;
