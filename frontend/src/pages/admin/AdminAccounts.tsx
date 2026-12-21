// Rubrique « Comptes » : utilisateurs et agences au même endroit.
import React, { Suspense } from 'react';
import { Users, Building } from 'lucide-react';
import AdminTabs from '../../components/admin/AdminTabs';
import { lazyWithReload } from '../../utils/lazyWithReload';

const AdminUsers = lazyWithReload(() => import('./AdminUsers'));
const AdminAgencies = lazyWithReload(() => import('./AdminAgencies'));

const Loader = () => (
  <div className="flex items-center justify-center p-12">
    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
  </div>
);

const AdminAccounts: React.FC = () => (
  <AdminTabs
    tabs={[
      { key: 'utilisateurs', label: 'Utilisateurs', icon: <Users size={16} /> },
      { key: 'agences', label: 'Agences', icon: <Building size={16} /> },
    ]}
  >
    {(active) => (
      <Suspense fallback={<Loader />}>
        {active === 'agences' ? <AdminAgencies /> : <AdminUsers />}
      </Suspense>
    )}
  </AdminTabs>
);

export default AdminAccounts;
