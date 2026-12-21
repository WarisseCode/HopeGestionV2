// frontend/src/components/SignupForm.tsx
import toast from 'react-hot-toast';
import React, { useState } from 'react';
import { 
  User, 
  Mail, 
  Phone, 
  Lock, 
  Building2, 
  ArrowRight,
  Eye,
  EyeOff,
} from 'lucide-react';
import Button from './ui/Button';
import Input from './ui/Input';
import PhoneInput from './ui/PhoneInput';
import Alert from './ui/Alert';
import Select from './ui/Select';
import Card from './ui/Card';
import { useNavigate } from 'react-router-dom';
import { GoogleLogin } from '@react-oauth/google';
import { registerUser } from '../api/authApi';
import { API_URL, BRANDING } from '../config';

interface SignupFormProps {
  onSignupSuccess: () => void;
  onGoBackToHome: () => void;
  onNavigateToLogin: () => void;
}

const SignupForm: React.FC<SignupFormProps> = ({ onSignupSuccess, onGoBackToHome, onNavigateToLogin }) => {
  const navigate = useNavigate();
  const [formData, setFormData] = useState({
    nom: '',
    prenoms: '',
    email: '',
    telephone: '',
    password: '',
    confirmPassword: '',
    userType: 'gestionnaire'
  });
  
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState<string | null>('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const getPasswordStrength = (pwd: string): { score: number; label: string; color: string } => {
    let score = 0;
    if (pwd.length >= 8) score++;
    if (/[A-Z]/.test(pwd)) score++;
    if (/[0-9]/.test(pwd)) score++;
    if (/[^A-Za-z0-9]/.test(pwd)) score++;
    const levels = [
      { label: '', color: 'bg-base-300' },
      { label: 'Faible', color: 'bg-error' },
      { label: 'Moyen', color: 'bg-warning' },
      { label: 'Bon', color: 'bg-success' },
      { label: 'Fort', color: 'bg-success' },
    ];
    return { score, ...levels[score] };
  };

  const passwordStrength = getPasswordStrength(formData.password);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    
    // Validation simple
    if (formData.password !== formData.confirmPassword) {
      setError('Les mots de passe ne correspondent pas');
      return;
    }
    
    if (formData.password.length < 6) {
      setError('Le mot de passe doit contenir au moins 6 caractères');
      return;
    }
    
    if (!formData.nom || !formData.prenoms || !formData.email || !formData.telephone) {
      setError('Veuillez remplir tous les champs obligatoires');
      return;
    }
    
    setLoading(true);
    
    try {
      // Appel API pour l'inscription
      const result = await registerUser(
        formData.nom,
        formData.prenoms,
        formData.email,
        formData.telephone,
        formData.password,
        formData.userType
      );
      if (result.requiresVerification === false) {
        // Vérification email désactivée par l'admin : le compte est déjà utilisable, pas de code à saisir.
        toast.success('Compte créé. Vous pouvez vous connecter.');
        navigate('/login');
        return;
      }
      // Rediriger vers la page de vérification d'email
      navigate('/verify-email', { state: { email: formData.email } });
      
    } catch (err: any) {
      setError(err.message || 'Une erreur est survenue lors de l\'inscription. Veuillez réessayer.');
      console.error('Erreur d\'inscription:', err);
    } finally {
      setLoading(false);
    }
  };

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
                    // Force full page reload to ensure token is properly recognized
                    window.location.href = '/dashboard';
                }
            } else {
                setError(data.message || 'Erreur Google OAuth');
            }
        } catch (err) {
            setError('Erreur d\'inscription avec Google');
        } finally {
            setGoogleLoading(false);
        }
    };

  return (
    <div className="min-h-screen flex items-center justify-center bg-base-200 p-4">
      <Card className="w-full max-w-md" padding="lg">
          <div className="text-center mb-6">
            <img src={BRANDING.logos.main} alt={BRANDING.name} className="block w-full max-w-[280px] h-auto mx-auto mb-5" />
            <h2 className="text-2xl font-bold text-base-content">Créer un compte</h2>
            <p className="text-base-content/70 mt-2">Rejoignez {BRANDING.name} pour gérer vos biens immobiliers</p>
          </div>
          
          {error && <Alert variant="error">{error}</Alert>}
          
          <form onSubmit={handleSubmit}>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <Input
                  label="Nom"
                  name="nom"
                  type="text"
                  placeholder="Votre nom"
                  value={formData.nom}
                  onChange={handleChange}
                  startIcon={<User size={16} />}
                  required
                />
                <Input
                  label="Prénoms"
                  name="prenoms"
                  type="text"
                  placeholder="Vos prénoms"
                  value={formData.prenoms}
                  onChange={handleChange}
                  startIcon={<User size={16} />}
                  required
                />
              </div>
              
              <Input
                label="Email"
                name="email"
                type="email"
                placeholder="votre@email.com"
                value={formData.email}
                onChange={handleChange}
                startIcon={<Mail size={16} />}
                required
              />
              
              <PhoneInput
                label="Téléphone"
                name="telephone"
                value={formData.telephone}
                onChange={(fullNumber) => setFormData(prev => ({ ...prev, telephone: fullNumber }))}
                defaultCountry="BJ"
                required
              />
              
              <div>
                <Input
                  label="Mot de passe"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  value={formData.password}
                  onChange={handleChange}
                  autoComplete="new-password"
                  startIcon={<Lock size={16} />}
                  endIcon={
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="text-base-content/60 hover:text-base-content"
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  }
                  required
                />
                {formData.password.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="flex gap-1">
                      {[1, 2, 3, 4].map((level) => (
                        <div
                          key={level}
                          className={`h-1 flex-1 rounded-full transition-all duration-300 ${
                            passwordStrength.score >= level ? passwordStrength.color : 'bg-base-300'
                          }`}
                        />
                      ))}
                    </div>
                    {passwordStrength.label && (
                      <p className="text-xs text-base-content/60">
                        Force : <span className="font-semibold">{passwordStrength.label}</span>
                        {passwordStrength.score < 3 && ' — ajoutez majuscules, chiffres ou caractères spéciaux'}
                      </p>
                    )}
                  </div>
                )}
              </div>
              
              <Input
                label="Confirmer le mot de passe"
                name="confirmPassword"
                type={showConfirmPassword ? "text" : "password"}
                placeholder="••••••••"
                value={formData.confirmPassword}
                onChange={handleChange}
                autoComplete="new-password"
                startIcon={<Lock size={16} />}
                endIcon={
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="text-base-content/60 hover:text-base-content"
                  >
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                }
                required
              />
            </div>
            
            <Select
              label="Type de compte"
              name="userType"
              value={formData.userType}
              onChange={(e) => setFormData({...formData, userType: e.target.value})}
              options={[
                { value: 'gestionnaire', label: 'Gestionnaire' },
                { value: 'agent_recouvreur', label: 'Agent Recouvreur' },
                { value: 'comptable', label: 'Comptable' }
              ]}
              required
            />
            <p className="text-xs text-base-content/50 mt-1 px-1">
              Vous êtes propriétaire ? Contactez votre gestionnaire pour recevoir une invitation sur la plateforme.
            </p>
            
            <Button 
              type="submit" 
              variant="primary" 
              className="w-full mt-6"
              disabled={loading}
            >
              {loading ? 'Inscription en cours...' : 'Créer mon compte'}
              <ArrowRight size={16} className="ml-2" />
            </Button>
          </form>

          <div className="mt-4">
              {googleLoading ? (
                  <div className="flex justify-center">
                      <span className="loading loading-spinner loading-md"></span>
                  </div>
              ) : (
                  <div className="flex justify-center">
                      <GoogleLogin
                          onSuccess={handleGoogleSuccess}
                          onError={() => setError('Erreur d\'inscription Google')}
                          text="signup_with"
                          size="large"
                          width={300}
                      />
                  </div>
              )}
          </div>
          
          <div className="divider my-6">OU</div>
          
          <div className="text-center">
            <p className="text-sm text-base-content/70">
              Vous avez déjà un compte ?{' '}
              <button
                type="button"
                onClick={onNavigateToLogin}
                className="text-primary font-medium hover:underline"
              >
                Connectez-vous
              </button>
            </p>
          </div>
      </Card>
    </div>
  );
};

export default SignupForm;