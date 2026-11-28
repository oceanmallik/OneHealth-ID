/**
 * Authentication, profile lookup, and role-based routing for OneHealth ID.
 * Relies on Supabase Auth + Postgres RLS on the `profiles` table.
 */
import { supabase } from './supabase.js';
import { setLoading, toast, initThemeToggle } from './ui.js';

export const ROLE_PORTALS = Object.freeze({
  patient: '/patient.html',
  doctor: '/doctor.html',
  pharmacist: '/pharmacist.html',
  lab: '/lab.html',
});

/**
 * Resolve the portal URL for a given role.
 * @param {string|null|undefined} role
 * @returns {string}
 */
export function getPortalPath(role) {
  return ROLE_PORTALS[role] || '/index.html';
}

/**
 * Map Supabase auth error messages to concise, user-friendly text.
 * @param {Error|{ message?: string }} err
 * @returns {string}
 */
export function friendlyAuthError(err) {
  const msg = (err?.message || '').toLowerCase();
  if (msg.includes('invalid login credentials')) {
    return 'Incorrect email or password. Please try again.';
  }
  if (msg.includes('email not confirmed')) {
    return 'Please confirm your email address before logging in.';
  }
  if (msg.includes('user already registered') || msg.includes('already been registered')) {
    return 'An account with this email already exists. Try logging in instead.';
  }
  if (msg.includes('password should be at least')) {
    return 'Password must be at least 6 characters long.';
  }
  if (msg.includes('unable to validate email')) {
    return 'Please enter a valid email address.';
  }
  return err?.message || 'Authentication failed. Please try again.';
}

/**
 * Register a new user with role metadata.
 * A database trigger creates the matching `profiles` (and `patients`) row.
 * @param {string} email
 * @param {string} password
 * @param {object} metadata
 * @param {'patient'|'doctor'|'pharmacist'|'lab'} metadata.role
 * @param {string} metadata.full_name
 * @param {'m'|'f'} [metadata.sex]
 * @param {string} [metadata.date_of_birth]
 * @param {string} [metadata.phone]
 * @param {string} [metadata.blood_group]
 * @returns {Promise<{ user: object|null, session: object|null }>}
 */
export async function signUp(
  email,
  password,
  { role, full_name, sex, date_of_birth, phone, blood_group } = {}
) {
  const userData = {
    role,
    full_name: full_name?.trim() || '',
  };

  if (role === 'patient') {
    if (sex) userData.sex = sex;
    if (date_of_birth) userData.date_of_birth = date_of_birth;
    if (phone?.trim()) userData.phone = phone.trim();
    if (blood_group?.trim()) userData.blood_group = blood_group.trim();
  }

  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: { data: userData },
  });

  if (error) throw error;
  return data;
}

/**
 * Sign in an existing user with email and password.
 * @param {string} email
 * @param {string} password
 * @returns {Promise<{ user: object|null, session: object|null }>}
 */
export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });

  if (error) throw error;
  return data;
}

/**
 * Sign out the current user.
 * @returns {Promise<void>}
 */
export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

/**
 * Get the active Supabase session, or null if logged out.
 * @returns {Promise<object|null>}
 */
export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session || null;
}

/**
 * Read the signed-in user's row from the `profiles` table.
 * @returns {Promise<{ id: string, role: string, full_name: string }|null>}
 */
export async function getMyProfile() {
  const session = await getSession();
  if (!session?.user) return null;

  const { data, error } = await supabase
    .from('profiles')
    .select('id, role, full_name')
    .eq('id', session.user.id)
    .maybeSingle();

  if (error) throw error;
  return data || null;
}

/**
 * Guard a portal page by verifying an active session and matching role.
 * Redirects to /index.html if unauthenticated, or to the user's own portal if wrong role.
 * @param {'patient'|'doctor'|'pharmacist'|'lab'} allowedRole
 * @returns {Promise<{ id: string, role: string, full_name: string }|null>}
 */
export async function requireRole(allowedRole) {
  try {
    const session = await getSession();
    if (!session) {
      window.location.replace('/index.html');
      return null;
    }

    const profile = await getMyProfile();
    if (!profile?.role) {
      window.location.replace('/index.html');
      return null;
    }

    if (profile.role !== allowedRole) {
      window.location.replace(getPortalPath(profile.role));
      return null;
    }

    return profile;
  } catch (err) {
    console.error('Role verification failed:', err);
    window.location.replace('/index.html');
    return null;
  }
}

/**
 * Populate a portal shell's navbar user name, reveal main content, and wire Logout.
 * Keeps the 4 minimal portal shells free of duplicated auth/logout boilerplate.
 * @param {{ full_name?: string }} profile
 */
export function initPortalNav(profile) {
  initThemeToggle();
  const nameEl = document.getElementById('nav-user-name');
  if (nameEl) {
    nameEl.textContent = profile.full_name || 'Account';
  }

  const mainEl = document.getElementById('portal-main');
  if (mainEl) {
    mainEl.hidden = false;
  }

  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      setLoading(logoutBtn, true, 'Logging out...');
      try {
        await signOut();
        window.location.replace('/index.html');
      } catch (err) {
        toast(friendlyAuthError(err), 'error');
        setLoading(logoutBtn, false);
      }
    });
  }
}
