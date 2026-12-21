// Barre d'onglets du panel admin.
//
// POURQUOI l'onglet vit dans l'URL (?tab=…) : un lien, un rafraîchissement ou le bouton « retour »
// ramènent sur le bon onglet, et les anciennes adresses (/admin/agencies…) peuvent rediriger vers
// « leur » onglet sans casser les favoris. Un état local perdrait tout cela.
import React from 'react';
import { useSearchParams } from 'react-router-dom';

export interface AdminTab {
  key: string;
  label: string;
  icon?: React.ReactNode;
}

interface AdminTabsProps {
  tabs: AdminTab[];
  /** Onglet affiché quand l'URL n'en précise pas (ou précise un onglet inconnu). */
  defaultTab?: string;
  children: (activeKey: string) => React.ReactNode;
}

const AdminTabs: React.FC<AdminTabsProps> = ({ tabs, defaultTab, children }) => {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const active = tabs.some((t) => t.key === requested) ? (requested as string) : (defaultTab ?? tabs[0].key);

  const select = (key: string) => {
    const next = new URLSearchParams(params);
    if (key === (defaultTab ?? tabs[0].key)) next.delete('tab');
    else next.set('tab', key);
    setParams(next, { replace: true });
  };

  return (
    <div className="space-y-6">
      {/* overflow-x-auto : sur mobile, les onglets défilent au lieu de déborder de la page */}
      <div role="tablist" aria-label="Sections" className="flex gap-1 overflow-x-auto border-b border-base-300 -mx-1 px-1">
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => select(t.key)}
              className={`flex items-center gap-2 whitespace-nowrap px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors
                ${on ? 'border-primary text-primary font-bold' : 'border-transparent text-base-content/60 hover:text-base-content'}`}
            >
              {t.icon}
              {t.label}
            </button>
          );
        })}
      </div>
      <div role="tabpanel">{children(active)}</div>
    </div>
  );
};

export default AdminTabs;
