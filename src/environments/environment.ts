/**
 * Where the app finds the SIS Infinity API.
 * '/api' works when the app and the API share a host (in development, proxy.conf.json forwards /api to localhost:3000).
 * Set a full URL such as 'https://erp.example.com/api' when the API runs elsewhere.
 */
export const environment = {
  apiUrl: '/api',
};
