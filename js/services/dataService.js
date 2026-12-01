import { supabaseClient } from '../config/supabase.js';
import { state } from '../state/store.js';
import { parseLoanMeta } from '../utils/helpers.js';

export async function fetchAllPortalData() {
    if (!supabaseClient) return;

    const [profRes, loanRes, loanPayRes, savDepRes, savWithRes, invRes, cfRes] = await Promise.all([
        supabaseClient.from('profiles').select('*').order('full_name', { ascending: true }),
        supabaseClient.from('loans').select('*').order('created_at', { ascending: false }),
        supabaseClient.from('loan_payments').select('*').order('created_at', { ascending: false }),
        supabaseClient.from('savings_deposits').select('*').order('created_at', { ascending: false }),
        supabaseClient.from('savings_withdrawals').select('*').order('created_at', { ascending: false }),
        supabaseClient.from('investments').select('*').order('created_at', { ascending: false }),
        supabaseClient.from('business_cashflow').select('*').order('entry_date', { ascending: true })
    ]);

    if (profRes.error) console.error('[dataService:profiles]', profRes.error);
    if (loanRes.error) console.error('[dataService:loans]', loanRes.error);
    if (loanPayRes.error) console.error('[dataService:loan_payments]', loanPayRes.error);
    if (savDepRes.error) console.error('[dataService:savings_deposits]', savDepRes.error);
    if (savWithRes.error) console.error('[dataService:savings_withdrawals]', savWithRes.error);
    if (invRes.error) console.error('[dataService:investments]', invRes.error);
    if (cfRes.error) console.error('[dataService:business_cashflow]', cfRes.error);

    state.allProfiles = profRes.data || [];
    state.allLoans = loanRes.data || [];
    state.allLoanPayments = loanPayRes.data || [];
    state.allSavingsDeposits = savDepRes.data || [];
    state.allSavingsWithdrawals = savWithRes.data || [];
    state.allInvestments = (invRes.data || []).map(inv => ({
        ...inv,
        user_id: inv.user_id || inv.investor_id,
        status: (inv.status || 'pending').toLowerCase()
    }));
    state.allCashflow = cfRes.data || [];

    await autoRecoverMissingProfiles();

    if (state.currentUser) {
        const freshProfile = state.allProfiles.find(
            p => String(p.id) === String(state.currentUser.id)
        );
        if (freshProfile) state.currentProfile = freshProfile;
    }
}

export async function autoRecoverMissingProfiles() {
    const knownIds = new Set(state.allProfiles.map(p => p.id));
    const orphanMap = new Map();

    state.allLoans.forEach(l => {
        if (l.user_id && !knownIds.has(l.user_id)) {
            const meta = parseLoanMeta(l);
            const extractedName = meta.applicantName || `Recovered Member (${String(l.user_id).slice(0, 6)})`;
            if (!orphanMap.has(l.user_id)) {
                orphanMap.set(l.user_id, {
                    id: l.user_id,
                    email: `recovered-${String(l.user_id).slice(0, 6)}@bayanfund.local`,
                    full_name: extractedName,
                    role: 'user',
                    credit_score: 650,
                    max_loan_limit: 10000,
                    savings_balance: 0,
                    invested_capital: 0,
                    _isRecovered: true
                });
            }
        }
    });

    [
        ...state.allSavingsDeposits,
        ...state.allSavingsWithdrawals,
        ...state.allInvestments,
        ...(state.allLoanPayments || [])
    ].forEach(rec => {
        if (rec.user_id && !knownIds.has(rec.user_id) && !orphanMap.has(rec.user_id)) {
            orphanMap.set(rec.user_id, {
                id: rec.user_id,
                email: `recovered-${String(rec.user_id).slice(0, 6)}@bayanfund.local`,
                full_name: `Recovered Member (${String(rec.user_id).slice(0, 6)})`,
                role: 'user',
                credit_score: 650,
                max_loan_limit: 10000,
                savings_balance: 0,
                invested_capital: 0,
                _isRecovered: true
            });
        }
    });

    if (orphanMap.size > 0) {
        const recoveredList = Array.from(orphanMap.values());
        state.allProfiles = [...state.allProfiles, ...recoveredList];
        for (const rp of recoveredList) {
            const { _isRecovered, ...cleanRow } = rp;
            await supabaseClient.from('profiles').upsert([cleanRow]);
        }
    }
}

export function getProfileById(userId) {
    return state.allProfiles.find(p => String(p.id) === String(userId)) || {
        id: userId,
        full_name: userId ? `Member (${String(userId).slice(0, 6)})` : 'Unknown Member',
        email: '',
        role: 'user',
        credit_score: 650,
        max_loan_limit: 10000,
        savings_balance: 0,
        invested_capital: 0
    };
}

export function getLoansForMember(profile) {
    if (!profile) return [];
    const targetName = (profile.full_name || '').trim().toLowerCase();
    return state.allLoans.filter(loan => {
        if (String(loan.user_id) === String(profile.id)) return true;
        if (targetName && targetName.length >= 3 && !targetName.startsWith('recovered member')) {
            const meta = parseLoanMeta(loan);
            const appName = (meta.applicantName || '').trim().toLowerCase();
            if (appName && appName === targetName) return true;
        }
        return false;
    });
}
