import { supabaseClient } from '../config/supabase.js';
import { state } from '../state/store.js';
import {
    addMonths,
    escapeHTML,
    formatDate,
    formatPHP,
    getStatusBadge,
    parseLoanMeta,
    showToast
} from '../utils/helpers.js';
import { fetchAllPortalData, getLoansForMember, getProfileById } from '../services/dataService.js';
import { buildNotificationsFeed } from './notifications.js';

function generateRefNumber(prefix = 'INV') {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const rand = Math.floor(1000 + Math.random() * 9000);
    return `${prefix}-${y}${m}${d}-${rand}`;
}

export function switchInvestorTab(tab) {
    ['portfolio', 'savings', 'loan'].forEach(t => {
        const btn = document.getElementById(`inv-tab-${t}`);
        const panel = document.getElementById(`inv-panel-${t}`);
        if (!btn || !panel) return;

        if (t === tab) {
            panel.classList.remove('hidden');
            btn.className = 'flex-1 sm:flex-none px-5 py-2.5 rounded-xl text-sm font-bold bg-emerald-600 text-white shadow-sm transition';
        } else {
            panel.classList.add('hidden');
            btn.className = 'flex-1 sm:flex-none px-5 py-2.5 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 transition';
        }
    });
}

export function toggleInvestorLoanType() {
    const type = document.getElementById('inv-loan-type').value;
    const termWrap = document.getElementById('inv-term-wrapper');
    const balloonRow = document.getElementById('inv-calc-balloon-row');

    if (type === 'amortized') {
        termWrap.classList.remove('hidden');
        balloonRow.classList.add('hidden');
        document.getElementById('inv-calc-total-label').textContent = 'Installment Due:';
    } else {
        termWrap.classList.add('hidden');
        balloonRow.classList.remove('hidden');
        document.getElementById('inv-calc-total-label').textContent = 'Monthly Interest Due (7%):';
    }
    calculateInvestorLoanPreview();
}

export function calculateInvestorLoanPreview() {
    const amt = Number(document.getElementById('inv-loan-amount').value) || 0;
    const type = document.getElementById('inv-loan-type').value;
    document.getElementById('inv-calc-principal').textContent = formatPHP(amt);

    if (type === 'balloon') {
        const mInt = amt * 0.07;
        document.getElementById('inv-calc-interest').textContent = `${formatPHP(mInt)} / mo`;
        document.getElementById('inv-calc-total').textContent = formatPHP(mInt);
    } else {
        const months = Number(document.getElementById('inv-loan-term').value) || 3;
        const freq = document.getElementById('inv-loan-frequency').value;
        const total = amt * (1 + 0.05 * months);
        let periods = months;
        if (freq === 'daily') periods = months * 30;
        if (freq === 'weekly') periods = months * 4;
        if (freq === 'bi-weekly') periods = months * 2;
        document.getElementById('inv-calc-total').textContent = formatPHP(total / Math.max(1, periods));
    }
}

export function toggleInvestorDepositRefField() {
    const methodEl = document.getElementById('inv-deposit-method');
    const refInput = document.getElementById('inv-deposit-ref');
    if (!methodEl || !refInput) return;

    const method = methodEl.value;
    if (method === 'Cash') {
        refInput.placeholder = 'Optional notes (Auto-generates INV- Ref#)';
        refInput.required = false;
    } else {
        refInput.placeholder = `e.g., ${method} Ref #123456789`;
        refInput.required = true;
    }
}

export async function submitInvestmentDeposit(event) {
    event.preventDefault();
    const amount = Number(document.getElementById('inv-deposit-amount').value) || 0;
    const method = document.getElementById('inv-deposit-method')?.value || 'GCash';
    const rawRef = document.getElementById('inv-deposit-ref').value.trim();

    if (amount < 1000) {
        showToast('Minimum investment capital is ₱1,000.00.', 'error');
        return;
    }
    if (method !== 'Cash' && !rawRef) {
        showToast(`Please enter your ${method} reference number.`, 'error');
        return;
    }

    const autoRef = generateRefNumber('INV');
    const finalRef = rawRef ? `${autoRef} • ${method} • ${rawRef}` : `${autoRef} • Cash Handover`;

    const { error } = await supabaseClient.from('investments').insert([{
        user_id: state.currentProfile.id,
        amount,
        payment_method: method,
        reference_no: finalRef,
        status: 'pending',
        months_credited: 0
    }]);

    if (error) {
        console.error('[investor:submitInvestmentDeposit]', error);
        showToast(`Investment submission error: ${error.message}`, 'error');
        return;
    }

    event.target.reset();
    toggleInvestorDepositRefField();
    showToast(`Investment capital submitted (${autoRef}) for Administrator approval.`, 'success');
    await fetchAllPortalData();
    renderInvestorDashboard();
    buildNotificationsFeed();
}

export async function processInvestorAutoYieldForUser(userId) {
    const approvedInvs = state.allInvestments.filter(i => i.user_id === userId && i.status === 'active');
    if (!approvedInvs.length) return 0;

    let totalNewlyCredited = 0;
    const now = new Date();

    for (const inv of approvedInvs) {
        const startDate = new Date(inv.approved_at || inv.created_at);
        if (isNaN(startDate.getTime())) continue;

        const monthsElapsed = Math.min(12, Math.floor((now - startDate) / (1000 * 60 * 60 * 24 * 30)));
        const alreadyCredited = Number(inv.months_credited) || 0;
        const pendingMonths = monthsElapsed - alreadyCredited;

        if (pendingMonths > 0) {
            const monthlyYield = (Number(inv.amount) || 0) * 0.01;
            const creditAmt = monthlyYield * pendingMonths;
            totalNewlyCredited += creditAmt;

            await supabaseClient.from('investments')
                .update({ months_credited: monthsElapsed })
                .eq('id', inv.id);

            await supabaseClient.from('savings_deposits').insert([{
                user_id: userId,
                amount: creditAmt,
                payment_method: 'Auto 1% Monthly Yield',
                reference_no: `1% Yield (${pendingMonths} mo) on ${formatPHP(inv.amount)}`,
                status: 'approved'
            }]);
        }
    }

    if (totalNewlyCredited > 0) {
        const prof = getProfileById(userId);
        const updatedSavings = (Number(prof.savings_balance) || 0) + totalNewlyCredited;
        await supabaseClient.from('profiles').update({ savings_balance: updatedSavings }).eq('id', userId);
        await fetchAllPortalData();
        if (state.currentProfile && state.currentProfile.id === userId) {
            state.currentProfile = getProfileById(userId);
        }
    }
    return totalNewlyCredited;
}

export async function processAllInvestorAutoYields(manualTrigger = false, onComplete = null) {
    const investorIds = [...new Set(state.allInvestments.filter(i => i.status === 'active').map(i => i.user_id))];
    let grandTotal = 0;
    for (const uid of investorIds) {
        grandTotal += await processInvestorAutoYieldForUser(uid);
    }
    if (manualTrigger) {
        if (grandTotal > 0) {
            showToast(`Credited ${formatPHP(grandTotal)} in 1% monthly yields to Investor Savings Wallets!`, 'success');
        } else {
            showToast('All investor 1% monthly yields are already up to date.', 'info');
        }
        if (typeof onComplete === 'function') onComplete();
    }
}

export function renderInvestorDashboard() {
    const profile = state.currentProfile;
    if (!profile) return;

    const myInvs = state.allInvestments.filter(i => i.user_id === profile.id);
    const activeInvs = myInvs.filter(i => i.status === 'active');
    const totalCapital = activeInvs.reduce((s, i) => s + (Number(i.amount) || 0), 0);
    const monthlyRateAmt = totalCapital * 0.01;
    const totalAccrued = activeInvs.reduce((s, i) => s + ((Number(i.amount) || 0) * 0.01 * (Number(i.months_credited) || 0)), 0);
    const savingsWallet = Number(profile.savings_balance) || 0;

    const myLoans = getLoansForMember(profile);
    const myLoanPayments = (state.allLoanPayments || []).filter(p => p.user_id === profile.id);
    const activeBal = myLoans.filter(l => l.status === 'active').reduce((s, l) => s + (Number(l.remaining_balance) || 0), 0);
    const availLimit = Math.max(0, (Number(profile.max_loan_limit) || 0) - activeBal);

    document.getElementById('inv-welcome-name').textContent = profile.full_name || 'Investor';
    document.getElementById('inv-credit-score').textContent = profile.credit_score || 750;
    document.getElementById('inv-capital').textContent = formatPHP(totalCapital);
    document.getElementById('inv-savings-wallet').textContent = formatPHP(savingsWallet);
    document.getElementById('inv-monthly-rate-amt').textContent = formatPHP(monthlyRateAmt);
    document.getElementById('inv-earnings').textContent = formatPHP(totalAccrued);
    document.getElementById('inv-available-limit').textContent = formatPHP(availLimit);
    document.getElementById('inv-active-balance').textContent = formatPHP(activeBal);
    document.getElementById('inv-locked-summary').textContent = formatPHP(totalCapital);
    document.getElementById('inv-withdrawable-hint').textContent = formatPHP(savingsWallet);
    document.getElementById('inv-form-limit-hint').textContent = formatPHP(availLimit);

    // Investment Tranches
    const invTbody = document.getElementById('inv-deposits-tbody');
    invTbody.innerHTML = myInvs.length ? myInvs.map(inv => {
        const effDate = inv.approved_at || inv.created_at;
        const unlockDate = addMonths(effDate, 12);
        const nextCredit = addMonths(effDate, (Number(inv.months_credited) || 0) + 1);
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2 text-xs">
                    <div class="font-bold text-slate-800">Start: ${formatDate(effDate)}</div>
                    <div class="text-amber-700 font-semibold">Unlocks: ${formatDate(unlockDate)}</div>
                    ${inv.reference_no ? `<div class="text-[11px] font-mono text-slate-500 mt-0.5">${escapeHTML(inv.reference_no)}</div>` : ''}
                </td>
                <td class="py-3 px-2 font-extrabold text-slate-900">${formatPHP(inv.amount)}</td>
                <td class="py-3 px-2 font-bold text-emerald-600">+${formatPHP((Number(inv.amount) || 0) * 0.01)}/mo</td>
                <td class="py-3 px-2 text-xs text-slate-600">${inv.status === 'active' ? formatDate(nextCredit) : 'Pending'}</td>
                <td class="py-3 px-2 text-right">${inv.status === 'active' ? '<span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800"><i class="fa-solid fa-lock mr-1"></i>LOCKED 1-YR</span>' : getStatusBadge(inv.status)}</td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="5" class="py-6 text-center text-xs text-slate-400">No investment tranches yet.</td></tr>`;

    // Investor Savings Ledger (with Ref # & View QR)
    const myDeps = state.allSavingsDeposits.filter(d => d.user_id === profile.id).map(d => ({
        id: d.id,
        date: d.created_at,
        refNo: d.reference_no || '',
        activity: d.payment_method || 'Yield Credit',
        details: d.reference_no || '—',
        qrUrl: null,
        amount: `+${formatPHP(d.amount)}`,
        color: 'text-emerald-600',
        status: d.status
    }));
    const myWits = state.allSavingsWithdrawals.filter(w => w.user_id === profile.id).map(w => ({
        id: w.id,
        date: w.created_at,
        refNo: w.reference_no || '',
        activity: `Withdraw (${w.payout_method || 'Cash Pickup'})`,
        details: w.account_details || '—',
        qrUrl: w.qr_code_url || null,
        amount: `-${formatPHP(w.amount)}`,
        color: 'text-rose-600',
        status: w.status
    }));
    const combinedLedger = [...myDeps, ...myWits].sort((a, b) => new Date(b.date) - new Date(a.date));

    document.getElementById('inv-savings-ledger-tbody').innerHTML = combinedLedger.length ? combinedLedger.map(row => `
        <tr class="hover:bg-slate-50">
            <td class="py-3 px-2">
                <div class="text-xs text-slate-500">${formatDate(row.date)}</div>
                ${row.refNo ? `<div class="text-[11px] font-mono font-bold text-slate-700">${escapeHTML(row.refNo)}</div>` : ''}
            </td>
            <td class="py-3 px-2 font-bold text-slate-800 text-xs">${escapeHTML(row.activity)}</td>
            <td class="py-3 px-2 text-xs text-slate-600">
                <div>${escapeHTML(row.details)}</div>
                ${row.qrUrl ? `<button type="button" onclick="openQRViewerModal('${row.id}')" class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-bold border border-sky-200 transition"><i class="fa-solid fa-qrcode"></i> View QR</button>` : ''}
            </td>
            <td class="py-3 px-2 font-extrabold ${row.color}">${row.amount}</td>
            <td class="py-3 px-2 text-right">${getStatusBadge(row.status)}</td>
        </tr>
    `).join('') : `<tr><td colspan="5" class="py-6 text-center text-xs text-slate-400">No savings wallet activity yet.</td></tr>`;

    // Investor Personal Loans (with Pay Due Action)
    document.getElementById('inv-loans-tbody').innerHTML = myLoans.length ? myLoans.map(l => {
        const meta = parseLoanMeta(l);
        const hasPendingPayment = myLoanPayments.some(p => p.loan_id === l.id && p.status === 'pending');

        let actionHtml = `<span class="text-[11px] text-slate-400">—</span>`;
        if (l.status === 'active' && (Number(l.remaining_balance) || 0) > 0) {
            actionHtml = hasPendingPayment
                ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200"><i class="fa-solid fa-clock"></i> Verifying</span>`
                : `<button onclick="openClientPayLoanModal('${l.id}')" class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"><i class="fa-solid fa-peso-sign"></i> Pay Due</button>`;
        }

        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2">
                    <div class="font-bold text-slate-800 capitalize">${meta.loanType} Loan</div>
                    <div class="text-[11px] text-slate-400">${escapeHTML(meta.cleanPurpose)}</div>
                </td>
                <td class="py-3 px-2 font-bold text-slate-900">${formatPHP(l.amount)}</td>
                <td class="py-3 px-2 font-extrabold text-rose-600">${formatPHP(l.remaining_balance)}</td>
                <td class="py-3 px-2 text-xs text-slate-600">${l.due_date ? formatDate(l.due_date) : 'Pending'}</td>
                <td class="py-3 px-2">${getStatusBadge(l.status)}</td>
                <td class="py-3 px-2 text-right">${actionHtml}</td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="6" class="py-6 text-center text-xs text-slate-400">No personal loans found.</td></tr>`;
}
