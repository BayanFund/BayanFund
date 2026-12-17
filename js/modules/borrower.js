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
    showToast,
    toISODate
} from '../utils/helpers.js';
import { fetchAllPortalData, getLoansForMember } from '../services/dataService.js';
import { buildNotificationsFeed } from './notifications.js';
import { renderInvestorDashboard } from './investor.js';

// =========================================================================
// LOCAL HELPERS (REF# GENERATOR & QR IMAGE COMPRESSION)
// =========================================================================
function generateRefNumber(prefix = 'TXN') {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const rand = Math.floor(1000 + Math.random() * 9000);
    return `${prefix}-${y}${m}${d}-${rand}`;
}

function compressImageToDataURL(file, maxSize = 520) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Failed to read QR image file.'));
        reader.onload = (e) => {
            const img = new Image();
            img.onerror = () => reject(new Error('Invalid image file.'));
            img.onload = () => {
                let { width, height } = img;
                if (width > maxSize || height > maxSize) {
                    if (width > height) {
                        height = Math.round((height * maxSize) / width);
                        width = maxSize;
                    } else {
                        width = Math.round((width * maxSize) / height);
                        height = maxSize;
                    }
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL('image/jpeg', 0.82));
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

function getAmortizedInstallment(loan) {
    const meta = parseLoanMeta(loan);
    const months = Number(loan.term_months) || 1;
    let periods = months;
    if (meta.frequency === 'daily') periods = months * 30;
    if (meta.frequency === 'weekly') periods = months * 4;
    if (meta.frequency === 'bi-weekly') periods = months * 2;
    return (Number(loan.total_payable) || Number(loan.amount)) / Math.max(1, periods);
}

function formatPaymentKindLabel(kind) {
    if (kind === 'balloon_interest') return 'Balloon Monthly Interest (7%)';
    if (kind === 'full_settlement') return 'Full Loan Settlement';
    return 'Installment Payment';
}

// =========================================================================
// TAB & UI CONTROLS
// =========================================================================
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
    if (!label || !input) return;

    if (method === 'Cash') {
        label.textContent = 'Notes / Receipt Info (Auto-generates SAV- Ref# for Cash)';
        input.placeholder = 'e.g., Cash handed to Admin';
        input.required = false;
    } else {
        label.textContent = `${method} Reference Number (Required • Auto-tagged SAV-)`;
        input.placeholder = `e.g., ${method} Ref #987654321`;
        input.required = true;
    }
}

export function previewWithdrawalQR(inputId, previewId) {
    const input = document.getElementById(inputId);
    const preview = document.getElementById(previewId);
    if (!input || !preview) return;

    const file = input.files?.[0];
    if (!file) {
        preview.src = '';
        preview.classList.add('hidden');
        return;
    }

    compressImageToDataURL(file)
        .then(dataUrl => {
            preview.src = dataUrl;
            preview.classList.remove('hidden');
        })
        .catch(() => {
            showToast('Could not preview the selected QR image.', 'error');
            preview.src = '';
            preview.classList.add('hidden');
        });
}

export function openQRViewerModal(withdrawalId) {
    const w = (state.allSavingsWithdrawals || []).find(item => item.id === withdrawalId);
    if (!w || !w.qr_code_url) {
        showToast('No QR code image attached to this withdrawal.', 'error');
        return;
    }

    document.getElementById('qrv-ref').textContent = w.reference_no || 'No Reference #';
    document.getElementById('qrv-img').src = w.qr_code_url;
    document.getElementById('qrv-details').textContent =
        `${w.payout_method || 'QR Code Payout'} • ${w.account_details || ''} • ${formatPHP(w.amount)}`;
    openModal('qr-viewer-modal');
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

// =========================================================================
// RENDER BORROWER DASHBOARD
// =========================================================================
export function renderUserDashboard() {
    const profile = state.currentProfile;
    if (!profile) return;

    const myLoans = getLoansForMember(profile);
    const activeLoans = myLoans.filter(l => l.status === 'active');
    const myLoanPayments = (state.allLoanPayments || []).filter(p => p.user_id === profile.id);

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

    const renderPayAction = (l) => {
        if (l.status !== 'active' || (Number(l.remaining_balance) || 0) <= 0) {
            return `<span class="text-[11px] text-slate-400">—</span>`;
        }
        const hasPendingPayment = myLoanPayments.some(p => p.loan_id === l.id && p.status === 'pending');
        if (hasPendingPayment) {
            return `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200"><i class="fa-solid fa-clock"></i> Verifying</span>`;
        }
        return `<button onclick="openClientPayLoanModal('${l.id}')" class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"><i class="fa-solid fa-peso-sign"></i> Pay Due</button>`;
    };

    // 1. Balloon Loans Table (6 columns)
    const balloonLoans = myLoans.filter(l => parseLoanMeta(l).loanType === 'balloon');
    document.getElementById('user-balloon-tbody').innerHTML = balloonLoans.length ? balloonLoans.map(l => {
        const meta = parseLoanMeta(l);
        const monthlyInt = (Number(l.amount) || 0) * 0.07;
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2">
                    <div class="font-bold text-slate-800">${escapeHTML(meta.cleanPurpose || 'Balloon Loan')}</div>
                    <div class="text-[11px] text-slate-400">Applied: ${formatDate(meta.appliedDate || l.created_at)}</div>
                </td>
                <td class="py-3 px-2 font-extrabold text-slate-900">${formatPHP(l.amount)}</td>
                <td class="py-3 px-2 font-bold text-amber-600">${formatPHP(monthlyInt)}/mo</td>
                <td class="py-3 px-2 text-xs font-semibold text-slate-700">${l.due_date ? formatDate(l.due_date) : 'Pending Release'}</td>
                <td class="py-3 px-2">${getStatusBadge(l.status)}</td>
                <td class="py-3 px-2 text-right">${renderPayAction(l)}</td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="6" class="py-6 text-center text-xs text-slate-400">No Balloon Payment loans found.</td></tr>`;

    // 2. Amortized Loans Table (7 columns)
    const amortLoans = myLoans.filter(l => parseLoanMeta(l).loanType !== 'balloon');
    document.getElementById('user-amort-tbody').innerHTML = amortLoans.length ? amortLoans.map(l => {
        const meta = parseLoanMeta(l);
        const months = Number(l.term_months) || 1;
        const inst = getAmortizedInstallment(l);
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
                <td class="py-3 px-2">${getStatusBadge(l.status)}</td>
                <td class="py-3 px-2 text-right">${renderPayAction(l)}</td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="7" class="py-6 text-center text-xs text-slate-400">No Amortized loans found.</td></tr>`;

    // 3. Complete Loan History (8 columns)
    document.getElementById('user-total-loans-badge').textContent = `${myLoans.length} Total Loan${myLoans.length === 1 ? '' : 's'}`;
    document.getElementById('user-all-loans-tbody').innerHTML = myLoans.length ? myLoans.map(l => {
        const meta = parseLoanMeta(l);
        const typeLabel = meta.loanType === 'balloon' ? 'Balloon (7%/mo)' : `Amortized (${l.term_months || 1} mo)`;
        return `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2">
                    <div class="font-bold text-slate-800">${typeLabel}</div>
                    <div class="text-[11px] text-slate-400">Applied: ${formatDate(meta.appliedDate || l.created_at)}</div>
                </td>
                <td class="py-3 px-2 text-xs text-slate-700">${escapeHTML(meta.cleanPurpose || '—')}</td>
                <td class="py-3 px-2 font-bold text-slate-900">${formatPHP(l.amount)}</td>
                <td class="py-3 px-2 font-semibold text-emerald-700">${formatPHP(l.amount_paid)}</td>
                <td class="py-3 px-2 font-extrabold text-rose-600">${formatPHP(l.remaining_balance)}</td>
                <td class="py-3 px-2 text-xs text-slate-600">${l.due_date ? formatDate(l.due_date) : '—'}</td>
                <td class="py-3 px-2">${getStatusBadge(l.status)}</td>
                <td class="py-3 px-2 text-right">${renderPayAction(l)}</td>
            </tr>
        `;
    }).join('') : `<tr><td colspan="8" class="py-6 text-center text-xs text-slate-400">No loan history found on your account yet.</td></tr>`;

    // 4. My Loan Payment History (5 columns)
    const payTbody = document.getElementById('user-loan-payments-tbody');
    if (payTbody) {
        payTbody.innerHTML = myLoanPayments.length ? myLoanPayments.map(p => `
            <tr class="hover:bg-slate-50">
                <td class="py-3 px-2">
                    <div class="text-xs text-slate-500">${formatDate(p.created_at)}</div>
                    <div class="text-[11px] font-mono font-bold text-slate-700">${escapeHTML(p.reference_no || '—')}</div>
                </td>
                <td class="py-3 px-2 font-bold text-slate-800">${escapeHTML(p.payment_method || 'Cash')}</td>
                <td class="py-3 px-2 text-xs text-slate-600">
                    <div class="font-semibold text-slate-800">${escapeHTML(formatPaymentKindLabel(p.payment_kind))}</div>
                    ${p.notes ? `<div class="text-[11px] text-slate-400">${escapeHTML(p.notes)}</div>` : ''}
                </td>
                <td class="py-3 px-2 font-extrabold text-emerald-700">${formatPHP(p.amount)}</td>
                <td class="py-3 px-2 text-right">${getStatusBadge(p.status)}</td>
            </tr>
        `).join('') : `<tr><td colspan="5" class="py-6 text-center text-xs text-slate-400">No loan payments submitted yet.</td></tr>`;
    }

    // 5. Savings Deposits (5 columns)
    const myDeps = state.allSavingsDeposits.filter(d => d.user_id === profile.id);
    document.getElementById('user-savings-deposit-tbody').innerHTML = myDeps.length ? myDeps.map(d => `
        <tr class="hover:bg-slate-50">
            <td class="py-3 px-2 text-xs text-slate-500">${formatDate(d.created_at)}</td>
            <td class="py-3 px-2 font-bold text-slate-800">${escapeHTML(d.payment_method || 'Cash')}</td>
            <td class="py-3 px-2 text-xs font-mono text-slate-600">${escapeHTML(d.reference_no || '—')}</td>
            <td class="py-3 px-2 font-extrabold text-sky-700">${formatPHP(d.amount)}</td>
            <td class="py-3 px-2 text-right">${getStatusBadge(d.status)}</td>
        </tr>
    `).join('') : `<tr><td colspan="5" class="py-6 text-center text-xs text-slate-400">No savings deposits yet.</td></tr>`;

    // 6. Savings Withdrawals (5 columns with Ref# and QR button)
    const myWits = state.allSavingsWithdrawals.filter(w => w.user_id === profile.id);
    document.getElementById('user-savings-withdraw-tbody').innerHTML = myWits.length ? myWits.map(w => `
        <tr class="hover:bg-slate-50">
            <td class="py-3 px-2">
                <div class="text-xs text-slate-500">${formatDate(w.created_at)}</div>
                <div class="text-[11px] font-mono font-bold text-slate-700">${escapeHTML(w.reference_no || '—')}</div>
            </td>
            <td class="py-3 px-2 font-bold text-slate-800">${escapeHTML(w.payout_method || 'Cash Pickup')}</td>
            <td class="py-3 px-2 text-xs text-slate-600">
                <div>${escapeHTML(w.account_details || '—')}</div>
                ${w.qr_code_url ? `<button type="button" onclick="openQRViewerModal('${w.id}')" class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-bold border border-sky-200 transition"><i class="fa-solid fa-qrcode"></i> View QR</button>` : ''}
            </td>
            <td class="py-3 px-2 font-extrabold text-amber-700">${formatPHP(w.amount)}</td>
            <td class="py-3 px-2 text-right">${getStatusBadge(w.status)}</td>
        </tr>
    `).join('') : `<tr><td colspan="5" class="py-6 text-center text-xs text-slate-400">No withdrawal requests yet.</td></tr>`;
}

// =========================================================================
// LOAN APPLICATION WORKFLOW
// =========================================================================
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
    const appliedInput = document.getElementById('lf-applied-date');
    if (appliedInput) appliedInput.value = toISODate(new Date());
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
    const appliedDate = document.getElementById('lf-applied-date')?.value || toISODate(new Date());

    const packedPurpose = buildLoanPurposeWithMeta(cleanPurpose, {
        loanType: state.pendingLoanDraft.loanType,
        frequency: state.pendingLoanDraft.frequency,
        applicantName: fullName,
        phone,
        address,
        occupation,
        disbursement,
        appliedDate,
        interestEarned: 0
    });

    const payload = {
        user_id: state.currentProfile.id,
        applicant_name: fullName,
        applicant_role: state.currentProfile.role || 'user',
        created_at: new Date(`${appliedDate}T12:00:00`).toISOString(),
        amount: state.pendingLoanDraft.amount,
        term_months: state.pendingLoanDraft.termMonths,
        interest_rate: state.pendingLoanDraft.interestRate,
        interest_amount: state.pendingLoanDraft.loanType === 'balloon'
            ? Number((state.pendingLoanDraft.amount * 0.07).toFixed(2))
            : Math.max(0, Number((state.pendingLoanDraft.totalPayable - state.pendingLoanDraft.amount).toFixed(2))),
        total_payable: state.pendingLoanDraft.totalPayable,
        total_due: state.pendingLoanDraft.totalPayable,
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

// =========================================================================
// CLIENT LOAN PAYMENT SUBMISSION (MODAL 12)
// =========================================================================
export function openClientPayLoanModal(loanId) {
    const loan = (state.allLoans || []).find(l => l.id === loanId);
    if (!loan) {
        showToast('Loan record not found.', 'error');
        return;
    }

    const meta = parseLoanMeta(loan);
    const isBalloon = meta.loanType === 'balloon';

    document.getElementById('cpl-loan-id').value = loan.id;
    document.getElementById('cpl-loan-type').textContent = isBalloon
        ? 'Balloon Payment Loan (7%/mo)'
        : `Amortized Loan (${loan.term_months || 1} mo • ${meta.frequency})`;
    document.getElementById('cpl-remaining').textContent = formatPHP(loan.remaining_balance);
    document.getElementById('cpl-due-date').textContent = loan.due_date ? formatDate(loan.due_date) : 'No Due Date';
    document.getElementById('cpl-kind').value = isBalloon ? 'balloon_interest' : 'installment';
    document.getElementById('cpl-ref-notes').value = '';

    updateClientPayDefaults();
    openModal('client-pay-loan-modal');
}

export function updateClientPayDefaults() {
    const loanId = document.getElementById('cpl-loan-id').value;
    const kind = document.getElementById('cpl-kind').value;
    const amountInput = document.getElementById('cpl-amount');
    const loan = (state.allLoans || []).find(l => l.id === loanId);
    if (!loan || !amountInput) return;

    const meta = parseLoanMeta(loan);
    const isBalloon = meta.loanType === 'balloon';
    const remaining = Number(loan.remaining_balance) || 0;
    const monthlyInterest = (Number(loan.amount) || 0) * 0.07;

    if (kind === 'balloon_interest') {
        amountInput.value = monthlyInterest.toFixed(2);
    } else if (kind === 'full_settlement') {
        const settlement = isBalloon ? remaining + monthlyInterest : remaining;
        amountInput.value = settlement.toFixed(2);
    } else {
        const suggested = isBalloon ? monthlyInterest : Math.min(remaining, getAmortizedInstallment(loan));
        amountInput.value = suggested.toFixed(2);
    }
}

export async function submitClientLoanPayment(event) {
    event.preventDefault();
    if (!supabaseClient || !state.currentProfile) return;

    const loanId = document.getElementById('cpl-loan-id').value;
    const kind = document.getElementById('cpl-kind').value;
    const method = document.getElementById('cpl-method').value;
    const amount = Number(document.getElementById('cpl-amount').value) || 0;
    const refNotes = document.getElementById('cpl-ref-notes').value.trim();

    if (amount <= 0) {
        showToast('Please enter a valid payment amount.', 'error');
        return;
    }

    const loan = (state.allLoans || []).find(l => l.id === loanId);
    if (!loan) {
        showToast('Loan record not found.', 'error');
        return;
    }

    const meta = parseLoanMeta(loan);
    const isBalloon = meta.loanType === 'balloon';
    let interestPortion = 0;

    if (kind === 'balloon_interest') {
        interestPortion = amount;
    } else if (kind === 'full_settlement' && isBalloon) {
        interestPortion = Math.max(0, Number((amount - (Number(loan.remaining_balance) || 0)).toFixed(2)));
    } else if (!isBalloon) {
        const principal = Number(loan.amount) || 0;
        const totalPayable = Number(loan.total_payable) || principal;
        const totalInterest = Math.max(0, totalPayable - principal);
        interestPortion = totalPayable > 0 ? Number(((amount * totalInterest) / totalPayable).toFixed(2)) : 0;
    }

    const refNo = generateRefNumber('PAY');
    const payload = {
        user_id: state.currentProfile.id,
        loan_id: loanId,
        amount,
        interest_portion: interestPortion,
        payment_kind: kind,
        payment_method: method,
        reference_no: refNo,
        notes: refNotes || formatPaymentKindLabel(kind),
        status: 'pending'
    };

    const { error } = await supabaseClient.from('loan_payments').insert([payload]);
    if (error) {
        console.error('[borrower:submitClientLoanPayment]', error);
        showToast(`Failed to submit payment: ${error.message}`, 'error');
        return;
    }

    closeModal('client-pay-loan-modal');
    showToast(`Payment submitted (${refNo})! Awaiting Admin verification.`, 'success');
    await fetchAllPortalData();
    if (state.currentProfile.role === 'investor') renderInvestorDashboard();
    else renderUserDashboard();
    buildNotificationsFeed();
}

// =========================================================================
// SAVINGS DEPOSIT & WITHDRAWAL (WITH AUTO REF# & QR UPLOAD)
// =========================================================================
export async function submitSavingsDeposit(event) {
    event.preventDefault();
    const method = document.getElementById('savings-method').value;
    const amount = Number(document.getElementById('savings-amount').value) || 0;
    const rawRef = document.getElementById('savings-ref').value.trim();

    if (amount < 100) {
        showToast('Minimum deposit amount is ₱100.00.', 'error');
        return;
    }
    if (method !== 'Cash' && !rawRef) {
        showToast(`Please enter your ${method} reference number.`, 'error');
        return;
    }

    const autoRef = generateRefNumber('SAV');
    const finalRef = rawRef ? `${autoRef} • ${rawRef}` : `${autoRef} • Cash Handover`;

    const { error } = await supabaseClient.from('savings_deposits').insert([{
        user_id: state.currentProfile.id,
        amount,
        payment_method: method,
        reference_no: finalRef,
        status: 'pending'
    }]);

    if (error) {
        console.error('[borrower:submitSavingsDeposit]', error);
        showToast(`Deposit failed: ${error.message}`, 'error');
        return;
    }

    event.target.reset();
    toggleSavingsRefField();
    showToast(`Savings deposit submitted (${autoRef}) for Admin verification.`, 'success');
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
    const qrInput = document.getElementById(isInv ? 'inv-withdraw-qr-file' : 'withdraw-qr-file');
    const qrPreview = document.getElementById(isInv ? 'inv-withdraw-qr-preview' : 'withdraw-qr-preview');

    const available = Number(state.currentProfile.savings_balance) || 0;
    if (amount <= 0 || amount > available) {
        showToast(`Insufficient Savings Wallet balance (${formatPHP(available)} available).`, 'error');
        return;
    }

    const qrFile = qrInput?.files?.[0];
    if (method === 'QR Code Payout' && !qrFile) {
        showToast('Please upload your QR Code image for QR Code Payout.', 'error');
        return;
    }

    let qrDataUrl = null;
    if (qrFile) {
        try {
            qrDataUrl = await compressImageToDataURL(qrFile);
        } catch (err) {
            showToast('Could not process QR Code image. Try a smaller PNG or JPG.', 'error');
            return;
        }
    }

    const refNo = generateRefNumber('WDR');
    const payload = {
        user_id: state.currentProfile.id,
        amount,
        payout_method: method,
        account_details: account,
        reference_no: refNo,
        status: 'pending'
    };
    if (qrDataUrl) payload.qr_code_url = qrDataUrl;

    const { error } = await supabaseClient.from('savings_withdrawals').insert([payload]);

    if (error) {
        console.error('[borrower:submitSavingsWithdrawal]', error);
        showToast(`Withdrawal request failed: ${error.message}`, 'error');
        return;
    }

    event.target.reset();
    if (qrPreview) {
        qrPreview.src = '';
        qrPreview.classList.add('hidden');
    }
    showToast(`Withdrawal request submitted (${refNo}) — 1–2 working days processing.`, 'success');
    await fetchAllPortalData();
    if (isInv) renderInvestorDashboard();
    else renderUserDashboard();
    buildNotificationsFeed();
}
