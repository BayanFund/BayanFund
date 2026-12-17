import { buildNotificationsFeed } from './notifications.js';
import { createIsolatedClient, supabaseClient } from '../config/supabase.js';
import { state } from '../state/store.js';
import {
    addDays,
    addMonths,
    buildLoanPurposeWithMeta,
    closeModal,
    escapeHTML,
    formatDate,
    formatPHP,
    getCleanCashflowDesc,
    getStatusBadge,
    openModal,
    parseCashflowInterest,
    parseLoanMeta,
    showToast,
    toISODate
} from '../utils/helpers.js';
import { fetchAllPortalData, getLoansForMember, getProfileById } from '../services/dataService.js';
import { processAllInvestorAutoYields } from './investor.js';

function normStatus(val) {
    return String(val || 'pending').trim().toLowerCase();
}

export function switchAdminTab(tab) {
    const tabs = ['cashflow', 'members', 'loans', 'savings', 'deposits'];
    tabs.forEach(t => {
        const btn = document.getElementById(`admin-tab-${t}`);
        const panel = document.getElementById(`admin-panel-${t}`);
        if (!btn || !panel) return;

        if (t === tab) {
            panel.classList.remove('hidden');
            btn.className = 'flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-slate-900 text-white shadow-sm transition';
        } else {
            panel.classList.add('hidden');
            btn.className = 'flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-100 transition';
        }
    });
}

export function computeCashflowMetrics() {
    let totalCashIn = 0;
    let totalCashOut = 0;
    let collectedInterest = 0;
    let totalExpensesAndYields = 0;

    state.allCashflow.forEach(entry => {
        const amt = Number(entry.amount) || 0;
        const intAmt = parseCashflowInterest(entry);
        const cat = (entry.category || '').toLowerCase();

        if (entry.type === 'in') {
            totalCashIn += amt;
            collectedInterest += intAmt;
            if (intAmt === 0 && cat.includes('interest')) {
                collectedInterest += amt;
            }
        } else {
            totalCashOut += amt;
            if (cat.includes('expense') || cat.includes('yield') || cat.includes('dividend')) {
                totalExpensesAndYields += amt;
            }
        }
    });

    const loanMetaInterest = state.allLoans.reduce((s, l) => s + parseLoanMeta(l).interestEarned, 0);
    if (loanMetaInterest > collectedInterest) {
        collectedInterest = loanMetaInterest;
    }

    const expectedInterest = state.allLoans
        .filter(l => normStatus(l.status) === 'active')
        .reduce((sum, l) => {
            const meta = parseLoanMeta(l);
            if (meta.loanType === 'balloon') {
                return sum + ((Number(l.amount) || 0) * 0.07);
            }
            const unpaidInterest = Math.max(0, (Number(l.total_payable) || 0) - (Number(l.amount) || 0) - meta.interestEarned);
            return sum + unpaidInterest;
        }, 0);

    return {
        totalCashIn,
        totalCashOut,
        collectedInterest,
        expectedInterest,
        totalExpensesAndYields,
        netProfit: collectedInterest - totalExpensesAndYields,
        netLiquidCash: totalCashIn - totalCashOut
    };
}

export function checkUnsyncedLoanReleases() {
    const disbursedLoans = state.allLoans.filter(l => {
        const s = normStatus(l.status);
        return s === 'active' || s === 'paid';
    });
    const missingLoans = disbursedLoans.filter(loan => {
        const shortTag = `[Loan #${String(loan.id).slice(0, 8)}]`;
        return !state.allCashflow.some(cf => cf.type === 'out' && (cf.description || '').includes(shortTag));
    });

    const banner = document.getElementById('unsynced-loans-banner');
    if (banner) {
        if (missingLoans.length > 0) {
            const missingSum = missingLoans.reduce((s, l) => s + (Number(l.amount) || 0), 0);
            document.getElementById('unsynced-loans-msg').textContent =
                `${missingLoans.length} approved/disbursed loan(s) totaling ${formatPHP(missingSum)} have not yet been deducted from Cash on Hand.`;
            banner.classList.remove('hidden');
        } else {
            banner.classList.add('hidden');
        }
    }
    return missingLoans;
}

export async function syncMissingLoanReleasesToCashflow() {
    const missingLoans = checkUnsyncedLoanReleases();
    if (!missingLoans.length) {
        showToast('All released loans are already synced with Cashflow.', 'info');
        return;
    }

    const entries = missingLoans.map(loan => {
        const prof = getProfileById(loan.user_id);
        const meta = parseLoanMeta(loan);
        const borrower = meta.applicantName || prof.full_name || 'Member';
        return {
            type: 'out',
            entry_type: 'out',
            category: 'Loan Disbursement',
            amount: Number(loan.amount) || 0,
            description: `[Loan #${String(loan.id).slice(0, 8)}] Principal released to ${borrower}`,
            entry_date: meta.appliedDate || toISODate(new Date(loan.created_at || Date.now()))
        };
    });

    const { error } = await supabaseClient.from('business_cashflow').insert(entries);
    if (error) {
        console.error('[admin:syncMissingLoanReleasesToCashflow]', error);
        showToast(`Sync failed: ${error.message}`, 'error');
        return;
    }

    showToast(`Deducted ${missingLoans.length} released loan(s) from Cash on Hand!`, 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export function openReconcileCashModal() {
    const metrics = computeCashflowMetrics();
    document.getElementById('rec-current-cash').textContent = formatPHP(metrics.netLiquidCash);
    document.getElementById('rec-target-cash').value = '0';
    openModal('reconcile-cash-modal');
}

export async function submitCashReconciliation(event) {
    event.preventDefault();
    const metrics = computeCashflowMetrics();
    const targetCash = Number(document.getElementById('rec-target-cash').value) || 0;
    const reason = document.getElementById('rec-reason').value.trim();
    const diff = targetCash - metrics.netLiquidCash;

    if (Math.abs(diff) < 0.01) {
        showToast('Cash on Hand already matches the target balance.', 'info');
        closeModal('reconcile-cash-modal');
        return;
    }

    const entry = {
        type: diff > 0 ? 'in' : 'out',
        entry_type: diff > 0 ? 'in' : 'out',
        category: 'Cash Reconciliation Adjustment',
        amount: Math.abs(diff),
        description: reason,
        entry_date: toISODate(new Date())
    };

    const { error } = await supabaseClient.from('business_cashflow').insert([entry]);
    if (error) {
        console.error('[admin:submitCashReconciliation]', error);
        showToast(`Adjustment failed: ${error.message}`, 'error');
        return;
    }

    closeModal('reconcile-cash-modal');
    showToast(`Cash on Hand updated to ${formatPHP(targetCash)}.`, 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export function renderAdminDashboard() {
    checkUnsyncedLoanReleases();
    const metrics = computeCashflowMetrics();

    const activePrincipalOut = state.allLoans
        .filter(l => normStatus(l.status) === 'active')
        .reduce((s, l) => s + (Number(l.amount) || 0), 0);
    const totalMemberSavings = state.allProfiles.reduce((s, p) => s + (Number(p.savings_balance) || 0), 0);

    const pendingLoans = state.allLoans.filter(l => normStatus(l.status) === 'pending').length;
    const pendingLoanPayments = (state.allLoanPayments || []).filter(p => normStatus(p.status) === 'pending').length;
    const pendingSav = state.allSavingsDeposits.filter(d => normStatus(d.status) === 'pending').length +
                       state.allSavingsWithdrawals.filter(w => normStatus(w.status) === 'pending').length;
    const pendingInv = state.allInvestments.filter(i => normStatus(i.status) === 'pending').length;

    document.getElementById('admin-kpi-net-cash').textContent = formatPHP(metrics.netLiquidCash);
    document.getElementById('admin-kpi-disbursed').textContent = formatPHP(activePrincipalOut);
    document.getElementById('admin-kpi-savings').textContent = formatPHP(totalMemberSavings);
    document.getElementById('admin-kpi-pending-total').textContent = pendingLoans + pendingLoanPayments + pendingSav + pendingInv;

    document.getElementById('admin-kpi-members').textContent = state.allProfiles.length;
    document.getElementById('admin-badge-loans').textContent = pendingLoans + pendingLoanPayments;
    document.getElementById('admin-badge-savings').textContent = pendingSav;
    document.getElementById('admin-badge-deposits').textContent = pendingInv;

    document.getElementById('cf-total-in').textContent = formatPHP(metrics.totalCashIn);
    document.getElementById('cf-total-out').textContent = formatPHP(metrics.totalCashOut);
    document.getElementById('cf-net-profit').textContent = formatPHP(metrics.netProfit);
    document.getElementById('cf-interest-collected').textContent = formatPHP(metrics.collectedInterest);
    document.getElementById('cf-interest-expected').textContent = formatPHP(metrics.expectedInterest);
    document.getElementById('cf-total-expenses').textContent = formatPHP(metrics.totalExpensesAndYields);
    document.getElementById('cf-net-balance').textContent = formatPHP(metrics.netLiquidCash);

    const profitBadge = document.getElementById('cf-profit-badge');
    if (metrics.netProfit >= 0) {
        profitBadge.textContent = 'NET PROFIT';
        profitBadge.className = 'px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800';
    } else {
        profitBadge.textContent = 'NET LOSS';
        profitBadge.className = 'px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800';
    }

    const growthBadge = document.getElementById('cf-growth-badge');
    if (metrics.netLiquidCash > 0) {
        growthBadge.textContent = 'Liquid Positive';
        growthBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800';
    } else if (metrics.netLiquidCash === 0) {
        growthBadge.textContent = 'Fully Deployed (₱0)';
        growthBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-100 text-sky-800';
    } else {
        growthBadge.textContent = 'Deficit';
        growthBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800';
    }

    renderBusinessCashflowChart();
    populateRiskMemberFilter();
    renderLoanRiskPieChart();
    renderMemberRiskTable();
    renderCashflowLedgerTable();
    renderAdminTables();
    buildNotificationsFeed();
}

export function renderBusinessCashflowChart() {
    const ctx = document.getElementById('admin-cashflow-chart');
    if (!ctx) return;

    const monthlyMap = {};
    state.allCashflow.forEach(entry => {
        const d = new Date(entry.entry_date || entry.created_at);
        const key = isNaN(d.getTime()) ? 'Unknown' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (!monthlyMap[key]) monthlyMap[key] = { cashIn: 0, cashOut: 0, interest: 0 };
        const amt = Number(entry.amount) || 0;
        const intAmt = parseCashflowInterest(entry);
        if (entry.type === 'in') {
            monthlyMap[key].cashIn += amt;
            monthlyMap[key].interest += intAmt;
        } else {
            monthlyMap[key].cashOut += amt;
        }
    });

    const labels = Object.keys(monthlyMap).sort();
    const inData = labels.map(k => monthlyMap[k].cashIn);
    const outData = labels.map(k => monthlyMap[k].cashOut);
    const intData = labels.map(k => monthlyMap[k].interest);

    if (state.cashflowChartInstance) state.cashflowChartInstance.destroy();
    state.cashflowChartInstance = new window.Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels.length ? labels : ['No Data'],
            datasets: [
                { label: 'Cash In (₱)', data: inData.length ? inData : [0], backgroundColor: '#10b981', borderRadius: 6 },
                { label: 'Interest Profit Earned (₱)', data: intData.length ? intData : [0], backgroundColor: '#6366f1', borderRadius: 6 },
                { label: 'Cash Out (₱)', data: outData.length ? outData : [0], backgroundColor: '#f43f5e', borderRadius: 6 }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'top', labels: { font: { family: 'Inter', weight: 'bold', size: 11 } } }
            },
            scales: {
                y: { beginAtZero: true, ticks: { callback: v => '₱' + v.toLocaleString() } }
            }
        }
    });
}

export function computeMemberRiskStats(memberId = 'all') {
    const targetLoans = state.allLoans.filter(l => {
        const s = normStatus(l.status);
        return (s === 'active' || s === 'paid') &&
            (memberId === 'all' || String(l.user_id) === String(memberId));
    });

    let principalOut = 0;
    let principalRecovered = 0;
    let principalAtRisk = 0;
    let interestEarned = 0;

    targetLoans.forEach(l => {
        const meta = parseLoanMeta(l);
        const prin = Number(l.amount) || 0;
        const paid = Number(l.amount_paid) || 0;
        const intPaid = meta.interestEarned;
        const prinPaid = Math.min(prin, Math.max(0, paid - intPaid));
        const remPrin = normStatus(l.status) === 'paid' ? 0 : Math.max(0, prin - prinPaid);

        principalOut += prin;
        principalRecovered += prinPaid;
        principalAtRisk += remPrin;
        interestEarned += intPaid;
    });

    const recoveryPct = principalOut > 0 ? Math.round((principalRecovered / principalOut) * 100) : 0;
    return { principalOut, principalRecovered, principalAtRisk, interestEarned, recoveryPct };
}

export function populateRiskMemberFilter() {
    const select = document.getElementById('risk-member-filter');
    if (!select) return;
    const currentVal = select.value || 'all';
    const borrowerIds = [...new Set(
        state.allLoans
            .filter(l => {
                const s = normStatus(l.status);
                return s === 'active' || s === 'paid';
            })
            .map(l => l.user_id)
    )];

    select.innerHTML = `<option value="all">All Members (Overall Loan Portfolio)</option>` +
        borrowerIds.map(uid => {
            const prof = getProfileById(uid);
            return `<option value="${uid}">${escapeHTML(prof.full_name)}</option>`;
        }).join('');

    if ([...select.options].some(o => o.value === currentVal)) {
        select.value = currentVal;
    }
}

export function renderLoanRiskPieChart() {
    const select = document.getElementById('risk-member-filter');
    const selectedMember = select ? select.value : 'all';
    const stats = computeMemberRiskStats(selectedMember);

    document.getElementById('risk-principal-out').textContent = formatPHP(stats.principalOut);
    document.getElementById('risk-recovery-pct').textContent = `${stats.recoveryPct}%`;
    document.getElementById('risk-principal-recovered').textContent = formatPHP(stats.principalRecovered);
    document.getElementById('risk-principal-at-risk').textContent = formatPHP(stats.principalAtRisk);
    document.getElementById('risk-interest-earned').textContent = formatPHP(stats.interestEarned);

    const pill = document.getElementById('risk-status-pill');
    if (stats.principalOut === 0) {
        pill.textContent = 'No Active Loans';
        pill.className = 'px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-slate-100 text-slate-700 shrink-0';
    } else if (stats.principalAtRisk === 0) {
        pill.textContent = 'Principal 100% Recovered';
        pill.className = 'px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 shrink-0';
    } else if (stats.recoveryPct >= 50) {
        pill.textContent = 'Moderate Exposure';
        pill.className = 'px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 shrink-0';
    } else {
        pill.textContent = 'High Principal at Risk';
        pill.className = 'px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 shrink-0';
    }

    const ctx = document.getElementById('admin-risk-pie-chart');
    if (!ctx) return;
    if (state.riskPieChartInstance) state.riskPieChartInstance.destroy();

    const hasData = stats.principalOut > 0 || stats.interestEarned > 0;
    state.riskPieChartInstance = new window.Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: ['Principal Recovered', 'Principal at Risk', 'Interest Profit Earned'],
            datasets: [{
                data: hasData ? [stats.principalRecovered, stats.principalAtRisk, stats.interestEarned] : [1, 0, 0],
                backgroundColor: hasData ? ['#10b981', '#f43f5e', '#6366f1'] : ['#e2e8f0', '#e2e8f0', '#e2e8f0'],
                borderWidth: 2,
                borderColor: '#ffffff'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '62%',
            plugins: {
                legend: { position: 'bottom', labels: { font: { family: 'Inter', size: 11, weight: 'bold' }, boxWidth: 12 } }
            }
        }
    });
}

export function renderMemberRiskTable() {
    const tbody = document.getElementById('admin-member-risk-tbody');
    if (!tbody) return;
    const borrowerIds = [...new Set(
        state.allLoans
            .filter(l => {
                const s = normStatus(l.status);
                return s === 'active' || s === 'paid';
            })
            .map(l => l.user_id)
    )];

    if (!borrowerIds.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="py-6 text-center text-xs text-slate-400">No disbursed member loans to analyze yet.</td></tr>`;
        return;
    }

    tbody.innerHTML = borrowerIds.map(uid => {
        const prof = getProfileById(uid);
        const s = computeMemberRiskStats(uid);
        let riskBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800">At Risk</span>`;
        if (s.principalAtRisk === 0) riskBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800">Recovered</span>`;
        else if (s.recoveryPct >= 50) riskBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800">Partial</span>`;

        return `
            <tr onclick="document.getElementById('risk-member-filter').value='${uid}'; renderLoanRiskPieChart();" class="hover:bg-amber-50/60 cursor-pointer transition">
                <td class="py-2.5 px-2 font-bold text-slate-800 underline decoration-dotted">${escapeHTML(prof.full_name)}</td>
                <td class="py-2.5 px-2 text-right font-semibold text-slate-900">${formatPHP(s.principalOut)}</td>
                <td class="py-2.5 px-2">
                    <div class="flex items-center gap-2">
                        <div class="w-16 h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div class="h-full bg-emerald-500" style="width:${s.recoveryPct}%"></div>
                        </div>
                        <span class="font-bold text-emerald-700">${s.recoveryPct}%</span>
                    </div>
                </td>
                <td class="py-2.5 px-2 text-right font-extrabold text-rose-600">${formatPHP(s.principalAtRisk)}</td>
                <td class="py-2.5 px-2 text-right font-bold text-indigo-600">${formatPHP(s.interestEarned)}</td>
                <td class="py-2.5 px-2 text-right">${riskBadge}</td>
            </tr>
        `;
    }).join('');
}

export async function submitManualCashflow(event) {
    event.preventDefault();
    const type = document.getElementById('cf-entry-type').value;
    const category = document.getElementById('cf-entry-category').value.trim();
    const amount = Number(document.getElementById('cf-entry-amount').value) || 0;
    const entry_date = document.getElementById('cf-entry-date').value;
    const description = document.getElementById('cf-entry-desc').value.trim();

    if (amount <= 0) return;

    const { error } = await supabaseClient.from('business_cashflow').insert([{
        type, entry_type: type, category, amount, entry_date, description
    }]);

    if (error) {
        console.error('[admin:submitManualCashflow]', error);
        showToast(`Failed to record cashflow: ${error.message}`, 'error');
        return;
    }

    event.target.reset();
    document.getElementById('cf-entry-date').value = toISODate(new Date());
    showToast('Cashflow transaction saved!', 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export async function deleteCashflowEntry(id) {
    if (!confirm('Delete this cashflow ledger entry?')) return;
    const entry = state.allCashflow.find(c => String(c.id) === String(id));
    const targetId = entry ? entry.id : id;

    const { error } = await supabaseClient.from('business_cashflow').delete().eq('id', targetId);
    if (error) {
        console.error('[admin:deleteCashflowEntry]', error);
        showToast(`Delete failed: ${error.message}`, 'error');
        return;
    }
    showToast('Cashflow entry deleted.', 'info');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export function renderCashflowLedgerTable() {
    const tbody = document.getElementById('admin-cashflow-tbody');
    if (!tbody) return;

    if (!state.allCashflow.length) {
        tbody.innerHTML = `<tr><td colspan="8" class="py-6 text-center text-xs text-slate-400">No cashflow entries recorded yet.</td></tr>`;
        return;
    }

    let running = 0;
    const rowsWithBalance = state.allCashflow.map(entry => {
        const amt = Number(entry.amount) || 0;
        const intAmt = parseCashflowInterest(entry);
        if (entry.type === 'in') running += amt;
        else running -= amt;
        return { ...entry, amt, intAmt, running };
    }).reverse();

    tbody.innerHTML = rowsWithBalance.map(r => `
        <tr class="hover:bg-slate-50">
            <td class="py-3 px-3 text-xs text-slate-500 whitespace-nowrap">${formatDate(r.entry_date || r.created_at)}</td>
            <td class="py-3 px-3 font-bold text-slate-800 text-xs">${escapeHTML(r.category)}</td>
            <td class="py-3 px-3 text-xs text-slate-600">${escapeHTML(getCleanCashflowDesc(r) || '—')}</td>
            <td class="py-3 px-3 text-right font-bold text-emerald-700">${r.type === 'in' ? formatPHP(r.amt) : '—'}</td>
            <td class="py-3 px-3 text-right font-bold text-indigo-600">${r.intAmt > 0 ? formatPHP(r.intAmt) : '—'}</td>
            <td class="py-3 px-3 text-right font-bold text-rose-600">${r.type === 'out' ? formatPHP(r.amt) : '—'}</td>
            <td class="py-3 px-3 text-right font-extrabold text-slate-900">${formatPHP(r.running)}</td>
            <td class="py-3 px-3 text-right">
                <button onclick="deleteCashflowEntry('${r.id}')" class="text-slate-400 hover:text-rose-600 transition" title="Delete Entry">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </td>
        </tr>
    `).join('');
}

export function renderAdminTables() {
    // 1. Members Directory
    const search = (document.getElementById('admin-member-search')?.value || '').trim().toLowerCase();
    const filteredMembers = state.allProfiles.filter(p =>
        !search ||
        (p.full_name || '').toLowerCase().includes(search) ||
        (p.email || '').toLowerCase().includes(search)
    );

    document.getElementById('admin-members-tbody').innerHTML = filteredMembers.length ? filteredMembers.map(m => {
        const memberLoans = getLoansForMember(m);
        const activeBal = memberLoans
            .filter(l => normStatus(l.status) === 'active')
            .reduce((s, l) => s + (Number(l.remaining_balance) || 0), 0);
        const invCap = state.allInvestments
            .filter(i => String(i.user_id) === String(m.id) && normStatus(i.status) === 'active')
            .reduce((s, i) => s + (Number(i.amount) || 0), 0) || (Number(m.invested_capital) || 0);
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2">
                    <div class="font-bold text-slate-900">${escapeHTML(m.full_name || 'Unnamed Member')}</div>
                    <div class="text-[11px] text-slate-400">${escapeHTML(m.email || '')} • <span class="uppercase font-bold text-emerald-700">${escapeHTML(m.role || 'user')}</span></div>
                </td>
                <td class="py-3 px-2 font-extrabold text-slate-700">${m.credit_score || 650}</td>
                <td class="py-3 px-2 text-right font-semibold text-slate-800">${formatPHP(m.max_loan_limit)}</td>
                <td class="py-3 px-2 text-right font-bold text-rose-600">${formatPHP(activeBal)}</td>
                <td class="py-3 px-2 text-right font-bold text-sky-700">${formatPHP(m.savings_balance)}</td>
                <td class="py-3 px-2 text-right font-bold text-indigo-700">${formatPHP(invCap)}</td>
                <td class="py-3 px-2 text-right whitespace-nowrap space-x-1">
                    <button onclick="openMemberSOAModal('${m.id}')" class="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-bold" title="Statement of Account">
                        <i class="fa-solid fa-print"></i> SOA
                    </button>
                    <button onclick="openEditMemberModal('${m.id}')" class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold" title="Edit Member">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="7" class="py-6 text-center text-xs text-slate-400">No members matched your search.</td></tr>`;

    // 2. Loans Table
    const loanFilter = document.getElementById('admin-loan-filter')?.value || 'all';
    const filteredLoans = state.allLoans.filter(l => loanFilter === 'all' || normStatus(l.status) === loanFilter);

    document.getElementById('admin-loans-tbody').innerHTML = filteredLoans.length ? filteredLoans.map(l => {
        const prof = getProfileById(l.user_id);
        const meta = parseLoanMeta(l);
        const borrowerDisplay = meta.applicantName || prof.full_name;
        const s = normStatus(l.status);
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2">
                    <div class="font-bold text-slate-900">${escapeHTML(borrowerDisplay)}</div>
                    <div class="text-[11px] text-slate-500 capitalize">${meta.loanType} • Applied: ${formatDate(meta.appliedDate || l.created_at)} • ${escapeHTML(meta.cleanPurpose || '—')}</div>
                </td>
                <td class="py-3 px-2 font-extrabold text-slate-900">${formatPHP(l.amount)}</td>
                <td class="py-3 px-2 text-xs">
                    <div class="font-bold text-emerald-700">Paid: ${formatPHP(l.amount_paid)}</div>
                    <div class="text-indigo-600">Int: ${formatPHP(meta.interestEarned)}</div>
                </td>
                <td class="py-3 px-2 font-extrabold text-rose-600">${formatPHP(l.remaining_balance)}</td>
                <td class="py-3 px-2 text-xs text-slate-600">${l.due_date ? formatDate(l.due_date) : 'Pending Release'}</td>
                <td class="py-3 px-2">${getStatusBadge(s)}</td>
                <td class="py-3 px-2 text-right whitespace-nowrap space-x-1">
                    <button onclick="openViewLoanDetailsModal('${l.id}')" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold" title="View Details">
                        <i class="fa-solid fa-eye"></i>
                    </button>
                    ${s === 'pending' ? `
                        <button onclick="approveAndReleaseLoan('${l.id}')" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Approve</button>
                        <button onclick="rejectLoan('${l.id}')" class="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold">Reject</button>
                    ` : ''}
                    ${s === 'active' ? `
                        <button onclick="openPaymentModal('${l.id}')" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Post Payment</button>
                    ` : ''}
                    <button onclick="openEditLoanModal('${l.id}')" class="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-bold" title="Edit Loan">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="7" class="py-6 text-center text-xs text-slate-400">No loan records found.</td></tr>`;

    // 3. Savings Deposits
    document.getElementById('admin-savings-deposits-tbody').innerHTML = state.allSavingsDeposits.length ? state.allSavingsDeposits.map(d => {
        const prof = getProfileById(d.user_id);
        const s = normStatus(d.status);
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2 text-xs text-slate-500">${formatDate(d.created_at)}</td>
                <td class="py-3 px-2 font-bold text-slate-900">${escapeHTML(prof.full_name)}</td>
                <td class="py-3 px-2 text-xs text-slate-600">${escapeHTML(d.payment_method || 'Cash')} • ${escapeHTML(d.reference_no || '—')}</td>
                <td class="py-3 px-2 text-right font-extrabold text-sky-700">${formatPHP(d.amount)}</td>
                <td class="py-3 px-2">${getStatusBadge(s)}</td>
                <td class="py-3 px-2 text-right whitespace-nowrap space-x-1">
                    ${s === 'pending' ? `
                        <button onclick="approveSavingsDeposit('${d.id}')" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Approve</button>
                        <button onclick="rejectSavingsDeposit('${d.id}')" class="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold">Reject</button>
                    ` : '<span class="text-xs text-slate-400">Processed</span>'}
                </td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="6" class="py-6 text-center text-xs text-slate-400">No savings deposit requests.</td></tr>`;

    // 4. Savings Withdrawals (with Ref# & View QR)
    document.getElementById('admin-savings-withdrawals-tbody').innerHTML = state.allSavingsWithdrawals.length ? state.allSavingsWithdrawals.map(w => {
        const prof = getProfileById(w.user_id);
        const s = normStatus(w.status);
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2">
                    <div class="text-xs text-slate-500">${formatDate(w.created_at)}</div>
                    ${w.reference_no ? `<div class="text-[11px] font-mono font-bold text-slate-700">${escapeHTML(w.reference_no)}</div>` : ''}
                </td>
                <td class="py-3 px-2 font-bold text-slate-900">${escapeHTML(prof.full_name)}</td>
                <td class="py-3 px-2 text-xs text-slate-600">
                    <div>${escapeHTML(w.payout_method)} • ${escapeHTML(w.account_details || '—')}</div>
                    ${w.qr_code_url ? `<button type="button" onclick="openQRViewerModal('${w.id}')" class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-bold border border-sky-200 transition"><i class="fa-solid fa-qrcode"></i> View QR</button>` : ''}
                </td>
                <td class="py-3 px-2 text-right font-extrabold text-amber-700">${formatPHP(w.amount)}</td>
                <td class="py-3 px-2">${getStatusBadge(s)}</td>
                <td class="py-3 px-2 text-right whitespace-nowrap space-x-1">
                    ${s === 'pending' ? `
                        <button onclick="approveSavingsWithdrawal('${w.id}')" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Release Payout</button>
                        <button onclick="rejectSavingsWithdrawal('${w.id}')" class="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold">Reject</button>
                    ` : '<span class="text-xs text-slate-400">Processed</span>'}
                </td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="6" class="py-6 text-center text-xs text-slate-400">No savings withdrawal requests.</td></tr>`;

    // 5. Investments
    document.getElementById('admin-investments-tbody').innerHTML = state.allInvestments.length ? state.allInvestments.map(inv => {
        const prof = getProfileById(inv.user_id);
        const effDate = inv.approved_at || inv.created_at;
        const s = normStatus(inv.status);
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2 font-bold text-slate-900">${escapeHTML(prof.full_name)}</td>
                <td class="py-3 px-2 text-xs text-slate-600">${escapeHTML(inv.reference_no || '—')} (${formatDate(effDate)})</td>
                <td class="py-3 px-2 text-right font-extrabold text-slate-900">${formatPHP(inv.amount)}</td>
                <td class="py-3 px-2 text-right font-bold text-emerald-600">${formatPHP((Number(inv.amount) || 0) * 0.01)}/mo</td>
                <td class="py-3 px-2 text-xs text-amber-700 font-semibold">${formatDate(addMonths(effDate, 12))}</td>
                <td class="py-3 px-2">${getStatusBadge(s)}</td>
                <td class="py-3 px-2 text-right whitespace-nowrap space-x-1">
                    ${s === 'pending' ? `
                        <button onclick="approveInvestment('${inv.id}')" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Approve</button>
                        <button onclick="rejectInvestment('${inv.id}')" class="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold">Reject</button>
                    ` : ''}
                    <button onclick="openEditInvestmentModal('${inv.id}')" class="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold" title="Edit Investment Amount">
                        <i class="fa-solid fa-pen"></i> Edit
                    </button>
                </td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="7" class="py-6 text-center text-xs text-slate-400">No investment deposits yet.</td></tr>`;

    // 6. Member Submitted Loan Payments
    const payReqTbody = document.getElementById('admin-loan-payments-tbody');
    if (payReqTbody) {
        const payments = state.allLoanPayments || [];
        payReqTbody.innerHTML = payments.length ? payments.map(p => {
            const prof = getProfileById(p.user_id);
            const s = normStatus(p.status);
            return `
                <tr class="hover:bg-slate-50">
                    <td class="py-3 px-2">
                        <div class="text-xs text-slate-500">${formatDate(p.created_at)}</div>
                        <div class="text-[11px] font-mono font-bold text-slate-700">${escapeHTML(p.reference_no || '—')}</div>
                    </td>
                    <td class="py-3 px-2 font-bold text-slate-900">${escapeHTML(prof.full_name)}</td>
                    <td class="py-3 px-2 text-xs text-slate-600">
                        <div class="font-semibold text-slate-800">${escapeHTML(p.payment_method || 'Cash')} • ${escapeHTML(p.payment_kind || 'installment')}</div>
                        ${p.notes ? `<div class="text-[11px] text-slate-400">${escapeHTML(p.notes)}</div>` : ''}
                    </td>
                    <td class="py-3 px-2 text-right font-extrabold text-emerald-700">${formatPHP(p.amount)}</td>
                    <td class="py-3 px-2">${getStatusBadge(s)}</td>
                    <td class="py-3 px-2 text-right whitespace-nowrap space-x-1">
                        ${s === 'pending' ? `
                            <button onclick="approveLoanPayment('${p.id}')" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Approve & Post</button>
                            <button onclick="rejectLoanPayment('${p.id}')" class="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold">Reject</button>
                        ` : '<span class="text-xs text-slate-400">Processed</span>'}
                    </td>
                </tr>
            `;
        }).join('') : `<tr><td colspan="6" class="py-6 text-center text-xs text-slate-400">No member loan payment submissions yet.</td></tr>`;
    }
}

export async function runMonthlyYieldCheck() {
    await processAllInvestorAutoYields(true, renderAdminDashboard);
}

export async function approveAndReleaseLoan(loanId) {
    const loan = state.allLoans.find(l => String(l.id) === String(loanId));
    if (!loan) {
        showToast('Loan record not found. Please refresh.', 'error');
        return;
    }
    const meta = parseLoanMeta(loan);
    const prof = getProfileById(loan.user_id);
    const todayStr = toISODate(new Date());
    const baseDate = meta.appliedDate || todayStr;

    let nextDue = addMonths(baseDate, 1);
    if (meta.loanType === 'amortized') {
        if (meta.frequency === 'daily') nextDue = addDays(baseDate, 1);
        else if (meta.frequency === 'weekly') nextDue = addDays(baseDate, 7);
        else if (meta.frequency === 'bi-weekly') nextDue = addDays(baseDate, 14);
    }

    const { error } = await supabaseClient.from('loans')
        .update({ status: 'active', due_date: nextDue })
        .eq('id', loan.id);
    if (error) {
        console.error('[admin:approveAndReleaseLoan]', error);
        showToast(`Approval error: ${error.message}`, 'error');
        return;
    }

    const { error: cfErr } = await supabaseClient.from('business_cashflow').insert([{
        type: 'out',
        entry_type: 'out',
        category: 'Loan Disbursement',
        amount: Number(loan.amount) || 0,
        description: `[Loan #${String(loan.id).slice(0, 8)}] Principal released to ${meta.applicantName || prof.full_name}`,
        entry_date: baseDate
    }]);

    if (cfErr) {
        console.error('[admin:approveAndReleaseLoan:cashflow]', cfErr);
        showToast(`Loan approved, but cashflow log failed: ${cfErr.message}`, 'warning');
    } else {
        showToast('Loan approved, due date scheduled, and deducted from Cash on Hand!', 'success');
    }

    await fetchAllPortalData();
    renderAdminDashboard();
}

export async function rejectLoan(loanId) {
    const loan = state.allLoans.find(l => String(l.id) === String(loanId));
    if (!loan) return;
    if (!confirm('Reject this loan application?')) return;

    const { error } = await supabaseClient.from('loans').update({ status: 'rejected' }).eq('id', loan.id);
    if (error) {
        console.error('[admin:rejectLoan]', error);
        showToast(`Reject failed: ${error.message}`, 'error');
        return;
    }

    showToast('Loan application rejected.', 'info');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export function openPaymentModal(loanId) {
    const loan = state.allLoans.find(l => String(l.id) === String(loanId));
    if (!loan) return;
    const prof = getProfileById(loan.user_id);
    const meta = parseLoanMeta(loan);

    document.getElementById('pm-loan-id').value = loan.id;
    document.getElementById('pm-borrower-name').textContent = meta.applicantName || prof.full_name;
    document.getElementById('pm-loan-type').textContent = meta.loanType === 'balloon' ? 'Balloon (7%/mo)' : `Amortized (${loan.term_months} mo)`;
    document.getElementById('pm-remaining-bal').textContent = formatPHP(loan.remaining_balance);
    document.getElementById('pm-date').value = toISODate(new Date());

    document.getElementById('pm-payment-kind').value = meta.loanType === 'balloon' ? 'balloon_interest' : 'installment';
    updatePaymentKindDefaults();
    openModal('payment-modal');
}

export function updatePaymentKindDefaults() {
    const loanId = document.getElementById('pm-loan-id').value;
    const loan = state.allLoans.find(l => String(l.id) === String(loanId));
    if (!loan) return;

    const kind = document.getElementById('pm-payment-kind').value;
    const prin = Number(loan.amount) || 0;
    const rem = Number(loan.remaining_balance) || 0;

    if (kind === 'balloon_interest') {
        const intDue = prin * 0.07;
        document.getElementById('pm-amount').value = intDue.toFixed(2);
        document.getElementById('pm-interest-portion').value = intDue.toFixed(2);
    } else if (kind === 'full_settlement') {
        const intDue = parseLoanMeta(loan).loanType === 'balloon' ? prin * 0.07 : 0;
        document.getElementById('pm-amount').value = (rem + intDue).toFixed(2);
        document.getElementById('pm-interest-portion').value = intDue.toFixed(2);
    } else {
        const months = Number(loan.term_months) || 1;
        const estInst = rem / months;
        const estInt = prin * 0.05;
        document.getElementById('pm-amount').value = estInst.toFixed(2);
        document.getElementById('pm-interest-portion').value = Math.min(estInst, estInt).toFixed(2);
    }
}

export async function submitLoanPayment(event) {
    event.preventDefault();
    const loanId = document.getElementById('pm-loan-id').value;
    const loan = state.allLoans.find(l => String(l.id) === String(loanId));
    if (!loan) return;

    const kind = document.getElementById('pm-payment-kind').value;
    const totalReceived = Number(document.getElementById('pm-amount').value) || 0;
    const interestPortion = Number(document.getElementById('pm-interest-portion').value) || 0;
    const payDate = document.getElementById('pm-date').value;
    const meta = parseLoanMeta(loan);
    const prof = getProfileById(loan.user_id);

    const principalReduction = Math.max(0, totalReceived - interestPortion);
    const newPaid = (Number(loan.amount_paid) || 0) + totalReceived;
    let newRemaining = Math.max(0, (Number(loan.remaining_balance) || 0) - (kind === 'balloon_interest' ? 0 : principalReduction));
    if (kind === 'full_settlement') newRemaining = 0;

    const newStatus = newRemaining <= 0.01 ? 'paid' : 'active';
    let nextDue = loan.due_date || payDate;
    if (newStatus === 'active') {
        if (meta.loanType === 'balloon' || meta.frequency === 'monthly') nextDue = addMonths(nextDue, 1);
        else if (meta.frequency === 'daily') nextDue = addDays(nextDue, 1);
        else if (meta.frequency === 'weekly') nextDue = addDays(nextDue, 7);
        else if (meta.frequency === 'bi-weekly') nextDue = addDays(nextDue, 14);
    }

    meta.interestEarned = (meta.interestEarned || 0) + interestPortion;
    const updatedPurpose = buildLoanPurposeWithMeta(meta.cleanPurpose, meta);

    const { error } = await supabaseClient.from('loans').update({
        amount_paid: newPaid,
        remaining_balance: newRemaining,
        status: newStatus,
        due_date: nextDue,
        purpose: updatedPurpose
    }).eq('id', loan.id);

    if (error) {
        console.error('[admin:submitLoanPayment]', error);
        showToast(`Payment error: ${error.message}`, 'error');
        return;
    }

    await supabaseClient.from('business_cashflow').insert([{
        type: 'in',
        entry_type: 'in',
        category: kind === 'balloon_interest' ? 'Loan Interest Collection' : 'Loan Repayment',
        amount: totalReceived,
        description: `Payment from ${meta.applicantName || prof.full_name} [Interest: ${interestPortion.toFixed(2)}]`,
        entry_date: payDate
    }]);

    await supabaseClient.from('profiles')
        .update({ credit_score: Math.min(850, (Number(prof.credit_score) || 650) + 5) })
        .eq('id', prof.id);

    closeModal('payment-modal');
    showToast(`Payment of ${formatPHP(totalReceived)} posted!`, 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export async function approveLoanPayment(paymentId) {
    const pay = (state.allLoanPayments || []).find(p => String(p.id) === String(paymentId));
    if (!pay) {
        showToast('Loan payment submission not found.', 'error');
        return;
    }
    if (normStatus(pay.status) !== 'pending') {
        showToast('This payment has already been processed.', 'info');
        return;
    }

    const loan = state.allLoans.find(l => String(l.id) === String(pay.loan_id));
    if (!loan) {
        showToast('Linked loan record not found.', 'error');
        return;
    }

    const kind = pay.payment_kind || 'installment';
    const totalReceived = Number(pay.amount) || 0;
    const interestPortion = Number(pay.interest_portion) || 0;
    const payDate = toISODate(new Date());
    const meta = parseLoanMeta(loan);
    const prof = getProfileById(loan.user_id);

    const principalReduction = Math.max(0, totalReceived - interestPortion);
    const newPaid = (Number(loan.amount_paid) || 0) + totalReceived;
    let newRemaining = Math.max(0, (Number(loan.remaining_balance) || 0) - (kind === 'balloon_interest' ? 0 : principalReduction));
    if (kind === 'full_settlement') newRemaining = 0;

    const newStatus = newRemaining <= 0.01 ? 'paid' : 'active';
    let nextDue = loan.due_date || payDate;
    if (newStatus === 'active') {
        if (meta.loanType === 'balloon' || meta.frequency === 'monthly') nextDue = addMonths(nextDue, 1);
        else if (meta.frequency === 'daily') nextDue = addDays(nextDue, 1);
        else if (meta.frequency === 'weekly') nextDue = addDays(nextDue, 7);
        else if (meta.frequency === 'bi-weekly') nextDue = addDays(nextDue, 14);
    }

    meta.interestEarned = (meta.interestEarned || 0) + interestPortion;
    const updatedPurpose = buildLoanPurposeWithMeta(meta.cleanPurpose, meta);

    const { error: payErr } = await supabaseClient
        .from('loan_payments')
        .update({ status: 'approved' })
        .eq('id', pay.id);

    if (payErr) {
        console.error('[admin:approveLoanPayment:status]', payErr);
        showToast(`Failed to approve payment: ${payErr.message}`, 'error');
        return;
    }

    const { error: loanErr } = await supabaseClient.from('loans').update({
        amount_paid: newPaid,
        remaining_balance: newRemaining,
        status: newStatus,
        due_date: nextDue,
        purpose: updatedPurpose
    }).eq('id', loan.id);

    if (loanErr) {
        console.error('[admin:approveLoanPayment:loan]', loanErr);
        showToast(`Payment marked approved, but loan update failed: ${loanErr.message}`, 'warning');
        return;
    }

    await supabaseClient.from('business_cashflow').insert([{
        type: 'in',
        entry_type: 'in',
        category: kind === 'balloon_interest' ? 'Loan Interest Collection' : 'Loan Repayment',
        amount: totalReceived,
        description: `${pay.reference_no || ''} Payment from ${meta.applicantName || prof.full_name} (${pay.payment_method || 'Cash'}) [Interest: ${interestPortion.toFixed(2)}]`.trim(),
        entry_date: payDate
    }]);

    await supabaseClient.from('profiles')
        .update({ credit_score: Math.min(850, (Number(prof.credit_score) || 650) + 5) })
        .eq('id', prof.id);

    showToast(`Loan payment (${pay.reference_no || formatPHP(totalReceived)}) approved and posted!`, 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export async function rejectLoanPayment(paymentId) {
    const pay = (state.allLoanPayments || []).find(p => String(p.id) === String(paymentId));
    if (!pay) return;
    if (!confirm('Reject this member loan payment submission?')) return;

    const { error } = await supabaseClient
        .from('loan_payments')
        .update({ status: 'rejected' })
        .eq('id', pay.id);

    if (error) {
        console.error('[admin:rejectLoanPayment]', error);
        showToast(`Reject failed: ${error.message}`, 'error');
        return;
    }

    showToast('Loan payment submission rejected.', 'info');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export function openEditLoanModal(loanId) {
    const loan = state.allLoans.find(l => String(l.id) === String(loanId));
    if (!loan) return;
    const meta = parseLoanMeta(loan);
    document.getElementById('el-id').value = loan.id;
    document.getElementById('el-amount').value = Number(loan.amount) || 0;
    document.getElementById('el-paid').value = Number(loan.amount_paid) || 0;
    document.getElementById('el-remaining').value = Number(loan.remaining_balance) || 0;
    document.getElementById('el-interest-earned').value = meta.interestEarned || 0;
    const elApplied = document.getElementById('el-applied-date');
    if (elApplied) {
        elApplied.value = meta.appliedDate || (loan.created_at ? toISODate(new Date(loan.created_at)) : '');
    }
    document.getElementById('el-due-date').value = loan.due_date || '';
    document.getElementById('el-status').value = normStatus(loan.status);
    openModal('edit-loan-modal');
}

export async function saveLoanEdits(event) {
    event.preventDefault();
    const id = document.getElementById('el-id').value;
    const loan = state.allLoans.find(l => String(l.id) === String(id));
    if (!loan) return;

    const meta = parseLoanMeta(loan);
    meta.interestEarned = Number(document.getElementById('el-interest-earned').value) || 0;
    const appliedDate = document.getElementById('el-applied-date')?.value || '';
    if (appliedDate) {
        meta.appliedDate = appliedDate;
    }

    const loanUpdates = {
        amount: Number(document.getElementById('el-amount').value) || 0,
        amount_paid: Number(document.getElementById('el-paid').value) || 0,
        remaining_balance: Number(document.getElementById('el-remaining').value) || 0,
        due_date: document.getElementById('el-due-date').value || null,
        status: document.getElementById('el-status').value,
        purpose: buildLoanPurposeWithMeta(meta.cleanPurpose, meta)
    };
    if (appliedDate) {
        loanUpdates.created_at = new Date(`${appliedDate}T12:00:00`).toISOString();
    }

    const { error } = await supabaseClient.from('loans').update(loanUpdates).eq('id', loan.id);

    if (error) {
        console.error('[admin:saveLoanEdits]', error);
        showToast(`Update failed: ${error.message}`, 'error');
        return;
    }

    closeModal('edit-loan-modal');
    showToast('Loan record updated.', 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export async function approveSavingsDeposit(depId) {
    const dep = state.allSavingsDeposits.find(d => String(d.id) === String(depId));
    if (!dep) {
        showToast('Savings deposit record not found. Please refresh.', 'error');
        return;
    }
    const prof = getProfileById(dep.user_id);

    const { error: depErr } = await supabaseClient
        .from('savings_deposits')
        .update({ status: 'approved' })
        .eq('id', dep.id);
    if (depErr) {
        console.error('[admin:approveSavingsDeposit]', depErr);
        showToast(`Approval failed: ${depErr.message}`, 'error');
        return;
    }

    const { error: profErr } = await supabaseClient.from('profiles')
        .update({ savings_balance: (Number(prof.savings_balance) || 0) + (Number(dep.amount) || 0) })
        .eq('id', dep.user_id);
    if (profErr) {
        console.error('[admin:approveSavingsDeposit:profile]', profErr);
        showToast(`Deposit approved, but savings balance update failed: ${profErr.message}`, 'warning');
    }

    await supabaseClient.from('business_cashflow').insert([{
        type: 'in',
        entry_type: 'in',
        category: 'Member Savings Deposit',
        amount: Number(dep.amount) || 0,
        description: `Savings deposit by ${prof.full_name} (${dep.payment_method || 'Cash'})`,
        entry_date: toISODate(new Date())
    }]);

    showToast('Savings deposit approved and credited!', 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export async function rejectSavingsDeposit(depId) {
    const dep = state.allSavingsDeposits.find(d => String(d.id) === String(depId));
    if (!dep) return;

    const { error } = await supabaseClient
        .from('savings_deposits')
        .update({ status: 'rejected' })
        .eq('id', dep.id);
    if (error) {
        console.error('[admin:rejectSavingsDeposit]', error);
        showToast(`Reject failed: ${error.message}`, 'error');
        return;
    }

    showToast('Savings deposit rejected.', 'info');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export async function approveSavingsWithdrawal(witId) {
    const wit = state.allSavingsWithdrawals.find(w => String(w.id) === String(witId));
    if (!wit) {
        showToast('Withdrawal record not found. Please refresh.', 'error');
        return;
    }
    const prof = getProfileById(wit.user_id);
    const newSav = Math.max(0, (Number(prof.savings_balance) || 0) - (Number(wit.amount) || 0));

    const { error: witErr } = await supabaseClient
        .from('savings_withdrawals')
        .update({ status: 'approved' })
        .eq('id', wit.id);
    if (witErr) {
        console.error('[admin:approveSavingsWithdrawal]', witErr);
        showToast(`Withdrawal approval failed: ${witErr.message}`, 'error');
        return;
    }

    const { error: profErr } = await supabaseClient
        .from('profiles')
        .update({ savings_balance: newSav })
        .eq('id', wit.user_id);
    if (profErr) {
        console.error('[admin:approveSavingsWithdrawal:profile]', profErr);
        showToast(`Withdrawal approved, but savings balance update failed: ${profErr.message}`, 'warning');
    }

    await supabaseClient.from('business_cashflow').insert([{
        type: 'out',
        entry_type: 'out',
        category: 'Savings Withdrawal Payout',
        amount: Number(wit.amount) || 0,
        description: `Withdrawal released to ${prof.full_name} (${wit.payout_method})`,
        entry_date: toISODate(new Date())
    }]);

    showToast('Savings withdrawal approved and released!', 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export async function rejectSavingsWithdrawal(witId) {
    const wit = state.allSavingsWithdrawals.find(w => String(w.id) === String(witId));
    if (!wit) return;

    const { error } = await supabaseClient
        .from('savings_withdrawals')
        .update({ status: 'rejected' })
        .eq('id', wit.id);
    if (error) {
        console.error('[admin:rejectSavingsWithdrawal]', error);
        showToast(`Reject failed: ${error.message}`, 'error');
        return;
    }

    showToast('Withdrawal request rejected.', 'info');
    await fetchAllPortalData();
    renderAdminDashboard();
}

async function syncInvestorProfileCapital(userId) {
    const { data: rows, error } = await supabaseClient
        .from('investments')
        .select('amount, status')
        .eq('user_id', userId);

    if (error) {
        console.error('[admin:syncInvestorProfileCapital:fetch]', error);
        return;
    }

    const totalActive = (rows || [])
        .filter(r => normStatus(r.status) === 'active')
        .reduce((s, r) => s + (Number(r.amount) || 0), 0);

    const { error: upErr } = await supabaseClient
        .from('profiles')
        .update({ invested_capital: totalActive })
        .eq('id', userId);

    if (upErr) {
        console.error('[admin:syncInvestorProfileCapital:update]', upErr);
        showToast(`Warning: Profile capital sync failed (${upErr.message})`, 'warning');
    }
}

export async function approveInvestment(invId) {
    const inv = state.allInvestments.find(i => String(i.id) === String(invId));
    if (!inv) {
        showToast('Investment record not found. Please refresh.', 'error');
        return;
    }
    const prof = getProfileById(inv.user_id);
    const nowISO = new Date().toISOString();

    const { error: invErr } = await supabaseClient
        .from('investments')
        .update({ status: 'active', approved_at: nowISO, months_credited: 0 })
        .eq('id', inv.id);

    if (invErr) {
        console.error('[admin:approveInvestment]', invErr);
        showToast(`Approval failed: ${invErr.message}`, 'error');
        return;
    }

    await syncInvestorProfileCapital(inv.user_id);

    const { error: cfErr } = await supabaseClient.from('business_cashflow').insert([{
        type: 'in',
        entry_type: 'in',
        category: 'Investor Capital Inflow',
        amount: Number(inv.amount) || 0,
        description: `[Inv #${inv.id}] 1-Year Locked Investment from ${prof.full_name}`,
        entry_date: toISODate(new Date())
    }]);

    if (cfErr) {
        console.error('[admin:approveInvestment:cashflow]', cfErr);
        showToast(`Approved, but cashflow entry failed: ${cfErr.message}`, 'warning');
    } else {
        showToast('Investor capital approved (1-year lock started)!', 'success');
    }

    await fetchAllPortalData();
    renderAdminDashboard();
}

export async function rejectInvestment(invId) {
    const inv = state.allInvestments.find(i => String(i.id) === String(invId));
    if (!inv) return;

    const { error } = await supabaseClient
        .from('investments')
        .update({ status: 'rejected' })
        .eq('id', inv.id);

    if (error) {
        console.error('[admin:rejectInvestment]', error);
        showToast(`Reject failed: ${error.message}`, 'error');
        return;
    }

    await syncInvestorProfileCapital(inv.user_id);
    showToast('Investment request rejected.', 'info');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export function openEditInvestmentModal(invId) {
    const inv = state.allInvestments.find(i => String(i.id) === String(invId));
    if (!inv) return;
    const prof = getProfileById(inv.user_id);

    document.getElementById('ei-id').value = inv.id;
    document.getElementById('ei-investor-name').textContent = prof.full_name;
    document.getElementById('ei-amount').value = Number(inv.amount) || 0;
    document.getElementById('ei-ref').value = inv.reference_no || '';
    document.getElementById('ei-approved-at').value = inv.approved_at
        ? toISODate(new Date(inv.approved_at))
        : toISODate(new Date(inv.created_at || Date.now()));
    document.getElementById('ei-status').value = normStatus(inv.status);
    openModal('edit-investment-modal');
}

export async function saveInvestmentEdits(event) {
    event.preventDefault();
    const id = document.getElementById('ei-id').value;
    const inv = state.allInvestments.find(i => String(i.id) === String(id));
    if (!inv) return;

    const prof = getProfileById(inv.user_id);
    const oldAmount = Number(inv.amount) || 0;
    const oldStatus = normStatus(inv.status);

    const newAmount = Number(document.getElementById('ei-amount').value) || 0;
    const newRef = document.getElementById('ei-ref').value.trim();
    const dateVal = document.getElementById('ei-approved-at').value;
    const newStatus = normStatus(document.getElementById('ei-status').value);

    const payload = {
        amount: newAmount,
        reference_no: newRef,
        status: newStatus,
        approved_at: newStatus === 'active'
            ? (dateVal ? new Date(dateVal).toISOString() : (inv.approved_at || new Date().toISOString()))
            : inv.approved_at
    };

    const { error } = await supabaseClient.from('investments').update(payload).eq('id', inv.id);
    if (error) {
        console.error('[admin:saveInvestmentEdits]', error);
        showToast(`Failed to update investment: ${error.message}`, 'error');
        return;
    }

    await syncInvestorProfileCapital(inv.user_id);

    if (oldStatus !== 'active' && newStatus === 'active') {
        await supabaseClient.from('business_cashflow').insert([{
            type: 'in',
            entry_type: 'in',
            category: 'Investor Capital Inflow',
            amount: newAmount,
            description: `[Inv #${inv.id}] 1-Year Locked Investment from ${prof.full_name}`,
            entry_date: dateVal || toISODate(new Date())
        }]);
    } else if (oldStatus === 'active' && newStatus === 'active' && Math.abs(newAmount - oldAmount) > 0.01) {
        const diff = newAmount - oldAmount;
        await supabaseClient.from('business_cashflow').insert([{
            type: diff > 0 ? 'in' : 'out',
            entry_type: diff > 0 ? 'in' : 'out',
            category: 'Investor Capital Adjustment',
            amount: Math.abs(diff),
            description: `[Inv #${inv.id}] Amount edited for ${prof.full_name} (${formatPHP(oldAmount)} → ${formatPHP(newAmount)})`,
            entry_date: toISODate(new Date())
        }]);
    }

    closeModal('edit-investment-modal');
    showToast('Investment record updated!', 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export function openCreateMemberModal() {
    openModal('create-member-modal');
}

export async function handleCreateMember(event) {
    event.preventDefault();
    const fullName = document.getElementById('cm-name').value.trim();
    const email = document.getElementById('cm-email').value.trim();
    const password = document.getElementById('cm-password').value;
    const role = document.getElementById('cm-role').value;
    const limit = Number(document.getElementById('cm-limit').value) || 10000;
    const btn = document.getElementById('cm-submit-btn');

    btn.disabled = true;
    btn.textContent = 'Creating...';

    try {
        const tempClient = createIsolatedClient();
        const { data, error } = await tempClient.auth.signUp({
            email,
            password,
            options: { data: { full_name: fullName } }
        });

        if (error) throw error;
        if (!data.user) throw new Error('User account was not returned.');

        const newProfile = {
            id: data.user.id,
            email,
            full_name: fullName,
            role,
            credit_score: role === 'investor' ? 750 : 650,
            max_loan_limit: limit,
            savings_balance: 0,
            invested_capital: 0
        };

        await supabaseClient.from('profiles').upsert([newProfile]);

        const matchingOrphanLoans = state.allLoans.filter(l => {
            const meta = parseLoanMeta(l);
            return String(l.user_id) !== String(data.user.id) &&
                meta.applicantName &&
                meta.applicantName.trim().toLowerCase() === fullName.toLowerCase();
        });
        for (const orphanLoan of matchingOrphanLoans) {
            await supabaseClient.from('loans').update({ user_id: data.user.id }).eq('id', orphanLoan.id);
        }

        closeModal('create-member-modal');
        event.target.reset();
        showToast(`Member account created for ${fullName}!`, 'success');
        await fetchAllPortalData();
        renderAdminDashboard();
    } catch (err) {
        console.error('[admin:handleCreateMember]', err);
        showToast(err.message || 'Error creating member account.', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Create Account';
    }
}

export function openEditMemberModal(userId) {
    const prof = getProfileById(userId);
    const activeInvSum = state.allInvestments
        .filter(i => String(i.user_id) === String(prof.id) && normStatus(i.status) === 'active')
        .reduce((s, i) => s + (Number(i.amount) || 0), 0);

    document.getElementById('em-id').value = prof.id;
    document.getElementById('em-name').value = prof.full_name || '';
    document.getElementById('em-role').value = prof.role || 'user';
    document.getElementById('em-score').value = prof.credit_score || 650;
    document.getElementById('em-limit').value = Number(prof.max_loan_limit) || 0;
    document.getElementById('em-savings').value = Number(prof.savings_balance) || 0;
    document.getElementById('em-capital').value = activeInvSum || Number(prof.invested_capital) || 0;
    openModal('edit-member-modal');
}

export async function saveMemberEdits(event) {
    event.preventDefault();
    const id = document.getElementById('em-id').value;
    const newCapital = Number(document.getElementById('em-capital').value) || 0;
    const updates = {
        full_name: document.getElementById('em-name').value.trim(),
        role: document.getElementById('em-role').value,
        credit_score: Number(document.getElementById('em-score').value) || 650,
        max_loan_limit: Number(document.getElementById('em-limit').value) || 0,
        savings_balance: Number(document.getElementById('em-savings').value) || 0,
        invested_capital: newCapital
    };

    const { error } = await supabaseClient
        .from('profiles')
        .update(updates)
        .eq('id', id);

    if (error) {
        console.error('[admin:saveMemberEdits]', error);
        showToast(`Failed to update member: ${error.message}`, 'error');
        return;
    }

    closeModal('edit-member-modal');
    showToast('Member profile updated!', 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export function openRelinkMemberModal() {
    const allRecordUserIds = [...new Set([
        ...state.allLoans.map(l => l.user_id),
        ...(state.allLoanPayments || []).map(p => p.user_id),
        ...state.allSavingsDeposits.map(d => d.user_id),
        ...state.allSavingsWithdrawals.map(w => w.user_id),
        ...state.allInvestments.map(i => i.user_id)
    ].filter(Boolean))];

    const srcSelect = document.getElementById('relink-source-id');
    const tgtSelect = document.getElementById('relink-target-id');

    srcSelect.innerHTML = allRecordUserIds.map(uid => {
        const prof = getProfileById(uid);
        const loanCount = state.allLoans.filter(l => String(l.user_id) === String(uid)).length;
        const savCount = state.allSavingsDeposits.filter(d => String(d.user_id) === String(uid)).length;
        return `<option value="${uid}">${escapeHTML(prof.full_name)} [${String(uid).slice(0, 8)}] — ${loanCount} Loan(s), ${savCount} Deposit(s)</option>`;
    }).join('');

    tgtSelect.innerHTML = state.allProfiles.map(p =>
        `<option value="${p.id}">${escapeHTML(p.full_name)} (${escapeHTML(p.email || String(p.id).slice(0, 8))})</option>`
    ).join('');

    openModal('relink-member-modal');
}

export async function executeRelinkMemberRecords(event) {
    event.preventDefault();
    const sourceId = document.getElementById('relink-source-id').value;
    const targetId = document.getElementById('relink-target-id').value;

    if (!sourceId || !targetId || String(sourceId) === String(targetId)) {
        showToast('Please choose two different User IDs to re-link.', 'warning');
        return;
    }

    const results = await Promise.all([
        supabaseClient.from('loans').update({ user_id: targetId }).eq('user_id', sourceId),
        supabaseClient.from('loan_payments').update({ user_id: targetId }).eq('user_id', sourceId),
        supabaseClient.from('savings_deposits').update({ user_id: targetId }).eq('user_id', sourceId),
        supabaseClient.from('savings_withdrawals').update({ user_id: targetId }).eq('user_id', sourceId),
        supabaseClient.from('investments').update({ user_id: targetId }).eq('user_id', sourceId)
    ]);

    const firstErr = results.find(r => r.error)?.error;
    if (firstErr) {
        console.error('[admin:executeRelinkMemberRecords]', firstErr);
        showToast(`Re-link error: ${firstErr.message}`, 'error');
        return;
    }

    closeModal('relink-member-modal');
    showToast('All loan and savings records successfully re-linked to the active member account!', 'success');
    await fetchAllPortalData();
    renderAdminDashboard();
}

export function openMemberSOAModal(userId = null) {
    const targetId = userId || state.currentProfile?.id || state.currentUser?.id;
    if (!targetId) return;

    const prof = getProfileById(targetId);
    const memberLoans = getLoansForMember(prof);
    const memberDeps = state.allSavingsDeposits.filter(d => String(d.user_id) === String(prof.id));
    const memberInvs = state.allInvestments.filter(i => String(i.user_id) === String(prof.id));

    const area = document.getElementById('soa-print-area');
    area.innerHTML = `
        <div class="flex justify-between items-start border-b border-slate-200 pb-4">
            <div>
                <div class="text-xl font-black text-slate-900">BayanFund Community Finance</div>
                <div class="text-xs text-slate-500">Official Member Statement of Account</div>
            </div>
            <div class="text-right text-xs">
                <div class="font-bold text-slate-800">Date Generated: ${formatDate(new Date())}</div>
                <div class="text-slate-500">Account ID: ${escapeHTML(String(prof.id).slice(0, 8).toUpperCase())}</div>
            </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200 text-xs">
            <div><span class="text-slate-400 block">Member Name</span><strong class="text-slate-900">${escapeHTML(prof.full_name)}</strong></div>
            <div><span class="text-slate-400 block">Role / Tier</span><strong class="uppercase text-emerald-700">${escapeHTML(prof.role)}</strong></div>
            <div><span class="text-slate-400 block">Savings Balance</span><strong class="text-sky-700">${formatPHP(prof.savings_balance)}</strong></div>
            <div><span class="text-slate-400 block">Credit Score</span><strong class="text-slate-900">${prof.credit_score || 650}</strong></div>
        </div>

        <div>
            <h4 class="font-bold text-xs uppercase tracking-wider text-slate-500 mb-2">Loan History & Balances (${memberLoans.length})</h4>
            <table class="w-full text-left border-collapse text-xs border border-slate-200">
                <thead class="bg-slate-100">
                    <tr>
                        <th class="p-2 border-b">Date</th>
                        <th class="p-2 border-b">Type / Purpose</th>
                        <th class="p-2 border-b text-right">Principal</th>
                        <th class="p-2 border-b text-right">Paid</th>
                        <th class="p-2 border-b text-right">Remaining</th>
                        <th class="p-2 border-b text-right">Status</th>
                    </tr>
                </thead>
                <tbody>
                    ${memberLoans.length ? memberLoans.map(l => {
                        const meta = parseLoanMeta(l);
                        return `
                            <tr class="border-b">
                                <td class="p-2">${formatDate(meta.appliedDate || l.created_at)}</td>
                                <td class="p-2">${escapeHTML(meta.loanType.toUpperCase())} — ${escapeHTML(meta.cleanPurpose)}</td>
                                <td class="p-2 text-right font-bold">${formatPHP(l.amount)}</td>
                                <td class="p-2 text-right text-emerald-700">${formatPHP(l.amount_paid)}</td>
                                <td class="p-2 text-right font-bold text-rose-600">${formatPHP(l.remaining_balance)}</td>
                                <td class="p-2 text-right uppercase font-bold">${escapeHTML(l.status)}</td>
                            </tr>
                        `;
                    }).join('') : `<tr><td colspan="6" class="p-3 text-center text-slate-400">No loan records.</td></tr>`}
                </tbody>
            </table>
        </div>

        <div>
            <h4 class="font-bold text-xs uppercase tracking-wider text-slate-500 mb-2">Savings & Investment Credits (${memberDeps.length + memberInvs.length})</h4>
            <table class="w-full text-left border-collapse text-xs border border-slate-200">
                <thead class="bg-slate-100">
                    <tr>
                        <th class="p-2 border-b">Date</th>
                        <th class="p-2 border-b">Category</th>
                        <th class="p-2 border-b">Reference</th>
                        <th class="p-2 border-b text-right">Amount</th>
                        <th class="p-2 border-b text-right">Status</th>
                    </tr>
                </thead>
                <tbody>
                    ${[...memberDeps.map(d => ({
                        date: d.created_at,
                        cat: d.payment_method || 'Savings Deposit',
                        ref: d.reference_no || '—',
                        amt: d.amount,
                        status: d.status
                    })), ...memberInvs.map(i => ({
                        date: i.created_at,
                        cat: 'Capital Investment (1-Yr Lock)',
                        ref: i.reference_no || '—',
                        amt: i.amount,
                        status: i.status
                    }))].map(item => `
                        <tr class="border-b">
                            <td class="p-2">${formatDate(item.date)}</td>
                            <td class="p-2 font-semibold">${escapeHTML(item.cat)}</td>
                            <td class="p-2">${escapeHTML(item.ref)}</td>
                            <td class="p-2 text-right font-bold">${formatPHP(item.amt)}</td>
                            <td class="p-2 text-right uppercase">${escapeHTML(item.status)}</td>
                        </tr>
                    `).join('') || `<tr><td colspan="5" class="p-3 text-center text-slate-400">No savings or investment records.</td></tr>`}
                </tbody>
            </table>
        </div>
    `;
    openModal('soa-modal');
}

export function openViewLoanDetailsModal(loanId) {
    const loan = state.allLoans.find(l => String(l.id) === String(loanId));
    if (!loan) return;
    const meta = parseLoanMeta(loan);
    const prof = getProfileById(loan.user_id);

    document.getElementById('vld-body').innerHTML = `
        <div class="grid grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
            <div><span class="text-slate-400 block">Applicant Name</span><strong class="text-slate-900">${escapeHTML(meta.applicantName || prof.full_name)}</strong></div>
            <div><span class="text-slate-400 block">Mobile Number</span><strong class="text-slate-900">${escapeHTML(meta.phone || 'Not provided')}</strong></div>
            <div class="col-span-2"><span class="text-slate-400 block">Residential Address</span><strong class="text-slate-900">${escapeHTML(meta.address || 'Not provided')}</strong></div>
            <div><span class="text-slate-400 block">Occupation / Income</span><strong class="text-slate-900">${escapeHTML(meta.occupation || 'Not provided')}</strong></div>
            <div><span class="text-slate-400 block">Payout Method</span><strong class="text-emerald-700">${escapeHTML(meta.disbursement)}</strong></div>
            <div class="col-span-2"><span class="text-slate-400 block">Purpose & Payout Details</span><strong class="text-slate-800">${escapeHTML(meta.cleanPurpose)}</strong></div>
        </div>
    `;
    openModal('view-loan-details-modal');
}
