/**
 * Critical Alerts Banner component for the Doctor Portal.
 * Highlights Blood Group, Allergies, and Chronic Conditions prominently.
 * Always displays the Allergies field (showing "No known allergies" when empty).
 */
import { el } from '../ui.js';

/**
 * Normalize array-like text[] fields from Postgres.
 * @param {string[]|string|null|undefined} value
 * @returns {string[]}
 */
function toTagList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Render the sticky Critical Alerts Banner for a found patient.
 * @param {object} patient
 * @returns {HTMLElement}
 */
export function renderAlertBanner(patient) {
  const bloodGroup = patient?.blood_group ? String(patient.blood_group).trim() : 'Unknown';
  const allergies = toTagList(patient?.allergies);
  const conditions = toTagList(patient?.chronic_conditions);
  const hasAllergies = allergies.length > 0;

  return el(
    'section',
    {
      class: `alert-banner ${hasAllergies ? 'alert-banner--critical' : 'alert-banner--standard'}`,
      role: 'region',
      'aria-label': 'Critical medical alerts',
    },
    [
      el('div', { class: 'alert-banner-blood' }, [
        el('span', { class: 'alert-banner-label' }, 'Blood Group'),
        el('strong', { class: 'alert-banner-blood-value' }, bloodGroup),
      ]),

      el('div', { class: 'alert-banner-groups' }, [
        el('div', { class: 'alert-banner-group' }, [
          el('span', { class: 'alert-banner-label' }, 'Allergies'),
          el(
            'div',
            { class: 'alert-banner-badges' },
            hasAllergies
              ? allergies.map((item) => el('span', { class: 'badge alert-badge--allergy' }, item))
              : [el('span', { class: 'badge alert-badge--calm' }, 'No known allergies')]
          ),
        ]),

        el('div', { class: 'alert-banner-group' }, [
          el('span', { class: 'alert-banner-label' }, 'Chronic Conditions'),
          el(
            'div',
            { class: 'alert-banner-badges' },
            conditions.length > 0
              ? conditions.map((item) => el('span', { class: 'badge alert-badge--condition' }, item))
              : [el('span', { class: 'badge alert-badge--calm' }, 'None recorded')]
          ),
        ]),
      ]),
    ]
  );
}
