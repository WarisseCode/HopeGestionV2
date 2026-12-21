// Rubrique « Abonnements & revenus » : plans/abonnements et revenus de la plateforme ensemble.
import React, { Suspense } from 'react';
import { CreditCard, DollarSign } from 'lucide-react';
import AdminTabs from '../../components/admin/AdminTabs';
import { lazyWithReload } from '../../utils/lazyWithReload';

const AdminSubscriptions = lazyWithReload(() => import('./AdminSubscriptions'));
const AdminFinances = lazyWithReload(() => import('./AdminFinances'));

const Loader = () => (
  <div className="flex items-center justify-center p-12">
    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
  </div>
);

const AdminBilling: React.FC = () => (
  <AdminTabs
    tabs={[
      { key: 'abonnements', label: 'Abonnements', icon: <CreditCard size={16} /> },
      { key: 'revenus', label: 'Revenus', icon: <DollarSign size={16} /> },
    ]}
  >
    {(active) => (
      <Suspense fallback={<Loader />}>
        {active === 'revenus' ? <AdminFinances /> : <AdminSubscriptions />}
      </Suspense>
    )}
  </AdminTabs>
);

export default AdminBilling;
