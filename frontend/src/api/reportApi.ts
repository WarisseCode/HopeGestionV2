// frontend/src/api/reportApi.ts
import { getToken } from './authApi';

import { API_URL } from '../config';
import { saveBlob } from '../utils/saveBlob';

export interface BuildingStats {
    building_id: string | null;
    stats: {
        total_lots: number;
        occupied_lots: number;
        reserved_lots: number;
        vacant_lots: number;
        /** Loyers mensuels des lots vacants, en FCFA. */
        vacant_rent: number;
        occupancy_rate: number;
        /** Les moins remplis d'abord. */
        buildings: { id: number; nom: string; total: number; occupes: number; taux: number }[];
        financial_performance: {
            month: number;
            year: number;
            total_due: number;
            total_paid: number;
            total_remaining: number;
            collection_efficiency: number;
        }
    }
}

export async function getBuildingStats(id: number | 'all'): Promise<BuildingStats> {
    const token = getToken();
    if (!token) throw new Error('Non authentifié');

    const res = await fetch(`${API_URL}/finances/stats/building/${id}`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || 'Erreur lors de la récupération des stats');
    }
    return res.json();
}

export async function getGlobalStats(): Promise<any> {
    const token = getToken();
    if (!token) throw new Error('Non authentifié');

    const res = await fetch(`${API_URL}/finances/stats`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || 'Erreur lors de la récupération des stats globales');
    }
    return res.json();
}

export async function getChartData(period = '6m'): Promise<{ name: string; revenus: number; depenses: number }[]> {
    const token = getToken();
    if (!token) throw new Error('Non authentifié');
    const res = await fetch(`${API_URL}/dashboard/chart-data?period=${period}`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Erreur chargement chart');
    const data = await res.json();
    return data.chartData || [];
}

export async function exportExcel(startDate?: string, endDate?: string): Promise<void> {
    const token = getToken();
    if (!token) throw new Error('Non authentifié');

    let url = `${API_URL}/finances/export/excel`;
    const params = new URLSearchParams();
    if (startDate) params.append('start_date', startDate);
    if (endDate) params.append('end_date', endDate);
    if (params.toString()) url += `?${params.toString()}`;

    const res = await fetch(url, {
        headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
        throw new Error('Erreur lors de l\'exportation Excel');
    }

    saveBlob(await res.blob(), `Rapport_Financier_${new Date().toISOString().split('T')[0]}.xlsx`);
}
