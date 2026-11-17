// ============================================================================
// KONFIGURASI KONEKSI SUPABASE
// ============================================================================

const SUPABASE_CONFIG = {
  url: 'https://jalxenkbmjadjivbctfw.supabase.co',
  anonKey: 'sb_publishable_GWlLLMgSvvLJoA2lou9VjQ_zRDxy_JN'
};

// Inisialisasi klien Supabase
const supabaseClient = window.supabase.createClient(
  SUPABASE_CONFIG.url,
  SUPABASE_CONFIG.anonKey
);