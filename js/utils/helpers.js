export function formatPHP(val) {
    const num = Number(val) || 0;
    return '₱' + num.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatDate(dateStr) {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function toISODate(dateObj = new Date()) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

export function addDays(dateStr, days) {
    const d = dateStr ? new Date(dateStr) : new Date();
    d.setDate(d.getDate() + Number(days));
    return toISODate(d);
}

export function addMonths(dateStr, months) {
    const d = dateStr ? new Date(dateStr) : new Date();
    d.setMonth(d.getMonth() + Number(months));
    return toISODate(d);
}

export function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const colors = {
        success: 'bg-emerald-600 text-white border-emerald-500',
        error: 'bg-rose-600 text-white border-rose-500',
        warning: 'bg-amber-600 text-white border-amber-500',
        info: 'bg-slate-900 text-white border-slate-700'
    };
    const icons = {
        success: 'fa-circle-check',
        error: 'fa-circle-exclamation',
        warning: 'fa-triangle-exclamation',
        info: 'fa-circle-info'
    };

    const toast = document.createElement('div');
    toast.className = `pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-2xl shadow-xl border text-xs font-bold transition-all duration-300 ${colors[type] || colors.info}`;
    toast.innerHTML = `<i class="fa-solid ${icons[type] || icons.info} text-base"></i><span class="leading-snug">${escapeHTML(message)}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-6px)';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

export function showAuthAlert(msg) {
    const el = document.getElementById('auth-inline-alert');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
}

export function hideAuthAlert() {
    document.getElementById('auth-inline-alert')?.classList.add('hidden');
}

export function closeModal(id) {
    document.getElementById(id)?.classList.add('hidden');
}

export function openModal(id) {
    document.getElementById(id)?.classList.remove('hidden');
}

export function parseLoanMeta(loan) {
    const rawPurpose = loan.purpose || '';
    const meta = {
        cleanPurpose: rawPurpose,
        loanType: loan.loan_type || (Number(loan.term_months) === 0 ? 'balloon' : 'amortized'),
        frequency: loan.payment_frequency || 'monthly',
        applicantName: loan.full_name || '',
        phone: loan.phone || '',
        address: loan.address || '',
        occupation: loan.occupation || '',
        disbursement: loan.disbursement_method || 'Cash Pickup',
        interestEarned: Number(loan.interest_earned) || 0
    };

    if (rawPurpose.includes('||META||')) {
        const [clean, jsonPart] = rawPurpose.split('||META||');
        meta.cleanPurpose = clean.trim();
        try {
            Object.assign(meta, JSON.parse(jsonPart));
        } catch (err) {
            console.warn('[helpers:parseLoanMeta] Invalid metadata JSON:', err);
        }
    }
    return meta;
}

export function buildLoanPurposeWithMeta(cleanPurpose, metaObj) {
    return `${cleanPurpose.trim()} ||META||${JSON.stringify(metaObj)}`;
}

export function parseCashflowInterest(entry) {
    if (entry.interest_amount !== undefined && entry.interest_amount !== null) {
        return Number(entry.interest_amount) || 0;
    }
    const desc = entry.description || '';
    const match = desc.match(/\[Interest:\s*([0-9.]+)\]/i);
    return match ? Number(match[1]) || 0 : 0;
}

export function getCleanCashflowDesc(entry) {
    return (entry.description || '').replace(/\[Interest:\s*[0-9.]+\]/gi, '').trim();
}

export function getStatusBadge(status) {
    const s = (status || 'pending').toLowerCase();
    if (['active', 'approved', 'completed', 'released', 'paid'].includes(s)) {
        return `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-800 uppercase">${escapeHTML(s)}</span>`;
    }
    if (['rejected', 'cancelled', 'overdue'].includes(s)) {
        return `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-rose-100 text-rose-800 uppercase">${escapeHTML(s)}</span>`;
    }
    return `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-100 text-amber-800 uppercase">${escapeHTML(s)}</span>`;
}