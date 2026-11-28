/**
 * Centralized Supabase database, RPC, and storage API layer for OneHealth ID.
 * All functions return `{ data, error }` consistently (with `error` as an Error or null).
 * No UI/DOM code belongs in this file.
 */
import { supabase } from './supabase.js';

const STORAGE_BUCKET = 'medical-reports';
const ONEHEALTH_ID_REGEX = /^[mf]-\d{6}$/;

/**
 * Convert any thrown value or Supabase error object into a standard Error.
 * @param {unknown} err
 * @param {string} fallbackMessage
 * @returns {Error}
 */
function toError(err, fallbackMessage) {
  if (err instanceof Error) return err;
  if (err && typeof err === 'object' && typeof err.message === 'string' && err.message.trim()) {
    return new Error(err.message);
  }
  return new Error(fallbackMessage);
}

/**
 * Normalize and validate a OneHealth patient ID (`m-XXXXXX` or `f-XXXXXX`).
 * @param {string} onehealthId
 * @returns {{ id: string|null, error: Error|null }}
 */
function validatePatientId(onehealthId) {
  const normalized = typeof onehealthId === 'string' ? onehealthId.trim().toLowerCase() : '';
  if (!ONEHEALTH_ID_REGEX.test(normalized)) {
    return {
      id: null,
      error: new Error('Invalid OneHealth ID. Expected format like m-132453 or f-234132.'),
    };
  }
  return { id: normalized, error: null };
}

/**
 * Parse an optional numeric value, returning null when blank.
 * @param {unknown} val
 * @returns {number|null}
 */
function toNullableNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

/**
 * Fetch a patient record by its OneHealth ID (`m-XXXXXX` or `f-XXXXXX`).
 * Normalizes whitespace/case and validates the ID format before querying.
 * @param {string} onehealthId
 * @returns {Promise<{ data: object|null, error: Error|null }>}
 */
export async function getPatientById(onehealthId) {
  const { id, error: idError } = validatePatientId(onehealthId);
  if (idError) return { data: null, error: idError };

  try {
    const { data, error } = await supabase
      .from('patients')
      .select('*')
      .eq('onehealth_id', id)
      .maybeSingle();

    if (error) return { data: null, error: toError(error, 'Failed to look up patient.') };
    if (!data) {
      return { data: null, error: new Error(`No patient found with OneHealth ID "${id}".`) };
    }
    return { data, error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to look up patient.') };
  }
}

/**
 * Fetch the patient record associated with the currently signed-in user.
 * @returns {Promise<{ data: object|null, error: Error|null }>}
 */
export async function getMyPatient() {
  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      return { data: null, error: toError(sessionError, 'Failed to verify active session.') };
    }
    const userId = sessionData?.session?.user?.id;
    if (!userId) {
      return { data: null, error: new Error('You must be signed in to view your patient record.') };
    }

    const { data, error } = await supabase
      .from('patients')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) return { data: null, error: toError(error, 'Failed to load your patient record.') };
    if (!data) {
      return { data: null, error: new Error('No patient record is linked to this account.') };
    }
    return { data, error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to load your patient record.') };
  }
}

/**
 * Fetch a patient's medical timeline events ordered newest first.
 * @param {string} onehealthId
 * @returns {Promise<{ data: object[]|null, error: Error|null }>}
 */
export async function getTimeline(onehealthId) {
  const { id, error: idError } = validatePatientId(onehealthId);
  if (idError) return { data: null, error: idError };

  try {
    const { data, error } = await supabase
      .from('medical_events')
      .select('*')
      .eq('patient_id', id)
      .order('event_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) return { data: null, error: toError(error, 'Failed to load medical timeline.') };
    return { data: data || [], error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to load medical timeline.') };
  }
}

/**
 * Fetch the patient's active prescription (with items and doctor_name) via RPC.
 * Returns `{ data: null, error: null }` when no active prescription exists.
 * @param {string} onehealthId
 * @returns {Promise<{ data: object|null, error: Error|null }>}
 */
export async function getActivePrescription(onehealthId) {
  const { id, error: idError } = validatePatientId(onehealthId);
  if (idError) return { data: null, error: idError };

  try {
    const { data, error } = await supabase.rpc('get_active_prescription', { p_id: id });
    if (error) {
      return { data: null, error: toError(error, 'Failed to load active prescription.') };
    }
    return { data: data ?? null, error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to load active prescription.') };
  }
}

/**
 * Create a new active prescription (auto-retiring any prior active one via DB trigger)
 * and insert its ordered medication items.
 * @param {string} onehealthId
 * @param {object} payload
 * @param {string} payload.diagnosis
 * @param {string} [payload.notes]
 * @param {Array<{
 *   medicine_name: string,
 *   dosage: string,
 *   schedule: string,
 *   when_to_take?: string,
 *   duration_days?: number|string,
 *   instructions?: string,
 *   sort_order?: number
 * }>} payload.items
 * @returns {Promise<{ data: object|null, error: Error|null }>}
 */
export async function createPrescription(onehealthId, { diagnosis, notes, items } = {}) {
  const { id, error: idError } = validatePatientId(onehealthId);
  if (idError) return { data: null, error: idError };

  if (!Array.isArray(items) || items.length === 0) {
    return {
      data: null,
      error: new Error('Please add at least one medication item to the prescription.'),
    };
  }

  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      return { data: null, error: toError(sessionError, 'Failed to verify active session.') };
    }
    const doctorId = sessionData?.session?.user?.id;
    if (!doctorId) {
      return { data: null, error: new Error('You must be signed in as a doctor to prescribe.') };
    }

    const { data: rx, error: rxError } = await supabase
      .from('prescriptions')
      .insert({
        patient_id: id,
        doctor_id: doctorId,
        diagnosis: diagnosis?.trim() || '',
        notes: notes?.trim() || null,
        status: 'active',
      })
      .select()
      .single();

    if (rxError) {
      return { data: null, error: toError(rxError, 'Failed to create prescription.') };
    }

    const itemRows = items.map((item, index) => ({
      prescription_id: rx.id,
      medicine_name: item.medicine_name?.trim() || '',
      dosage: item.dosage?.trim() || '',
      schedule: item.schedule?.trim() || '',
      when_to_take: item.when_to_take?.trim() || null,
      duration_days: toNullableNumber(item.duration_days),
      instructions: item.instructions?.trim() || null,
      sort_order: typeof item.sort_order === 'number' ? item.sort_order : index,
    }));

    const { data: insertedItems, error: itemsError } = await supabase
      .from('prescription_items')
      .insert(itemRows)
      .select();

    if (itemsError) {
      return {
        data: null,
        error: new Error(
          `Prescription (${rx.id}) was created, but saving its medication items failed: ${itemsError.message}`
        ),
      };
    }

    return { data: { ...rx, items: insertedItems || [] }, error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to create prescription.') };
  }
}

/**
 * Fetch a patient's lab results ordered chronologically (oldest first for trend charts).
 * @param {string} onehealthId
 * @returns {Promise<{ data: object[]|null, error: Error|null }>}
 */
export async function getLabResults(onehealthId) {
  const { id, error: idError } = validatePatientId(onehealthId);
  if (idError) return { data: null, error: idError };

  try {
    const { data, error } = await supabase
      .from('lab_results')
      .select('*')
      .eq('patient_id', id)
      .order('recorded_at', { ascending: true });

    if (error) return { data: null, error: toError(error, 'Failed to load lab results.') };
    return { data: data || [], error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to load lab results.') };
  }
}

/**
 * Fetch medical files (imaging, ECG, reports) for a patient, optionally filtered by type.
 * @param {string} onehealthId
 * @param {'xray'|'ultrasound'|'angiogram'|'ecg'|'other'} [fileType]
 * @returns {Promise<{ data: object[]|null, error: Error|null }>}
 */
export async function getFiles(onehealthId, fileType) {
  const { id, error: idError } = validatePatientId(onehealthId);
  if (idError) return { data: null, error: idError };

  try {
    let query = supabase
      .from('medical_files')
      .select('*')
      .eq('patient_id', id);

    if (fileType) {
      query = query.eq('file_type', fileType);
    }

    const { data, error } = await query.order('taken_at', { ascending: false });
    if (error) return { data: null, error: toError(error, 'Failed to load medical files.') };
    return { data: data || [], error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to load medical files.') };
  }
}

/**
 * Generate a 1-hour signed download URL for a file in the private `medical-reports` bucket.
 * @param {string} storagePath
 * @returns {Promise<{ data: string|null, error: Error|null }>}
 */
export async function getSignedUrl(storagePath) {
  const path = typeof storagePath === 'string' ? storagePath.trim() : '';
  if (!path) {
    return { data: null, error: new Error('Storage path is required to generate a signed URL.') };
  }

  try {
    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(path, 3600);

    if (error) return { data: null, error: toError(error, 'Failed to create signed file URL.') };
    if (!data?.signedUrl) {
      return { data: null, error: new Error('Signed URL was not returned by storage.') };
    }
    return { data: data.signedUrl, error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to create signed file URL.') };
  }
}

/**
 * Upload a medical file to `medical-reports/{onehealthId}/{timestamp}-{safeFilename}`
 * and record its metadata in `medical_files`.
 * @param {string} onehealthId
 * @param {File|Blob} file
 * @param {object} metadata
 * @param {'xray'|'ultrasound'|'angiogram'|'ecg'|'other'} metadata.file_type
 * @param {string} [metadata.title]
 * @param {string} [metadata.notes]
 * @param {string} [metadata.taken_at]
 * @returns {Promise<{ data: object|null, error: Error|null }>}
 */
export async function uploadFile(onehealthId, file, { file_type, title, notes, taken_at } = {}) {
  const { id, error: idError } = validatePatientId(onehealthId);
  if (idError) return { data: null, error: idError };

  if (!file) {
    return { data: null, error: new Error('Please choose a file to upload.') };
  }

  const rawName = typeof file.name === 'string' && file.name.trim() ? file.name.trim() : 'report';
  const safeFilename = rawName.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'report';
  const storagePath = `${id}/${Date.now()}-${safeFilename}`;

  try {
    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, file, {
        contentType: file.type || undefined,
        upsert: false,
      });

    if (uploadError) {
      return { data: null, error: toError(uploadError, 'Failed to upload file to storage.') };
    }

    const { data, error: insertError } = await supabase
      .from('medical_files')
      .insert({
        patient_id: id,
        file_type: file_type || 'other',
        title: title?.trim() || rawName,
        notes: notes?.trim() || null,
        storage_path: storagePath,
        mime_type: file.type || 'application/octet-stream',
        taken_at: taken_at || new Date().toISOString(),
      })
      .select()
      .single();

    if (insertError) {
      // Best-effort cleanup of orphaned storage object if metadata insert fails.
      await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]).catch(() => {});
      return {
        data: null,
        error: toError(insertError, 'File upload failed while saving metadata.'),
      };
    }

    return { data, error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to upload medical file.') };
  }
}

/**
 * Record a new lab or vitals result for a patient.
 * @param {string} onehealthId
 * @param {object} result
 * @param {'blood'|'vitals'} result.category
 * @param {string} result.test_name
 * @param {number|string} result.value
 * @param {string} [result.unit]
 * @param {number|string|null} [result.ref_low]
 * @param {number|string|null} [result.ref_high]
 * @param {string} [result.recorded_at]
 * @returns {Promise<{ data: object|null, error: Error|null }>}
 */
export async function addLabResult(
  onehealthId,
  { category, test_name, value, unit, ref_low, ref_high, recorded_at } = {}
) {
  const { id, error: idError } = validatePatientId(onehealthId);
  if (idError) return { data: null, error: idError };

  if (!category || !test_name?.trim() || value === null || value === undefined || value === '') {
    return {
      data: null,
      error: new Error('Category, test name, and result value are required.'),
    };
  }

  const trimmedVal = typeof value === 'string' ? value.trim() : value;
  const parsedVal =
    typeof trimmedVal === 'number'
      ? trimmedVal
      : !Number.isNaN(Number(trimmedVal))
        ? Number(trimmedVal)
        : trimmedVal;

  try {
    const { data, error } = await supabase
      .from('lab_results')
      .insert({
        patient_id: id,
        category,
        test_name: test_name.trim(),
        value: parsedVal,
        unit: unit?.trim() || null,
        ref_low: toNullableNumber(ref_low),
        ref_high: toNullableNumber(ref_high),
        recorded_at: recorded_at || new Date().toISOString(),
      })
      .select()
      .single();

    if (error) return { data: null, error: toError(error, 'Failed to save lab result.') };
    return { data, error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to save lab result.') };
  }
}

/**
 * Save numeric ECG waveform samples to `medical_files` (`file_type = 'ecg'`).
 * @param {string} onehealthId
 * @param {object} payload
 * @param {string} payload.title
 * @param {number[]} payload.samples - Array of voltage samples in mV.
 * @param {number} [payload.sampleRate=250] - Sampling frequency in Hz.
 * @param {string} [payload.notes]
 * @returns {Promise<{ data: object|null, error: Error|null }>}
 */
export async function addEcgData(onehealthId, { title, samples, sampleRate = 250, notes } = {}) {
  const { id, error: idError } = validatePatientId(onehealthId);
  if (idError) return { data: null, error: idError };

  if (!Array.isArray(samples) || samples.length === 0) {
    return { data: null, error: new Error('ECG data must include at least one sample.') };
  }

  const numericSamples = samples.map(Number);
  if (numericSamples.some((n) => !Number.isFinite(n))) {
    return { data: null, error: new Error('ECG samples must all be valid numbers.') };
  }

  const rate = Number(sampleRate);
  if (!Number.isFinite(rate) || rate <= 0) {
    return { data: null, error: new Error('ECG sample rate must be a positive number.') };
  }

  try {
    const { data, error } = await supabase
      .from('medical_files')
      .insert({
        patient_id: id,
        file_type: 'ecg',
        title: title?.trim() || 'ECG Recording',
        notes: notes?.trim() || null,
        storage_path: null,
        mime_type: 'application/json',
        ecg_data: numericSamples,
        ecg_sample_rate: rate,
        taken_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (error) return { data: null, error: toError(error, 'Failed to save ECG data.') };
    return { data, error: null };
  } catch (err) {
    return { data: null, error: toError(err, 'Failed to save ECG data.') };
  }
}
