import { state } from '../state/store.js';
import { escapeHTML, formatDate, formatPHP, showToast } from '../utils/helpers.js';
import { getLoansForMember } from '../services/dataService.js';

export function toggleNotificationDropdown() {
    document.getElementById('notif-dropdown')?.classList.toggle('hidden');
}

export function markAllNotificationsRead() {
    document.getElementById('notif-badge')?.classList.add('hidden');
    showToast('All notifications marked as read.', 'info');
}

export function buildNotificationsFeed() {
    if (!state.currentProfile) return;
    const items = [];

    if (state.currentProfile.role === 'admin') {
        const pLoans = state.allLoans.filter(l => l.status === 'pending').length;
        const pSav = state.allSavingsDeposits.filter(d => d.status === 'pending').length +
                     state.allSavingsWithdrawals.filter(w => w.status === 'pending').length;
        const pInv = state.allInvestments.filter(i => i.status === 'pending').length;
        if (pLoans) items.push({ title: `${pLoans} Pending Loan Application(s)`, desc: 'Review in the Loans tab.' });
        if (pSav) items.push({ title: `${pSav} Pending Savings Request(s)`, desc: 'Review deposits & withdrawals.' });
        if (pInv) items.push({ title: `${pInv} Pending Investor Deposit(s)`, desc: 'Approve to start 1-year lock.' });
    } else {
        const myLoans = getLoansForMember(state.currentProfile);
        myLoans.slice(0, 4).forEach(l => {
            items.push({
                title: `Loan (${formatPHP(l.amount)}) — ${l.status.toUpperCase()}`,
                desc: l.due_date ? `Next Due: ${formatDate(l.due_date)}` : 'Status updated'
            });
        });
    }

    const badge = document.getElementById('notif-badge');
    const list = document.getElementById('notif-list');
    if (!badge || !list) return;

    if (items.length > 0) {
        badge.textContent = items.length;
        badge.classList.remove('hidden');
        list.innerHTML = items.map(it => `
            <div class="p-3.5 hover:bg-slate-50">
                <div class="text-xs font-bold text-slate-800">${escapeHTML(it.title)}</div>
                <div class="text-[11px] text-slate-500 mt-0.5">${escapeHTML(it.desc)}</div>
            </div>
        `).join('');
    } else {
        badge.classList.add('hidden');
        list.innerHTML = `<div class="p-6 text-center text-xs text-slate-400">No new notifications.</div>`;
    }
}