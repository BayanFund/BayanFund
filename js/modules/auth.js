import { supabaseClient } from '../config/supabase.js';
import { state } from '../state/store.js';
import {
    closeModal,
    hideAuthAlert,
    openModal,
    showAuthAlert,
    showToast,
    toISODate
} from '../utils/helpers.js';
import { fetchAllPortalData } from '../services/dataService.js';
import { buildNotificationsFeed } from './notifications.js';
import { renderUserDashboard } from './borrower.js';
import {
    processAllInvestorAutoYields,
    processInvestorAutoYieldForUser,
    renderInvestorDashboard
} from './investor.js';
import { renderAdminDashboard } from './admin.js';

export async function initApp() {
    document.getElementById('footer-year').textContent = new Date().getFullYear();
    const cfDate = document.getElementById('cf-entry-date');
    if (cfDate) cfDate.value = toISODate(new Date());

    document.addEventListener('click', (e) => {
        const wrapper = document.getElementById('notif-wrapper');
        const dropdown = document.getElementById('notif-dropdown');
        if (wrapper && dropdown && !wrapper.contains(e.target)) {
            dropdown.classList.add('hidden');
        }
    });

    if (!supabaseClient) {
        showAuthAlert('Supabase URL and Anon Key are not configured yet in js/config/supabase.js.');
        return;
    }

    const { data: { session } } = await supabaseClient.auth.getSession();
    if (session && session.user) {
        await initializeAuthenticatedSession(session.user);
    }
}

export async function handleLogin(event) {
    event.preventDefault();
    hideAuthAlert();
    if (!supabaseClient) {
        showAuthAlert('Supabase credentials missing in js/config/supabase.js.');
        return;
    }

    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const btn = document.getElementById('login-submit-btn');

    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>Signing In...</span>';

    try {
        const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await initializeAuthenticatedSession(data.user);
        showToast('Signed in successfully!', 'success');
    } catch (err) {
        console.error('[auth:handleLogin]', err);
        showAuthAlert(err.message || 'Invalid email or password.');
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<span>Sign In</span> <i class="fa-solid fa-arrow-right"></i>';
    }
}

export async function logout() {
    if (supabaseClient) {
        await supabaseClient.auth.signOut();
    }
    state.currentUser = null;
    state.currentProfile = null;

    const navControls = document.getElementById('nav-user-controls');
    navControls.classList.add('hidden');
    navControls.classList.remove('flex');

    document.getElementById('user-dashboard').classList.add('hidden');
    document.getElementById('investor-dashboard').classList.add('hidden');
    document.getElementById('admin-dashboard').classList.add('hidden');
    document.getElementById('auth-screen').classList.remove('hidden');
    document.getElementById('login-form').reset();
    showToast('You have been signed out.', 'info');
}

export async function initializeAuthenticatedSession(user) {
    state.currentUser = user;
    await fetchAllPortalData();

    let profile = state.allProfiles.find(
        p => p.id === user.id || (p.email && user.email && p.email.toLowerCase() === user.email.toLowerCase())
    );
    if (!profile) {
        const fallbackName = (user.user_metadata && user.user_metadata.full_name) || user.email.split('@')[0];
        const newProf = {
            id: user.id,
            email: user.email,
            full_name: fallbackName,
            role: 'user',
            credit_score: 650,
            max_loan_limit: 10000,
            savings_balance: 0,
            invested_capital: 0
        };
        await supabaseClient.from('profiles').upsert([newProf]);
        state.allProfiles.push(newProf);
        profile = newProf;
    }
    state.currentProfile = profile;

    document.getElementById('auth-screen').classList.add('hidden');
    const navControls = document.getElementById('nav-user-controls');
    navControls.classList.remove('hidden');
    navControls.classList.add('flex');
    document.getElementById('nav-user-name').textContent = state.currentProfile.full_name || state.currentUser.email;
    document.getElementById('nav-user-role').textContent = (state.currentProfile.role || 'user').toUpperCase();

    document.getElementById('user-dashboard').classList.add('hidden');
    document.getElementById('investor-dashboard').classList.add('hidden');
    document.getElementById('admin-dashboard').classList.add('hidden');

    const role = (state.currentProfile.role || 'user').toLowerCase();
    if (role === 'admin') {
        document.getElementById('admin-dashboard').classList.remove('hidden');
        await processAllInvestorAutoYields(false);
        renderAdminDashboard();
    } else if (role === 'investor') {
        document.getElementById('investor-dashboard').classList.remove('hidden');
        await processInvestorAutoYieldForUser(state.currentProfile.id);
        renderInvestorDashboard();
    } else {
        document.getElementById('user-dashboard').classList.remove('hidden');
        renderUserDashboard();
    }

    buildNotificationsFeed();
}

export function openResetPasswordModal() {
    openModal('reset-password-modal');
}

export async function handlePasswordReset(event) {
    event.preventDefault();
    const pw1 = document.getElementById('rp-new-password').value;
    const pw2 = document.getElementById('rp-confirm-password').value;

    if (pw1 !== pw2) {
        showToast('Passwords do not match.', 'error');
        return;
    }

    const { error } = await supabaseClient.auth.updateUser({ password: pw1 });
    if (error) {
        console.error('[auth:handlePasswordReset]', error);
        showToast(`Password reset failed: ${error.message}`, 'error');
        return;
    }

    closeModal('reset-password-modal');
    event.target.reset();
    showToast('Your password has been updated!', 'success');
}