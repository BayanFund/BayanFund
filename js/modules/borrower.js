import { supabaseClient } from '../config/supabase.js';
import { state } from '../state/store.js';
import {
    buildLoanPurposeWithMeta,
    closeModal,
    escapeHTML,
    formatDate,
    formatPHP,
    getStatusBadge,
    openModal,
    parseLoanMeta,
    showToast
} from '../utils/helpers.js';
import { fetchAllPortalData, getLoansForMember } from '../services/dataService.js';
import { buildNotificationsFeed } from './notifications.js';
import { renderInvestorDashboard } from './investor.js';

export function switchUserDashboardTab(tab) {
    const tabs = ['balloon', 'amortized', 'savings'];
    tabs.forEach(t => {
        const btn = document.getElementById(`user-tab-${t}`);
        const panel = document.getElementById(`user-panel-${t}`);
        if (!btn || !panel) return;

        if (t === tab) {
            panel.classList.remove('hidden');
            if (t === 'balloon') btn.className = 'flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-2xl text-sm font-extrabold bg-amber-600 text-white shadow-md transition';
            if (t === 'amortized') btn.className = 'flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-2xl text-sm font-extrabold bg-emerald-600 text-white shadow-md transition';
            if (t === 'savings') btn.className = 'flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-2xl text-sm font-extrabold bg-sky-600 text-white shadow-md transition';
        } else {
            panel.classList.add('hidden');
            btn.className = 'flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-2xl text-sm font-extrabold text-slate-600 hover:bg-slate-100 transition';
        }
    });
}

export function switchSavingsSubTab(sub) {
    const depBtn = document.getElementById('sav-subtab-deposit');
    const witBtn = document.getElementById('sav-subtab-withdraw');
    const depPanel = document.getElementById('sav-panel-deposit');
    const witPanel = document.getElementById('sav-panel-withdraw');

    if (sub === 'deposit') {
        depPanel.classList.remove('hidden');
        witPanel.classList.add('hidden');
        depBtn.className = 'px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold bg-sky-600 text-white shadow-sm transition flex items-center gap-2';
        witBtn.className = 'px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold text-slate-600 hover:bg-white/70 transition flex items-center gap-2';
    } else {
        witPanel.classList.remove('hidden');
        depPanel.classList.add('hidden');
        witBtn.className = 'px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold bg-amber-600 text-white shadow-sm transition flex items-center gap-2';
        depBtn.className = 'px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold text-slate-600 hover:bg-white/70 transition flex items-center gap-2';
    }
}

export function toggleSavingsRefField() {
    const method = document.getElementById('savings-method').value;
    const label = document.getElementById('savings-ref-label');
    const input = document.getElementById('savings-ref');
    if (method === 'Online Transfer') {
        label.textContent = 'Reference Number & Channel (Required)';
        input.placeholder = 'e.g., GCash Ref #987654321';
        input.required = true;
    } else {
        label.textContent = 'Notes / Receipt Info (Optional for Cash)';
        input.placeholder = 'e.g., Cash handed to Admin';
        input.required = false;
    }
}

export function calculateBalloonPreview() {
    const amt = Number(document.getElementById('balloon-amount').value) || 0;
    const monthlyInt = amt * 0.07;
    document.getElementById('balloon-calc-principal').textContent = formatPHP(amt);
    document.getElementById('balloon-calc-interest').textContent = `${formatPHP(monthlyInt)} / mo`;
}

export function calculateAmortizedPreview() {
    const amt = Number(document.getElementById('amort-amount').value) || 0;
    const months = Number(document.getElementById('amort-term').value) || 1;
    const freq = document.getElementById('amort-frequency').value;
    const totalWithInterest = amt * (1 + 0.05 * months);

    let periods = months;
    let label = 'Monthly';
    if (freq === 'daily') { periods = months * 30; label = 'Daily'; }
    if (freq === 'weekly') { periods = months * 4; label = 'Weekly'; }
    if (freq === 'bi-weekly') { periods = months * 2; label = 'Bi-Weekly'; }

    const installment = periods > 0 ? totalWithInterest / periods : 0;
    document.getElementById('amort-calc-principal').textContent = formatPHP(amt);
    document.getElementById('amort-calc-due-label').textContent = `Payment Due (${label}):`;
    document.getElementById('amort-calc-due').textContent = formatPHP(installment);
}

export function renderUserDashboard() {
    const profile = state.currentProfile;
    if (!profile) return;

    const myLoans = getLoansForMember(profile);
    const activeLoans = myLoans.filter(l => l.status === 'active');

    const activeBalance = activeLoans.reduce((sum, l) => sum + (Number(l.remaining_balance) || 0), 0);
    const maxLimit = Number(profile.max_loan_limit) || 0;
    const availableLimit = Math.max(0, maxLimit - activeBalance);
    const savings = Number(profile.savings_balance) || 0;
    const monthlySavInt = savings * (0.04 / 12);

    document.getElementById('user-welcome-name').textContent = profile.full_name || 'Member';
    document.getElementById('user-credit-score').textContent = profile.credit_score || 650;
    document.getElementById('user-available-limit').textContent = formatPHP(availableLimit);
    document.getElementById('user-max-limit').textContent = formatPHP(maxLimit);
    document.getElementById('user-active-balance').textContent = formatPHP(activeBalance);
    document.getElementById('user-savings').textContent = formatPHP(savings);
    document.getElementById('user-monthly-savings-interest').textContent = formatPHP(monthlySavInt);

    document.getElementById('balloon-limit-hint').textContent = formatPHP(availableLimit);
    document.getElementById('amort-limit-hint').textContent = formatPHP(availableLimit);
    document.getElementById('savings-tab-balance').textContent = formatPHP(savings);
    document.getElementById('savings-tab-interest').textContent = `+${formatPHP(monthlySavInt)}`;
    document.getElementById('withdraw-available-hint').textContent = formatPHP(savings);

    const upcoming = activeLoans
        .filter(l => l.due_date)
        .sort((a, b) => new Date(a.due_date) - new Date(b.due_date))[0];
    if (upcoming) {
        document.getElementById('user-due-date').textContent = formatDate(upcoming.due_date);
        document.getElementById('user-due-status').textContent = `Balance: ${formatPHP(upcoming.remaining_balance)}`;
    } else {
        document.getElementById('user-due-date').textContent = 'No Active Due';
        document.getElementById('user-due-status').textContent = 'Auto-scheduled upon fund release';
    }

    // Balloon Loans Table
    const balloonLoans = myLoans.filter(l => parseLoanMeta(l).loanType === 'balloon');
    document.getElementById('user-balloon-tbody').innerHTML = balloonLoans.length ? balloonLoans.map(l => {
        const meta = parseLoanMeta(l);
        const monthlyInt = (Number(l.amount) || 0) * 0.07;
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2">
                    <div class="font-bold text-slate-800">${escapeHTML(meta.cleanPurpose || 'Balloon Loan')}</div>
                    <div class="text-[11px] text-slate-400">Applied: ${formatDate(l.created_at)}</div>
                </td>
                <td class="py-3 px-2 font-extrabold text-slate-900">${formatPHP(l.amount)}</td>
                <td class="py-3 px-2 font-bold text-amber-600">${formatPHP(monthlyInt)}/mo</td>
                <td class="py-3 px-2 text-xs font-semibold text-slate-700">${l.due_date ? formatDate(l.due_date) : 'Pending Release'}</td>
                <td class="py-3 px-2 text-right">${getStatusBadge(l.status)}</td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="5" class="py-6 text-center text-xs text-slate-400">No Balloon Payment loans found.</td></tr>`;

    // Amortized Loans Table
    const amortLoans = myLoans.filter(l => parseLoanMeta(l).loanType !== 'balloon');
    document.getElementById('user-amort-tbody').innerHTML = amortLoans.length ? amortLoans.map(l => {
        const meta = parseLoanMeta(l);
        const months = Number(l.term_months) || 1;
        let periods = months;
        if (meta.frequency === 'daily') periods = months * 30;
        if (meta.frequency === 'weekly') periods = months * 4;
        if (meta.frequency === 'bi-weekly') periods = months * 2;
        const inst = (Number(l.total_payable) || Number(l.amount)) / Math.max(1, periods);
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2">
                    <div class="font-bold text-slate-800">${escapeHTML(meta.cleanPurpose || 'Amortized Loan')}</div>
                    <div class="text-[11px] text-slate-400 capitalize">${months} mo • ${escapeHTML(meta.frequency)}</div>
                </td>
                <td class="py-3 px-2 font-bold text-emerald-700">${formatPHP(inst)}</td>
                <td class="py-3 px-2 text-slate-600">${formatPHP(l.amount_paid)}</td>
                <td class="py-3 px-2 font-extrabold text-slate-900">${formatPHP(l.remaining_balance)}</td>
                <td class="py-3 px-2 text-xs font-semibold text-slate-700">${l.due_date ? formatDate(l.due_date) : 'Pending'}</td>
                <td class="py-3 px-2 text-right">${getStatusBadge(l.status)}</td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="6" class="py-6 text-center text-xs text-slate-400">No Amortized loans found.</td></tr>`;

    // Complete Loan History
    document.getElementById('user-total-loans-badge').textContent = `${myLoans.length} Total Loan${myLoans.length === 1 ? '' : 's'}`;
    document.getElementById('user-all-loans-tbody').innerHTML = myLoans.length ? myLoans.map(l => {
        const meta = parseLoanMeta(l);
        const typeLabel = meta.loanType === 'balloon' ? 'Balloon (7%/mo)' : `Amortized (${l.term_months || 1} mo)`;
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2">
                    <div class="font-bold text-slate-800">${typeLabel}</div>
                    <div class="text-[11px] text-slate-400">${formatDate(l.created_at)}</div>
                </td>
                <td class="py-3 px-2 text-xs text-slate-700">${escapeHTML(meta.cleanPurpose || '—')}</td>
                <td class="py-3 px-2 font-bold text-slate-900">${formatPHP(l.amount)}</td>
                <td class="py-3 px-2 font-semibold text-emerald-700">${formatPHP(l.amount_paid)}</td>
                <td class="py-3 px-2 font-extrabold text-rose-600">${formatPHP(l.remaining_balance)}</td>
                <td class="py-3 px-2 text-xs text-slate-600">${l.due_date ? formatDate(l.due_date) : '—'}</td>
                <td class="py-3 px-2 text-right">${getStatusBadge(l.status)}</td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="7" class="py-6 text-center text-xs text-slate-400">No loan history found on your account yet.</td></tr>`;

    // Savings Deposits & Withdrawals
    const myDeps = state.allSavingsDeposits.filter(d => d.user_id === profile.id);
    document.getElementById('user-savings-deposit-tbody').innerHTML = myDeps.length ? myDeps.map(d => `
        <tr class="hover:bg-slate-50">
            <td class="py-3 px-2 text-xs text-slate-500">${formatDate(d.created_at)}</td>
            <td class="py-3 px-2 font-bold text-slate-800">${escapeHTML(d.payment_method || 'Cash')}</td>
            <td class="py-3 px-2 text-xs text-slate-600">${escapeHTML(d.reference_no || '—')}</td>
            <td class="py-3 px-2 font-extrabold text-sky-700">${formatPHP(d.amount)}</td>
            <td class="py-3 px-2 text-right">${getStatusBadge(d.status)}</td>
        </tr>
    `).join('') : `<tr><td colspan="5" class="py-6 text-center text-xs text-slate-400">No savings deposits yet.</td></tr>`;

    const myWits = state.allSavingsWithdrawals.filter(w => w.user_id === profile.id);
    document.getElementById('user-savings-withdraw-tbody').innerHTML = myWits.length ? myWits.map(w => `
        <tr class="hover:bg-slate-50">
            <td class="py-3 px-2 text-xs text-slate-500">${formatDate(w.created_at)}</td>
            <td class="py-3 px-2 font-bold text-slate-800">${escapeHTML(w.payout_method || 'Cash Pickup')}</td>
            <td class="py-3 px-2 text-xs text-slate-600">${escapeHTML(w.account_details || '—')}</td>
            <td class="py-3 px-2 font-extrabold text-amber-700">${formatPHP(w.amount)}</td>
            <td class="py-3 px-2 text-right">${getStatusBadge(w.status)}</td>
        </tr>
    `).join('') : `<tr><td colspan="5" class="py-6 text-center text-xs text-slate-400">No withdrawal requests yet.</td></tr>`;
}

export function proceedToLoanForm(event, source) {
    event.preventDefault();
    const myLoans = getLoansForMember(state.currentProfile);
    const activeBalance = myLoans.filter(l => l.status === 'active').reduce((s, l) => s + (Number(l.remaining_balance) || 0), 0);
    const availableLimit = Math.max(0, (Number(state.currentProfile.max_loan_limit) || 0) - activeBalance);

    let amount = 0;
    let loanType = 'balloon';
    let termMonths = 0;
    let frequency = 'monthly';
    let interestRate = 7;
    let totalPayable = 0;
    let summaryTerms = '';

    if (source === 'balloon') {
        amount = Number(document.getElementById('balloon-amount').value) || 0;
        loanType = 'balloon';
        termMonths = 0;
        frequency = 'monthly';
        interestRate = 7;
        totalPayable = amount;
        summaryTerms = `Balloon (7%/mo • ${formatPHP(amount * 0.07)}/mo)`;
    } else if (source === 'amortized') {
        amount = Number(document.getElementById('amort-amount').value) || 0;
        loanType = 'amortized';
        termMonths = Number(document.getElementById('amort-term').value) || 3;
        frequency = document.getElementById('amort-frequency').value;
        interestRate = 5;
        totalPayable = amount * (1 + 0.05 * termMonths);
        summaryTerms = `Amortized (${termMonths} mo • ${frequency})`;
    } else if (source === 'investor') {
        amount = Number(document.getElementById('inv-loan-amount').value) || 0;
        loanType = document.getElementById('inv-loan-type').value;
        if (loanType === 'balloon') {
            termMonths = 0;
            frequency = 'monthly';
            interestRate = 7;
            totalPayable = amount;
            summaryTerms = `Balloon (7%/mo • ${formatPHP(amount * 0.07)}/mo)`;
        } else {
            termMonths = Number(document.getElementById('inv-loan-term').value) || 3;
            frequency = document.getElementById('inv-loan-frequency').value;
            interestRate = 5;
            totalPayable = amount * (1 + 0.05 * termMonths);
            summaryTerms = `Amortized (${termMonths} mo • ${frequency})`;
        }
    }

    if (amount <= 0) {
        showToast('Please enter a valid principal amount.', 'error');
        return;
    }
    if (amount > availableLimit) {
        showToast(`Amount exceeds your available loan limit of ${formatPHP(availableLimit)}.`, 'error');
        return;
    }

    state.pendingLoanDraft = { amount, loanType, termMonths, frequency, interestRate, totalPayable };

    document.getElementById('lf-badge').textContent = loanType === 'balloon' ? 'Balloon Payment Loan' : 'Amortized Loan';
    document.getElementById('lf-summary-amount').textContent = formatPHP(amount);
    document.getElementById('lf-summary-terms').textContent = summaryTerms;
    document.getElementById('lf-fullname').value = state.currentProfile.full_name || '';
    openModal('loan-form-modal');
}

export async function submitFinalLoanApplication(event) {
    event.preventDefault();
    if (!state.pendingLoanDraft || !supabaseClient) return;

    const btn = document.getElementById('lf-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Submitting...';

    const fullName = document.getElementById('lf-fullname').value.trim();
    const phone = document.getElementById('lf-phone').value.trim();
    const address = document.getElementById('lf-address').value.trim();
    const occupation = document.getElementById('lf-occupation').value.trim();
    const disbursement = document.getElementById('lf-disbursement').value;
    const cleanPurpose = document.getElementById('lf-purpose').value.trim();

    const packedPurpose = buildLoanPurposeWithMeta(cleanPurpose, {
        loanType: state.pendingLoanDraft.loanType,
        frequency: state.pendingLoanDraft.frequency,
        applicantName: fullName,
        phone,
        address,
        occupation,
        disbursement,
        interestEarned: 0
    });

    const payload = {
        user_id: state.currentProfile.id,
        amount: state.pendingLoanDraft.amount,
        term_months: state.pendingLoanDraft.termMonths,
        interest_rate: state.pendingLoanDraft.interestRate,
        total_payable: state.pendingLoanDraft.totalPayable,
        amount_paid: 0,
        remaining_balance: state.pendingLoanDraft.totalPayable,
        status: 'pending',
        purpose: packedPurpose
    };

    const { error } = await supabaseClient.from('loans').insert([payload]);
    btn.disabled = false;
    btn.textContent = 'Submit Loan Application';

    if (error) {
        console.error('[borrower:submitFinalLoanApplication]', error);
        showToast(`Error submitting loan: ${error.message}`, 'error');
        return;
    }

    closeModal('loan-form-modal');
    showToast('Loan application submitted! Awaiting Administrator approval.', 'success');
    await fetchAllPortalData();
    if (state.currentProfile.role === 'investor') renderInvestorDashboard();
    else renderUserDashboard();
    buildNotificationsFeed();
}

export async function submitSavingsDeposit(event) {
    event.preventDefault();
    const method = document.getElementById('savings-method').value;
    const amount = Number(document.getElementById('savings-amount').value) || 0;
    const ref = document.getElementById('savings-ref').value.trim() || (method === 'Cash' ? 'Cash Handover' : '');

    if (amount < 100) {
        showToast('Minimum deposit amount is ₱100.00.', 'error');
        return;
    }

    const { error } = await supabaseClient.from('savings_deposits').insert([{
        user_id: state.currentProfile.id,
        amount,
        payment_method: method,
        reference_no: ref,
        status: 'pending'
    }]);

    if (error) {
        console.error('[borrower:submitSavingsDeposit]', error);
        showToast(`Deposit failed: ${error.message}`, 'error');
        return;
    }

    event.target.reset();
    toggleSavingsRefField();
    showToast('Savings deposit submitted for Admin verification.', 'success');
    await fetchAllPortalData();
    renderUserDashboard();
    buildNotificationsFeed();
}

export async function submitSavingsWithdrawal(event, roleContext) {
    event.preventDefault();
    const isInv = roleContext === 'investor';
    const amount = Number(document.getElementById(isInv ? 'inv-withdraw-amount' : 'withdraw-amount').value) || 0;
    const method = document.getElementById(isInv ? 'inv-withdraw-method' : 'withdraw-method').value;
    const account = document.getElementById(isInv ? 'inv-withdraw-account' : 'withdraw-account').value.trim();

    const available = Number(state.currentProfile.savings_balance) || 0;
    if (amount <= 0 || amount > available) {
        showToast(`Insufficient Savings Wallet balance (${formatPHP(available)} available).`, 'error');
        return;
    }

    const { error } = await supabaseClient.from('savings_withdrawals').insert([{
        user_id: state.currentProfile.id,
        amount,
        payout_method: method,
        account_details: account,
        status: 'pending'
    }]);

    if (error) {
        console.error('[borrower:submitSavingsWithdrawal]', error);
        showToast(`Withdrawal request failed: ${error.message}`, 'error');
        return;
    }

    event.target.reset();
    showToast('Withdrawal request submitted (1–2 working days processing).', 'success');
    await fetchAllPortalData();
    if (isInv) renderInvestorDashboard();
    else renderUserDashboard();
    buildNotificationsFeed();
}