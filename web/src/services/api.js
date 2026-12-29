import axios from 'axios';

export const API_BASE = (process.env.REACT_APP_API_URL || '').replace(/\/+$/, '');
if (!API_BASE || new URL(API_BASE).origin !== API_BASE) {
  throw new Error('Set REACT_APP_API_URL to the backend origin');
}

// Discard information cached by the pre-migration login page.
for (const key of ['parent', 'admin', 'therapist', 'shadowTeacher']) {
  const stored = localStorage.getItem(key);
  if (stored && /"password"\s*:/i.test(stored)) localStorage.removeItem(key);
}

export const getApiUrl = path => API_BASE + '/' + path.replace(/^\/+/, '');
axios.interceptors.request.use(config => {
  const token = sessionStorage.getItem('accessToken');
  if (token && new URL(config.url, window.location.href).origin === API_BASE) {
    config.headers.Authorization = 'Bearer ' + token;
  }
  return config;
});

axios.interceptors.response.use(undefined, error => {
  const config = error.config;
  const token = sessionStorage.getItem('accessToken');
  if (error.response?.status === 401 && token &&
      config?.headers?.Authorization === 'Bearer ' + token &&
      !config.url.startsWith(API_BASE + '/auth/')) {
    sessionStorage.removeItem('accessToken');
    localStorage.removeItem('isLoggedIn');
    window.dispatchEvent(new Event('userLogout'));
  }
  return Promise.reject(error);
});

export function startSession({ token }) {
  for (const key of ['parent','admin','shadowTeacher','therapist','userType','userRole']) {
    localStorage.removeItem(key);
  }
  sessionStorage.setItem('accessToken', token);
  localStorage.setItem('isLoggedIn', 'true');
}

// Old recordings may contain the development server's absolute origin.
export async function signedFile(reference) {
  const path = new URL(reference, API_BASE).pathname;
  if (!path.startsWith('/uploads/')) throw new Error('Invalid file path');
  return (await axios.get(API_BASE + path)).data.url;
}
