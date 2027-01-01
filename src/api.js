// Bütün HTTP API əlaqəsi seçilmiş oyun serverinə görə bu moduldan idarə olunur.
const API_URLS = {
  az1: String(import.meta.env.VITE_RP_API_AZ1_URL || 'https://br-bitter-resonance-bh56txdp-gameapi.compute.c-10.eu-central-1.aws.neon.tech').replace(/\/$/, ''),
  tr1: String(import.meta.env.VITE_RP_API_TR1_URL || 'https://br-snowy-mountain-bhzrf3ms-gameapi.compute.c-10.eu-central-1.aws.neon.tech').replace(/\/$/, '')
};
export const API_URL = API_URLS.az1;
// WebSocket real-time service is separate from Neon HTTP Functions.
const WS_BASE = String(import.meta.env.VITE_RP_WS_URL || 'wss://ws.azerplife.cc.cd/guest');
export const WS_URL = WS_BASE.endsWith('/') ? WS_BASE.slice(0, -1) : WS_BASE;
export const getApiUrl = () => API_URLS[getServer()];

const SERVER_KEY = 'azrp_selected_server';
export const getServer = () => (localStorage.getItem(SERVER_KEY) === 'tr1' ? 'tr1' : 'az1');
export const setServer = (id) => localStorage.setItem(SERVER_KEY, id === 'tr1' ? 'tr1' : 'az1');
const tokenKey = (server = getServer()) => 'azrp_account_token_' + server;
export const getToken = () => localStorage.getItem(tokenKey()) || '';
export const setToken = (token) => (token ? localStorage.setItem(tokenKey(), token) : localStorage.removeItem(tokenKey()));

let onUnauthorized = null;
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(path, options = {}) {
  const token = getToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  let response;
  try {
    response = await fetch(getApiUrl() + path, {
      ...options, signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'X-Game-Server': getServer(), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(options.headers || {}) }
    });
  } catch (error) {
    throw new Error(error.name === 'AbortError' ? 'Server cavab vermir. Bir az sonra yenidən yoxla.' : 'Serverlə əlaqə yoxdur. İnternetini yoxla.');
  } finally { clearTimeout(timer); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && token && onUnauthorized) onUnauthorized();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Server xətası: ' + response.status), { status: response.status, data });
  return data;
}
export const post = (path, body = {}) => api(path, { method: 'POST', body: JSON.stringify(body) });

/** İstifadəçi məlumatını HTML-ə yazmazdan əvvəl təmizləyir (XSS-ə qarşı). */
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
