import React from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';

interface KPICardProps {
  icon: React.ElementType;
  label: string;
  value: string | number;
  /** Précision sous la valeur (ex. : part des prêts dans les dépenses) */
  detail?: string;
  color: 'blue' | 'green' | 'teal' | 'orange' | 'pink';
  trend?: {
    value: string;
    label: string;
    positive: boolean;
  };
  onClick?: () => void;
}

const colorClasses = {
  blue: {
    bg: 'bg-base-100 dark:bg-base-100',
    border: 'border-blue-100 dark:border-blue-900/30',
    iconBg: 'bg-blue-50 dark:bg-blue-900/20',
    iconText: 'text-blue-600 dark:text-blue-400',
    gradient: 'from-blue-500/10 to-blue-500/5 dark:from-blue-500/20 dark:to-blue-500/10',
    shadow: 'shadow-blue-500/5 hover:shadow-blue-500/10 dark:shadow-none'
  },
  green: {
    bg: 'bg-base-100 dark:bg-base-100',
    border: 'border-green-100 dark:border-green-900/30',
    iconBg: 'bg-green-50 dark:bg-green-900/20',
    iconText: 'text-green-600 dark:text-green-400',
    gradient: 'from-green-500/10 to-green-500/5 dark:from-green-500/20 dark:to-green-500/10',
    shadow: 'shadow-green-500/5 hover:shadow-green-500/10 dark:shadow-none'
  },
  teal: {
    bg: 'bg-base-100 dark:bg-base-100',
    border: 'border-teal-100 dark:border-teal-900/30',
    iconBg: 'bg-teal-50 dark:bg-teal-900/20',
    iconText: 'text-teal-600 dark:text-teal-400',
    gradient: 'from-teal-500/10 to-teal-500/5 dark:from-teal-500/20 dark:to-teal-500/10',
    shadow: 'shadow-teal-500/5 hover:shadow-teal-500/10 dark:shadow-none'
  },
  orange: {
    bg: 'bg-base-100 dark:bg-base-100',
    border: 'border-orange-100 dark:border-orange-900/30',
    iconBg: 'bg-orange-50 dark:bg-orange-900/20',
    iconText: 'text-orange-600 dark:text-orange-400',
    gradient: 'from-orange-500/10 to-orange-500/5 dark:from-orange-500/20 dark:to-orange-500/10',
    shadow: 'shadow-orange-500/5 hover:shadow-orange-500/10 dark:shadow-none'
  },
  pink: {
    bg: 'bg-base-100 dark:bg-base-100',
    border: 'border-pink-100 dark:border-pink-900/30',
    iconBg: 'bg-pink-50 dark:bg-pink-900/20',
    iconText: 'text-pink-600 dark:text-pink-400',
    gradient: 'from-pink-500/10 to-pink-500/5 dark:from-pink-500/20 dark:to-pink-500/10',
    shadow: 'shadow-pink-500/5 hover:shadow-pink-500/10 dark:shadow-none'
  }
};

const KPICard: React.FC<KPICardProps> = ({ icon: Icon, label, value, detail, color, trend, onClick }) => {
  const classes = colorClasses[color] || colorClasses.blue;
  // MotionConfig reducedMotion="user" rend le survol instantané sans le supprimer : la carte se
  // soulevait encore (y −5 px, ×1,02). Aucun déplacement si l'OS réduit les animations (T-054a)
  const reduceMotion = useReducedMotion();

  return (
    <motion.div 
      onClick={onClick}
      // Carte cliquable atteignable au clavier, comme ui/Card (T-049) : seulement si onClick est fourni
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onClick();
      } : undefined}
      className={`relative overflow-hidden rounded-2xl p-5 border ${classes.border} ${classes.bg} shadow-lg ${classes.shadow} h-full min-h-[150px] flex flex-col justify-between transition-all duration-300 hover:shadow-xl ${onClick ? 'cursor-pointer hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary' : ''}`}
      whileHover={reduceMotion ? undefined : { y: -5, scale: 1.02 }}
      transition={{ type: "spring", stiffness: 300, damping: 20 }}
    >
      
      <div className="relative z-10 flex flex-col h-full justify-between gap-4">
        <div className="flex justify-between items-start">
          <div className={`${classes.iconBg} p-2.5 rounded-xl ring-4 ring-white dark:ring-base-200`}>
            <Icon className={`w-5 h-5 ${classes.iconText}`} />
          </div>
          {trend && (
            <div className={`flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold ${
              trend.positive ? 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-400'
            }`}>
              {trend.positive ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
              <span>{trend.value}</span>
            </div>
          )}
        </div>
        
        <div>
          <p className="text-sm font-medium text-base-content/70 dark:text-base-content/70 mb-1">{label}</p>
          {/* Montant long (dizaines de millions) : réduit, sinon il était coupé au bord de la carte */}
          <h3 className={`${String(value).length > 14 ? 'text-lg' : 'text-2xl'} font-bold text-base-content/90 dark:text-base-content tracking-tight`}>{value}</h3>
          {detail && <p className="text-xs text-base-content/70 mt-1">{detail}</p>}
          {trend && (
            <p className="text-xs text-base-content/70 dark:text-base-content/70 mt-1">
              {trend.label}
            </p>
          )}
        </div>
      </div>
    </motion.div>
  );
};

export default KPICard;
