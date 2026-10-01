/**
 * lib/api.js
 * Axios instance pre-configured with the API base URL.
 * Admin requests automatically attach the Clerk Bearer token.
 */

import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

/**
 * Origin the API is served from, i.e. VITE_API_URL without the trailing /api.
 * Used to resolve relative asset paths such as /uploads/speakers/x.jpg.
 */
export const API_ORIGIN = (import.meta.env.VITE_API_URL || '/api').replace(/\/api\/?$/, '');

/**
 * Resolve a stored image path to a fully usable URL.
 * Absolute URLs (http/https/data:) are returned untouched, so existing
 * speaker records that hold an external URL keep working.
 */
export function assetUrl(value) {
  if (!value) return '';
  if (/^(https?:|data:|blob:)/i.test(value)) return value;
  return `${API_ORIGIN}${value.startsWith('/') ? '' : '/'}${value}`;
}

/**
 * Attach a Clerk JWT to admin API requests.
 * Call this once after signing in: setAuthToken(await getToken())
 */
export function setAuthToken(token) {
  if (token) {
    api.defaults.headers.common['Authorization'] = `Bearer ${token}`;
  } else {
    delete api.defaults.headers.common['Authorization'];
  }
}

// ─── Registration API ─────────────────────────────────────────────────────────

export const registrationApi = {
  submit: (data) => api.post('/registrations', data),
  getByRef: (ref) => api.get(`/registrations/${ref}`),
};

// ─── Payment API ──────────────────────────────────────────────────────────────

export const paymentApi = {
  initiate: (data) => api.post('/payments/initiate', data),
  poll: (paymentId) => api.get(`/payments/poll/${paymentId}`),

  /**
   * Read the balance behind an emailed pay link. The token is what authorises
   * this — references run in sequence, so it is the token, not the reference,
   * that stops anyone reading another delegate's record.
   */
  balanceByLink: (ref, token) =>
    api.get(`/payments/balance/${encodeURIComponent(ref)}`, { params: { t: token } }),

  /**
   * Start a payment from an emailed pay link. Omit `amount` to settle the whole
   * balance, or pass a smaller figure to pay an instalment — the server clamps
   * it to what is actually owed either way.
   */
  payByLink: (ref, { token, paymentMethod, amount, currency, phone }) =>
    api.post(`/payments/pay-link/${encodeURIComponent(ref)}`, {
      t: token, paymentMethod, amount, currency, phone,
    }),
  /**
   * Upload proof of a bank transfer. Paynow cannot take a direct transfer, so
   * the delegate sends the slip here and an admin confirms it by hand.
   * Nothing is credited by the upload itself.
   */
  uploadProof: ({ file, ref, paymentId }) => {
    const form = new FormData();
    form.append('proof', file);
    form.append('ref', ref);
    if (paymentId) form.append('paymentId', paymentId);
    // Let the browser set the multipart boundary.
    return api.post('/payments/proof', form, { headers: { 'Content-Type': undefined } });
  },
};

// ─── Admin API ────────────────────────────────────────────────────────────────

export const adminApi = {
  getStats: () => api.get('/admin/stats'),
  getRegistrations: (params) => api.get('/admin/registrations', { params }),
  getRegistration: (id) => api.get(`/admin/registrations/${id}`),
  updateStatus: (id, status) => api.patch(`/admin/registrations/${id}/status`, { registration_status: status }),
  getPayments: (params) => api.get('/admin/payments', { params }),
  // Accepts the same filter params as getRegistrations, so an export mirrors
  // whatever the admin has filtered down to on screen.
  exportCsv: (params) => api.get('/admin/export/csv', { params, responseType: 'blob' }),
  // ── Payments taken outside Paynow (bank transfers) ──
  // Recording or confirming one is what adds it to the revenue figures.
  recordPayment: (payload) => api.post('/admin/payments', payload),
  updatePayment: (id, payload) => api.patch(`/admin/payments/${id}`, payload),
  uploadPaymentProof: (file) => {
    const form = new FormData();
    form.append('proof', file);
    return api.post('/uploads/payment-proof', form, { headers: { 'Content-Type': undefined } });
  },

  getSettings: () => api.get('/admin/settings'),
  updateSettings: (settings) => api.patch('/admin/settings', settings),

  // ── PDF documents ──
  // Single records; the bulk reports take the same filter params as their list.
  registrationPdf: (id) => api.get(`/admin/registrations/${id}/pdf`, { responseType: 'blob' }),
  paymentPdf: (id) => api.get(`/admin/payments/${id}/pdf`, { responseType: 'blob' }),
  // `detailed: true` appends a full page per registrant after the listing.
  registrationsPdf: (params) => api.get('/admin/export/registrations/pdf', { params, responseType: 'blob' }),
  paymentsPdf: (params) => api.get('/admin/export/payments/pdf', { params, responseType: 'blob' }),

  // ── Email actions ──
  emailStatus: () => api.get('/email/status'),
  resendConfirmation: (id) => api.post(`/email/resend-confirmation/${id}`),
  resendPayment: (id) => api.post(`/email/resend-payment/${id}`),
  sendPaymentReminder: (id) => api.post(`/email/payment-reminder/${id}`),
  /**
   * Chase every outstanding balance in one run. Omit `registrantIds` for all
   * unpaid registrations. Resolves with a per-registrant result list, so a
   * partial run shows exactly who was reached.
   */
  sendBulkPaymentReminders: (registrantIds) =>
    api.post(
      '/email/payment-reminder/bulk',
      registrantIds ? { registrantIds } : {},
      // The server sends sequentially and spaces each message to stay inside
      // Resend's rate limit, so chasing fifty delegates takes well over the
      // 30s default. Timing out here would abandon a run that is still going.
      { timeout: 10 * 60 * 1000 }
    ),
};

export default api;
