// frontend/src/components/LoginForm.tsx

import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { GoogleLogin } from '@react-oauth/google';
import { isAdminHost } from '../utils/adminHost';
import { loginUser } from '../api/authApi';
import { ArrowLeft, Loader2, Eye, EyeOff } from 'lucide-react';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import Alert from '../components/ui/Alert';
import { API_URL, BRANDING } from '../config';

interface LoginFormProps {
    onLoginSuccess: () => void;
    onGoBackToHome: () => void;
    onNavigateToSignup: () => void;
}

const LoginForm: React.FC<LoginFormProps> = ({ onLoginSuccess, onGoBackToHome, onNavigateToSignup }) => {
    const navigate = useNavigate();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setLoading(true);

        try {
            await loginUser(email, password);
            onLoginSuccess();
        } catch (err: any) {
            if (err.message && err.message.includes('Veuillez vérifier votre adresse email')) {
                // Redirection vers OTP si compte non vérifié
                navigate('/verify-email', { state: { email } });
            } else {
                setError(err.message || 'Échec de la connexion. Veuillez vérifier vos identifiants.');
            }
        } finally {
            setLoading(false);
        }
    };
    
    // ... rest of component


    const [googleLoading, setGoogleLoading] = useState(false);

    const handleGoogleSuccess = async (credentialResponse: any) => {
        setGoogleLoading(true);
        setError(null);

        try {
            const response = await fetch(`${API_URL}/auth/google`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ credential: credentialResponse.credential }),
            });

            const data = await response.json();

            if (response.ok) {
                localStorage.setItem('userToken', data.token);
                window.dispatchEvent(new Event('auth-change'));

                if (data.needsProfileCompletion) {
                    navigate('/complete-profile');
                } else {
                    navigate('/dashboard');
                }
            } else {
                setError(data.message || 'Erreur Google OAuth');
            }
        } catch (err) {
            setError('Erreur de connexion avec Google');
        } finally {
            setGoogleLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-base-200 flex items-center justify-center px-4">
            <div className="w-full max-w-md bg-base-100 rounded-xl shadow-lg border border-base-200 p-8">
                <div className="flex flex-col items-center mb-8">
                    <div className="w-full max-w-[280px] mb-5">
                        <img src={BRANDING.logos.main} alt={BRANDING.name} className="w-full h-auto" />
                    </div>
                    <h2 className="text-2xl font-bold text-base-content">Connexion</h2>
                    <p className="text-base-content/60 mt-1">Heureux de vous revoir !</p>
                </div>
                
                {error && (
                    <Alert variant="error" className="mb-6">
                        {error}
                    </Alert>
                )}

                <form onSubmit={handleSubmit} className="space-y-6">
                    <Input
                        label="Adresse Email"
                        type="email"
                        placeholder="email@exemple.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                        autoFocus
                    />

                    <Input
                        label="Mot de passe"
                        type={showPassword ? "text" : "password"}
                        placeholder="••••••••"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        endIcon={
                            <button
                                type="button"
                                onClick={() => setShowPassword(!showPassword)}
                                className="text-base-content/60 hover:text-base-content cursor-pointer"
                            >
                                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                            </button>
                        }
                        required
                    />

                    <div className="flex justify-end">
                        <Link to="/forgot-password" className="text-sm text-primary hover:text-primary-focus font-medium">Mot de passe oublié ?</Link>
                    </div>

                    <Button 
                        type="submit" 
                        variant="primary" 
                        className="w-full py-3" 
                        disabled={loading}
                    >
                        {loading ? (
                            <>
                                <Loader2 className="animate-spin mr-2" size={18} />
                                Chargement...
                            </>
                        ) : 'Se connecter'}
                    </Button>
                </form>

                {/* Sous-domaine admin : pas de Google (non autorisé dans la console Google) ni de
                    création de compte — l'espace est réservé à l'équipe, qui a déjà un compte. */}
                {!isAdminHost && (
                <div className="mt-6">
                    {googleLoading ? (
                        <div className="flex justify-center">
                            <span className="loading loading-spinner loading-md"></span>
                        </div>
                    ) : (
                        <div className="flex justify-center">
                            <GoogleLogin
                                onSuccess={handleGoogleSuccess}
                                onError={() => setError('Erreur de connexion Google')}
                                text="continue_with"
                                size="large"
                                width={300}
                            />
                        </div>
                    )}
                </div>
                )}

                {!isAdminHost && (
                <div className="mt-6 text-center text-sm">
                    <span className="text-base-content/60">Pas encore de compte ? </span>
                    <button 
                        onClick={onNavigateToSignup} 
                        className="text-primary hover:text-primary-focus font-semibold hover:underline"
                    >
                        Créer un compte
                    </button>
                </div>
                )}

                {!isAdminHost && (
                <>
                <div className="divider my-8 text-base-content/50">OU</div>

                <Button 
                    variant="ghost" 
                    className="w-full py-3"
                    onClick={onGoBackToHome}
                >
                    <ArrowLeft size={18} className="mr-2" /> Retour à l'accueil
                </Button>
                </>
                )}
            </div>
        </div>
    );
};

export default LoginForm;
