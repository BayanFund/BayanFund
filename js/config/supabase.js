export const SUPABASE_URL = 'https://zzqjdrgtdkqgcxlzmysz.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_JA8-Kp5NxAL_71QtgwopHg_RYIDpj46';

export let supabaseClient = null;

if (SUPABASE_URL.startsWith('http') && SUPABASE_ANON_KEY !== 'YOUR_SUPABASE_ANON_KEY') {
    supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

// Isolated client para hindi ma-overwrite ang Admin session kapag gumagawa ng bagong member
export function createIsolatedClient() {
    return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
    });
}