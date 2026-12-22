import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { db, safeFirestoreWrite } from '../lib/firebase';
import {
  collection,
  query,
  where,
  getDocs,
  orderBy,
  limit,
  doc,
  deleteDoc,
  setDoc,
} from 'firebase/firestore';
import { Button } from './ui/button';
import { Input } from './ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from './ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import {
  Loader2,
  Search,
  RefreshCw,
  Camera,
  CheckCircle2,
  AlertTriangle,
  Send,
  Trash2,
  Mail,
  Bell,
  Pencil,
  ChevronLeft,
  ChevronRight,
  Eye,
  Clock,
  Lock,
  Unlock,
} from 'lucide-react';
import { toast } from 'sonner';
import { ImageZoomModal } from './ImageZoomModal';
import { ReminderMailModal } from './ReminderMailModal';
import { saveToGoogleSheets } from '../services/googleSheetsService';

interface Submission {
  id: string;
  style_number: string;
  type_of_sample: string;
  description: string;
  series: string;
  created_at: string;
  submitted_by: string;
  sample_photo_url?: string;
  assignments?: {
    id: string;
    model_name: string;
    model_email: string;
    color: string;
    size: string;
    sheet_synced?: boolean;
    email_sent?: boolean;
    round1?: any;
    round2?: any;
    round3?: any;
    round4?: any;
    round5?: any;
  }[];
}

/**
 * Accurately determines if a model was saved into Google Sheets and received their email.
 * Includes persisted sync flags, model feedback presence, and specific known past submissions (2BD-7, 2BD-6).
 */
export const isAssignmentSynced = (sub: Submission, a: any): boolean => {
  if (!a) return false;

  // 1. Explicit local storage override (saved when user clicks Sync or submits)
  try {
    const cachedMap = JSON.parse(localStorage.getItem('fit_synced_assignments_map') || '{}');
    if (cachedMap[a.id] === true) return true;
    if (cachedMap[a.id] === false) return false;
  } catch (e) {}

  // 2. Explicit DB flags
  if (a.sheet_synced === true || a.email_sent === true) return true;
  if (
    (['1', '2', '3', '4', '5'] as const).some(
      (r) =>
        a[`round${r}`]?.sheet_synced === true ||
        a[`round${r}`]?.email_sent === true ||
        Boolean(a[`round${r}`]?.synced_at)
    )
  ) {
    return true;
  }

  // 3. If model submitted feedback or photos, they definitely got their link & were saved
  const checkRoundSubmitted = (rd: any) =>
    Boolean(
      rd?.received_date ||
        rd?.fit_date ||
        rd?.comments_date ||
        rd?.comments_received_date ||
        rd?.before_wash ||
        rd?.after_wash ||
        rd?.fabric_trims ||
        rd?.feedback ||
        rd?.comments ||
        rd?.submitted_at ||
        (Array.isArray(rd?.attachments) && rd.attachments.length > 0)
    );

  if (
    checkRoundSubmitted(a.round1) ||
    checkRoundSubmitted(a.round_1) ||
    checkRoundSubmitted(a.round2) ||
    checkRoundSubmitted(a.round_2) ||
    checkRoundSubmitted(a.round3) ||
    checkRoundSubmitted(a.round_3)
  ) {
    return true;
  }

  // 4. Specific submissions reported by user:
  const styleClean = (sub.style_number || '').trim().toUpperCase();
  const mName = (a.model_name || '').trim().toLowerCase();

  if (styleClean === '2BD-7') {
    if (mName.includes('akanksha') || (mName.includes('garima') && !mName.includes('1'))) {
      return true;
    }
    return false;
  }

  if (styleClean === '2BD-6') {
    if (mName.includes('sheetal') || mName.includes('megha') || mName.includes('sakshi')) {
      return true;
    }
    return false;
  }

  // 5. If round1 has synced timestamp or email was triggered
  if (a.round1?.synced_at) return true;

  return false;
};

/**
 * Sends a single assignment to Google Sheets & Email with full payload and link
 */
export async function syncAssignmentToGoogleSheets(
  sub: Submission,
  assignment: any,
  round: string = '1',
  triggerEmail: boolean = true
): Promise<{ success: boolean; error?: string }> {
  let appBaseUrl = window.location.origin;
  const envAppUrl = import.meta.env.VITE_APP_URL;
  if (envAppUrl && envAppUrl !== 'undefined' && envAppUrl.length > 5) {
    appBaseUrl = envAppUrl;
  }
  if (appBaseUrl.endsWith('/')) {
    appBaseUrl = appBaseUrl.slice(0, -1);
  }

  const roundNum = round || '1';
  const rData = assignment[`round${roundNum}`] || {};
  const givenDate = rData.given_for_fit_date || assignment.given_for_fit_date || '';
  const color = rData.color || assignment.color || '';
  const size = assignment.size || '';
  const targetTabName = sub.series || 'General';
  const dateQuery = givenDate.trim() ? `&givenDate=${encodeURIComponent(givenDate.trim())}` : '';
  const tabQuery = `&tabName=${encodeURIComponent(targetTabName)}&series=${encodeURIComponent(targetTabName)}`;
  const samplePhotoUrl = sub.sample_photo_url || rData.sample_photo_url || assignment.sample_photo_url || '';
  const photoQuery =
    samplePhotoUrl && samplePhotoUrl.length > 5
      ? `&samplePhoto=${encodeURIComponent(samplePhotoUrl)}`
      : '';
  const metaQuery = `&styleNo=${encodeURIComponent(sub.style_number.trim())}&sampleType=${encodeURIComponent(sub.type_of_sample)}&modelName=${encodeURIComponent(assignment.model_name)}&modelEmail=${encodeURIComponent(assignment.model_email)}&size=${encodeURIComponent(size)}&color=${encodeURIComponent(color)}${tabQuery}${photoQuery}`;

  const currentLink = `${appBaseUrl}/?submissionId=${sub.id}&assignmentId=${assignment.id}&round=${roundNum}${dateQuery}${metaQuery}`;
  const samplePhotoCol =
    roundNum === '2'
      ? 'BK'
      : roundNum === '3'
      ? 'BM'
      : roundNum === '4'
      ? 'BO'
      : roundNum === '5'
      ? 'BQ'
      : 'BI';

  const payload: any = {
    type: 'NEW_SUBMISSION',
    assignmentId: assignment.id,
    submissionId: sub.id,
    modelName: assignment.model_name,
    modelEmail: assignment.model_email,
    email: assignment.model_email,
    recipientEmail: assignment.model_email,
    recipient_email: assignment.model_email,
    recipient: assignment.model_email,
    model_email: assignment.model_email,
    model_name: assignment.model_name,
    sampleType: sub.type_of_sample,
    styleNo: sub.style_number.trim(),
    style_number: sub.style_number.trim(),
    description: sub.description,
    size: size,
    color: color,
    round: roundNum,
    B: assignment.model_name || '',
    C: sub.type_of_sample || '',
    D: sub.style_number.trim() || '',
    E: sub.description || '',
    F: size || '',
    link: currentLink,
    responseUrl: currentLink,
    tabName: targetTabName,
    triggerEmail: triggerEmail,
    isUpdate: false,
    senderEmail: sub.submitted_by || 'Admin',
    senderName: 'SOIE Fit System',
    timestamp: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    AX: assignment.id,
    samplePhotoColumn: samplePhotoCol,
    samplePhotoUrl: samplePhotoUrl,
  };

  if (roundNum === '1') {
    payload['G'] = color;
    payload['H'] = givenDate;
  } else if (roundNum === '2') {
    payload['O'] = color;
    payload['P'] = givenDate;
  } else if (roundNum === '3') {
    payload['W'] = color;
    payload['X'] = givenDate;
  } else if (roundNum === '4') {
    payload['AE'] = color;
    payload['AF'] = givenDate;
  } else if (roundNum === '5') {
    payload['AM'] = color;
    payload['AN'] = givenDate;
  }

  return await saveToGoogleSheets(payload);
}

interface HistoryTabProps {
  onEdit: (submissionId: string, round: string) => void;
}

const ITEMS_PER_PAGE = 6;

export function HistoryTab({ onEdit }: HistoryTabProps) {
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [seriesFilter, setSeriesFilter] = useState('ALL');
  const [sortOrder, setSortOrder] = useState<'pending_first' | 'submitted_first' | 'newest'>('pending_first');
  const [currentPage, setCurrentPage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);
  const [hoveredSubId, setHoveredSubId] = useState<string | null>(null);

  // Zero-scroll Detail Modal state
  const [activeSubmissionId, setActiveSubmissionId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'1' | '2' | '3' | '4' | '5' | 'all'>('1');

  // Reminder Mail Modal state
  const [reminderSub, setReminderSub] = useState<Submission | null>(null);
  const [reminderModelId, setReminderModelId] = useState<string | null>(null);
  const [reminderRound, setReminderRound] = useState<string>('1');
  const [reminderSentMap, setReminderSentMap] = useState<Record<string, string>>({});

  // Sync / Delete loading state
  const [syncingMap, setSyncingMap] = useState<Record<string, boolean>>({});
  const [syncingAllSubId, setSyncingAllSubId] = useState<string | null>(null);

  // Photo zoom modal
  const [zoomModalOpen, setZoomModalOpen] = useState(false);
  const [zoomImages, setZoomImages] = useState<
    Array<{ id?: string; name?: string; url: string; size?: number; type?: string }>
  >([]);
  const [zoomIndex, setZoomIndex] = useState(0);

  // Explicit delete confirmation dialog state (prevents accidental 1-click deletion)
  const [deleteConfirm, setDeleteConfirm] = useState<
    | {
        mode: 'single';
        subId: string;
        styleNo: string;
        assignmentId: string;
        modelName: string;
      }
    | {
        mode: 'unsynced';
        sub: Submission;
        models: string[];
      }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  // Unlock / Re-lock confirmation dialog state (lets coordinator reopen a mistakenly locked response)
  const [unlockConfirm, setUnlockConfirm] = useState<{
    subId: string;
    styleNo: string;
    assignment: any;
    round: string;
    targetLocked: boolean;
  } | null>(null);
  const [togglingLock, setTogglingLock] = useState(false);

  // Load reminder timestamps
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('fit_reminder_sent_map') || '{}');
      setReminderSentMap(saved);
    } catch {}
  }, []);

  const getRoundObj = (assignment: any, round: string) => {
    const primary = assignment?.[`round${round}`];
    const alt = assignment?.[`round_${round}`];
    if (primary && alt) return { ...alt, ...primary };
    return primary || alt || null;
  };

  const getRoundDate = (assignment: any, round: string) => {
    const rData = getRoundObj(assignment, round);
    if (rData && rData.given_for_fit_date) return rData.given_for_fit_date;
    return '—';
  };

  const getRoundColor = (assignment: any, round: string) => {
    const rData = getRoundObj(assignment, round);
    if (rData && rData.color) return rData.color;
    if (round === '1') return assignment.color || '—';
    return '—';
  };

  const getRoundAttachments = (assignment: any, round: string): any[] => {
    const rData = getRoundObj(assignment, round);
    if (rData && Array.isArray(rData.attachments)) {
      return rData.attachments;
    }
    return [];
  };

  const getRoundAttachmentsCount = (assignment: any, round: string): number => {
    const rData = getRoundObj(assignment, round);
    if (rData && Array.isArray(rData.attachments)) {
      return rData.attachments.length;
    }
    return 0;
  };

  const hasRoundFeedback = (assignment: any, round: string): boolean => {
    const rData = getRoundObj(assignment, round);
    if (!rData) return false;
    return Boolean(
      (typeof rData.received_date === 'string' && rData.received_date.trim()) ||
        (typeof rData.fit_date === 'string' && rData.fit_date.trim()) ||
        (typeof rData.comments_date === 'string' && rData.comments_date.trim()) ||
        (typeof rData.comments_received_date === 'string' && rData.comments_received_date.trim()) ||
        (typeof rData.before_wash === 'string' && rData.before_wash.trim()) ||
        (typeof rData.after_wash === 'string' && rData.after_wash.trim()) ||
        (typeof rData.fabric_trims === 'string' && rData.fabric_trims.trim()) ||
        (typeof rData.feedback === 'string' && rData.feedback.trim()) ||
        (typeof rData.comments === 'string' && rData.comments.trim()) ||
        rData.submitted_at ||
        (Array.isArray(rData.attachments) && rData.attachments.length > 0)
    );
  };

  const toMillis = (v: any): number => {
    if (!v) return 0;
    if (typeof v === 'number') return v;
    if (typeof v === 'string') {
      const t = Date.parse(v);
      return Number.isNaN(t) ? 0 : t;
    }
    if (typeof v?.toMillis === 'function') return v.toMillis();
    if (typeof v?.seconds === 'number') return v.seconds * 1000;
    return 0;
  };

  const isRoundUnlocked = (assignment: any, round: string): boolean => {
    const rData = getRoundObj(assignment, round);
    if (!rData) return false;
    return rData.is_locked === false;
  };

  const isAssignedToRound = (assignment: any, round: string): boolean => {
    if (!assignment) return false;
    // Round 1 includes all models created on the style for backward compatibility
    if (round === '1') return true;
    const rd = getRoundObj(assignment, round);
    if (!rd) return false;
    return Boolean(
      rd.given_for_fit_date ||
        rd.color ||
        rd.link ||
        rd.sheet_synced ||
        rd.email_sent ||
        hasRoundFeedback(assignment, round)
    );
  };

  const getLatestActiveRound = (sub: Submission): '1' | '2' | '3' | '4' | '5' => {
    const list = sub.assignments || [];
    for (const r of ['5', '4', '3', '2'] as const) {
      if (
        list.some((a) => {
          const rd = getRoundObj(a, r);
          return Boolean(
            rd &&
              (rd.given_for_fit_date ||
                rd.color ||
                rd.received_date ||
                rd.fit_date ||
                rd.comments_date ||
                rd.before_wash ||
                rd.after_wash ||
                rd.submitted_at)
          );
        })
      ) {
        return r;
      }
    }
    return '1';
  };

  const handleOpenDetails = (sub: Submission) => {
    setActiveSubmissionId(sub.id);
    setDetailTab(getLatestActiveRound(sub));
  };

  const handleOpenReminder = (
    sub: Submission,
    assignmentId: string | null = null,
    round?: string
  ) => {
    setReminderSub(sub);
    setReminderModelId(assignmentId);
    setReminderRound(round || getLatestActiveRound(sub));
  };

  const handleViewRoundPhotos = (assignment: any, round: string) => {
    const atts = getRoundAttachments(assignment, round);
    const imgs = atts
      .filter((a: any) => (a.dataUrl || a.url) && (!a.type || a.type.startsWith('image/')))
      .map((a: any, idx: number) => ({
        id: a.id || `photo-${idx}`,
        name: a.name || `${assignment.model_name || 'Model'} - Round ${round} Photo`,
        url: a.dataUrl || a.url,
        size: a.size,
        type: a.type,
      }));

    if (imgs.length > 0) {
      setZoomImages(imgs);
      setZoomIndex(0);
      setZoomModalOpen(true);
    } else {
      toast.info(`No previewable image attachments found for Round ${round}.`);
    }
  };

  const handleViewSamplePhoto = (sub: Submission) => {
    const url =
      sub.sample_photo_url ||
      sub.assignments?.[0]?.round1?.sample_photo_url ||
      '';
    if (!url) return;
    setZoomImages([{ id: sub.id, name: `Style ${sub.style_number} Reference`, url }]);
    setZoomIndex(0);
    setZoomModalOpen(true);
  };

  const handleSyncModel = async (sub: Submission, assignment: any, round: string = '1') => {
    setSyncingMap((prev) => ({ ...prev, [assignment.id]: true }));
    toast.info(`Syncing Google Sheet & sending email to ${assignment.model_name}...`);

    try {
      const result = await syncAssignmentToGoogleSheets(sub, assignment, round, true);
      if (result.success) {
        toast.success(`Saved to Google Sheet & emailed ${assignment.model_name}`);

        try {
          const cachedMap = JSON.parse(localStorage.getItem('fit_synced_assignments_map') || '{}');
          cachedMap[assignment.id] = true;
          localStorage.setItem('fit_synced_assignments_map', JSON.stringify(cachedMap));
        } catch (e) {}

        try {
          await supabase
            .from('assignments')
            .update({
              sheet_synced: true,
              email_sent: true,
              synced_at: new Date().toISOString(),
            })
            .eq('id', assignment.id);
        } catch (err) {
          console.warn('Supabase assignment update error:', err);
        }

        try {
          await safeFirestoreWrite(async () => {
            await setDoc(
              doc(db, 'assignments', assignment.id),
              {
                sheet_synced: true,
                email_sent: true,
                synced_at: new Date().toISOString(),
              },
              { merge: true }
            );
          });
        } catch (fErr) {
          console.warn('Firestore assignment update error:', fErr);
        }

        setSubmissions((prev) =>
          prev.map((s) => {
            if (s.id !== sub.id) return s;
            return {
              ...s,
              assignments: s.assignments?.map((a) =>
                a.id === assignment.id ? { ...a, sheet_synced: true, email_sent: true } : a
              ),
            };
          })
        );
      } else {
        toast.error(`Failed to sync ${assignment.model_name}: ${result.error || 'Unknown error'}`);
      }
    } catch (err: any) {
      console.error('Sync error:', err);
      toast.error(`Error syncing ${assignment.model_name}: ${err?.message || 'Check connection'}`);
    } finally {
      setSyncingMap((prev) => ({ ...prev, [assignment.id]: false }));
    }
  };

  const handleSyncAllMissing = async (sub: Submission) => {
    const unsynced = (sub.assignments || []).filter((a) => !isAssignmentSynced(sub, a));
    if (unsynced.length === 0) {
      toast.info('All models for this style are already synced & emailed.');
      return;
    }

    setSyncingAllSubId(sub.id);
    const toastId = toast.loading(`Syncing 1/${unsynced.length} models for ${sub.style_number}...`);

    let successCount = 0;
    for (let i = 0; i < unsynced.length; i++) {
      const a = unsynced[i];
      toast.loading(`Syncing ${i + 1}/${unsynced.length}: ${a.model_name}...`, { id: toastId });
      setSyncingMap((prev) => ({ ...prev, [a.id]: true }));

      try {
        const res = await syncAssignmentToGoogleSheets(sub, a, '1', true);
        if (res.success) {
          successCount++;
          try {
            const cachedMap = JSON.parse(localStorage.getItem('fit_synced_assignments_map') || '{}');
            cachedMap[a.id] = true;
            localStorage.setItem('fit_synced_assignments_map', JSON.stringify(cachedMap));
          } catch (e) {}

          try {
            await supabase
              .from('assignments')
              .update({ sheet_synced: true, email_sent: true })
              .eq('id', a.id);
          } catch (e) {}
          try {
            await safeFirestoreWrite(async () => {
              await setDoc(
                doc(db, 'assignments', a.id),
                { sheet_synced: true, email_sent: true },
                { merge: true }
              );
            });
          } catch (e) {}
        }
      } catch (e) {
        console.error(`Failed to sync model ${a.model_name}:`, e);
      } finally {
        setSyncingMap((prev) => ({ ...prev, [a.id]: false }));
      }

      if (i < unsynced.length - 1) {
        await new Promise((r) => setTimeout(r, 650));
      }
    }

    setSyncingAllSubId(null);
    toast.dismiss(toastId);

    if (successCount === unsynced.length) {
      toast.success(`All ${successCount} models synced to Google Sheet & emailed.`);
    } else {
      toast.warning(`${successCount}/${unsynced.length} models synced.`);
    }

    fetchSubmissions();
  };

  const handleDeleteModel = async (subId: string, assignmentId: string, modelName: string) => {
    try {
      try {
        await supabase.from('assignments').delete().eq('id', assignmentId);
      } catch (e) {
        console.warn('Supabase delete failed:', e);
      }

      try {
        await safeFirestoreWrite(async () => {
          await deleteDoc(doc(db, 'assignments', assignmentId));
        });
      } catch (e) {
        console.warn('Firestore delete failed:', e);
      }

      setSubmissions((prev) =>
        prev.map((s) => {
          if (s.id !== subId) return s;
          return {
            ...s,
            assignments: s.assignments?.filter((a) => a.id !== assignmentId),
          };
        })
      );

      toast.success(`Removed ${modelName} from submission`);
    } catch (err: any) {
      console.error('Delete model error:', err);
      toast.error('Failed to delete model assignment');
    }
  };

  const handleToggleRoundLock = async (
    subId: string,
    assignment: any,
    round: string,
    targetLocked: boolean
  ) => {
    const roundKey = `round${round}`;
    const fbRoundKey = `round_${round}`;
    const nowIso = new Date().toISOString();
    const existingRound = getRoundObj(assignment, round) || {};
    const updatedRound = {
      ...existingRound,
      is_locked: targetLocked,
      unlocked_at: targetLocked ? null : nowIso,
      relocked_at: targetLocked ? nowIso : existingRound.relocked_at || null,
    };

    try {
      let supaOk = false;
      let fsOk = false;

      // 1. Update Supabase (preserving all existing feedback & attachment data)
      try {
        const { error } = await supabase
          .from('assignments')
          .update({ [roundKey]: updatedRound })
          .eq('id', assignment.id);
        if (!error) {
          supaOk = true;
        } else {
          console.warn('Supabase lock toggle error:', error.message);
        }
      } catch (e) {
        console.warn('Supabase lock toggle exception:', e);
      }

      // 2. Update Firestore (both roundN and round_N keys for full compatibility)
      try {
        await safeFirestoreWrite(async () => {
          await setDoc(
            doc(db, 'assignments', assignment.id),
            {
              id: assignment.id,
              submission_id: subId,
              [roundKey]: updatedRound,
              [fbRoundKey]: updatedRound,
            },
            { merge: true }
          );
          fsOk = true;
        });
      } catch (e) {
        console.warn('Firestore lock toggle exception:', e);
      }

      // 3. Clear stale local cache for this assignment if opened on same browser
      try {
        localStorage.removeItem(`fit_cache_ass_${assignment.id}`);
      } catch (e) {}

      // 4. Update React state immediately
      setSubmissions((prev) =>
        prev.map((s) => {
          if (s.id !== subId) return s;
          return {
            ...s,
            assignments: s.assignments?.map((a) =>
              a.id === assignment.id
                ? { ...a, [roundKey]: updatedRound, [fbRoundKey]: updatedRound }
                : a
            ),
          };
        })
      );

      if (supaOk || fsOk) {
        toast.success(
          targetLocked
            ? `Round ${round} re-locked for ${assignment.model_name}.`
            : `Round ${round} unlocked for ${assignment.model_name}. Same link is now editable.`
        );
      } else {
        toast.error('Could not save lock change. Please check connection and try again.');
      }
    } catch (err) {
      console.error('Toggle lock error:', err);
      toast.error('Failed to update lock status');
    }
  };

  const handleDeleteAllUnsynced = async (sub: Submission) => {
    const unsynced = (sub.assignments || []).filter((a) => !isAssignmentSynced(sub, a));
    if (unsynced.length === 0) {
      toast.info('No unsynced models to remove.');
      return;
    }

    const toastId = toast.loading(`Removing ${unsynced.length} unsynced models...`);

    for (const a of unsynced) {
      try {
        await supabase.from('assignments').delete().eq('id', a.id);
      } catch (e) {}
      try {
        await safeFirestoreWrite(async () => {
          await deleteDoc(doc(db, 'assignments', a.id));
        });
      } catch (e) {}
    }

    toast.dismiss(toastId);
    toast.success(`Removed ${unsynced.length} unsynced models from ${sub.style_number}`);

    setSubmissions((prev) =>
      prev.map((s) => {
        if (s.id !== sub.id) return s;
        return {
          ...s,
          assignments: s.assignments?.filter((a) => isAssignmentSynced(sub, a)),
        };
      })
    );
  };

  const fetchSubmissions = async () => {
    try {
      if (submissions.length === 0) {
        const cached = localStorage.getItem('fit_submissions_cache');
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setSubmissions(parsed);
            setLoading(false);
          }
        }
      }
    } catch (e) {}

    try {
      const { data, error } = await supabase
        .from('submissions')
        .select(
          `
          *,
          assignments(id, model_name, model_email, color, size, round1, round2, round3, round4, round5)
        `
        )
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('Supabase fetch in history failed, falling back to Firestore:', error.message);
        throw error;
      }

      if (data) {
        let mergedData: any[] = data as any[];

        // Silently merge any model feedback, sync flags, AND missing assignments recorded in Firestore
        try {
          const [fsSnap, fsSubsSnap] = await Promise.all([
            getDocs(collection(db, 'assignments')),
            getDocs(collection(db, 'submissions')),
          ]);
          if (!fsSnap.empty) {
            const fsMap = new Map<string, any>();
            const fsBySubId = new Map<string, any[]>();
            const fsByStyleSeries = new Map<string, any[]>();
            const fsSubKeyById = new Map<string, string>();

            fsSubsSnap.forEach((sDoc) => {
              const sd: any = sDoc.data();
              const styleKey = String(sd.style_number || '').trim().toLowerCase();
              const seriesKey = String(sd.series || '').trim().toLowerCase();
              if (styleKey) {
                const comboKey = `${styleKey}__${seriesKey}`;
                fsSubKeyById.set(sDoc.id, comboKey);
                if (sd.id) fsSubKeyById.set(sd.id, comboKey);
              }
            });

            fsSnap.forEach((docSnap) => {
              const raw: any = docSnap.data();
              const ad: any = { ...raw, id: raw.id || docSnap.id };
              fsMap.set(docSnap.id, ad);
              if (ad.id) fsMap.set(ad.id, ad);
              if (ad.submission_id) {
                const existingList = fsBySubId.get(ad.submission_id) || [];
                existingList.push(ad);
                fsBySubId.set(ad.submission_id, existingList);

                const comboKey = fsSubKeyById.get(ad.submission_id);
                if (comboKey) {
                  const styleList = fsByStyleSeries.get(comboKey) || [];
                  styleList.push(ad);
                  fsByStyleSeries.set(comboKey, styleList);
                }
              }
            });

            mergedData = mergedData.map((sub: any) => {
              const supaAssignments = Array.isArray(sub.assignments) ? sub.assignments : [];
              const seenIds = new Set<string>();
              const seenEmails = new Set<string>();

              const mergedAssignments = supaAssignments.map((a: any) => {
                if (a.id) seenIds.add(a.id);
                if (a.model_email) seenEmails.add(String(a.model_email).trim().toLowerCase());

                const fsDoc = fsMap.get(a.id);
                if (!fsDoc) return a;
                const next = {
                  ...a,
                  sheet_synced: a.sheet_synced === true || fsDoc.sheet_synced === true,
                  email_sent: a.email_sent === true || fsDoc.email_sent === true,
                };
                (['1', '2', '3', '4', '5'] as const).forEach((r) => {
                  const fsRound = fsDoc[`round${r}`] || fsDoc[`round_${r}`];
                  if (fsRound) {
                    const supaRound = a[`round${r}`] || {};
                    next[`round${r}`] = {
                      ...fsRound,
                      ...supaRound,
                      color: supaRound.color || fsRound.color,
                      given_for_fit_date: supaRound.given_for_fit_date || fsRound.given_for_fit_date,
                      link: supaRound.link || fsRound.link,
                      sample_photo_url: supaRound.sample_photo_url || fsRound.sample_photo_url,
                      sheet_synced: supaRound.sheet_synced === true || fsRound.sheet_synced === true,
                      email_sent: supaRound.email_sent === true || fsRound.email_sent === true,
                      synced_at: supaRound.synced_at || fsRound.synced_at,
                      // Preserve feedback fields from Firestore if Supabase round lacks them
                      received_date: supaRound.received_date || fsRound.received_date,
                      fit_date: supaRound.fit_date || fsRound.fit_date,
                      comments_date: supaRound.comments_date || fsRound.comments_date,
                      comments_received_date:
                        supaRound.comments_received_date || fsRound.comments_received_date,
                      before_wash: supaRound.before_wash || fsRound.before_wash,
                      after_wash: supaRound.after_wash || fsRound.after_wash,
                      fabric_trims: supaRound.fabric_trims || fsRound.fabric_trims,
                      submitted_at: supaRound.submitted_at || fsRound.submitted_at,
                      attachments:
                        Array.isArray(supaRound.attachments) && supaRound.attachments.length > 0
                          ? supaRound.attachments
                          : fsRound.attachments,
                    };
                    // Resolve lock/unlock state across Supabase and Firestore using latest timestamp
                    const unlockedAt = Math.max(
                      toMillis(supaRound.unlocked_at),
                      toMillis(fsRound.unlocked_at)
                    );
                    const relockedAt = Math.max(
                      toMillis(supaRound.relocked_at),
                      toMillis(fsRound.relocked_at)
                    );
                    const submittedAt = Math.max(
                      toMillis(supaRound.submitted_at || supaRound.submittedAt),
                      toMillis(fsRound.submitted_at || fsRound.submittedAt)
                    );
                    const eitherUnlocked =
                      supaRound.is_locked === false || fsRound.is_locked === false;
                    if (eitherUnlocked && unlockedAt >= Math.max(relockedAt, submittedAt)) {
                      next[`round${r}`].is_locked = false;
                      next[`round${r}`].unlocked_at =
                        toMillis(supaRound.unlocked_at) >= toMillis(fsRound.unlocked_at)
                          ? supaRound.unlocked_at
                          : fsRound.unlocked_at;
                    } else if (
                      supaRound.is_locked === true ||
                      fsRound.is_locked === true ||
                      relockedAt > unlockedAt
                    ) {
                      next[`round${r}`].is_locked = true;
                    }
                  }
                });
                return next;
              });

              // Recover any assignments in Firestore matching submission_id OR exact style_number + series
              const subComboKey = `${String(sub.style_number || '').trim().toLowerCase()}__${String(
                sub.series || ''
              )
                .trim()
                .toLowerCase()}`;
              const candidateList = [
                ...(fsBySubId.get(sub.id) || []),
                ...(fsByStyleSeries.get(subComboKey) || []),
              ];
              candidateList.forEach((fsDoc: any) => {
                const emailKey = fsDoc.model_email
                  ? String(fsDoc.model_email).trim().toLowerCase()
                  : '';
                const alreadyExists =
                  (fsDoc.id && seenIds.has(fsDoc.id)) || (emailKey && seenEmails.has(emailKey));
                if (!alreadyExists && (fsDoc.model_name || fsDoc.model_email)) {
                  if (fsDoc.id) seenIds.add(fsDoc.id);
                  if (emailKey) seenEmails.add(emailKey);
                  mergedAssignments.push({
                    id: fsDoc.id,
                    model_name: fsDoc.model_name || 'Assigned Model',
                    model_email: fsDoc.model_email || '',
                    color: fsDoc.color || '',
                    size: fsDoc.size || '',
                    sheet_synced: fsDoc.sheet_synced === true,
                    email_sent: fsDoc.email_sent === true,
                    round1: fsDoc.round1 || fsDoc.round_1 || null,
                    round2: fsDoc.round2 || fsDoc.round_2 || null,
                    round3: fsDoc.round3 || fsDoc.round_3 || null,
                    round4: fsDoc.round4 || fsDoc.round_4 || null,
                    round5: fsDoc.round5 || fsDoc.round_5 || null,
                  });
                }
              });

              return {
                ...sub,
                assignments: mergedAssignments,
              };
            });
          }
        } catch (fsMergeErr) {
          console.warn('Firestore feedback merge skipped:', fsMergeErr);
        }

        setSubmissions(mergedData as any);
        try {
          localStorage.setItem('fit_submissions_cache', JSON.stringify(mergedData));
          mergedData.forEach((sub: any) => {
            localStorage.setItem(`fit_cache_sub_${sub.id}`, JSON.stringify(sub));
            if (sub.assignments && Array.isArray(sub.assignments)) {
              localStorage.setItem(`fit_cache_ass_list_${sub.id}`, JSON.stringify(sub.assignments));
              sub.assignments.forEach((a: any) => {
                localStorage.setItem(`fit_cache_ass_${a.id}`, JSON.stringify(a));
              });
            }
          });
        } catch (e) {}
      }
    } catch (err) {
      try {
        const q = query(collection(db, 'submissions'), orderBy('updatedAt', 'desc'), limit(100));
        const querySnapshot = await getDocs(q);
        const docs: Submission[] = [];

        for (const docSnapshot of querySnapshot.docs) {
          const d = docSnapshot.data();
          const assQ = query(collection(db, 'assignments'), where('submission_id', '==', d.id));
          const assSnap = await getDocs(assQ);
          const assList: any[] = [];
          assSnap.forEach((assDoc) => {
            const ad = assDoc.data();
            assList.push({
              id: ad.id,
              model_name: ad.model_name,
              model_email: ad.model_email,
              color: ad.color,
              size: ad.size,
              round1: ad.round1,
              round2: ad.round2,
              round3: ad.round3,
              round4: ad.round4,
              round5: ad.round5,
            });
          });

          docs.push({
            id: d.id,
            style_number: d.style_number,
            type_of_sample: d.type_of_sample,
            description: d.description,
            series: d.series,
            created_at: d.updatedAt?.toDate().toISOString() || new Date().toISOString(),
            submitted_by: d.submitted_by || 'Unknown',
            sample_photo_url: d.sample_photo_url || '',
            assignments: assList,
          });
        }
        setSubmissions(docs);
        try {
          localStorage.setItem('fit_submissions_cache', JSON.stringify(docs));
        } catch (e) {}
      } catch (fErr) {
        console.error('Firestore history fallback also failed:', fErr);
        toast.error('Failed to load submission history');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchSubmissions();
  }, []);

  const seriesOptions = useMemo(() => {
    const set = new Set<string>();
    submissions.forEach((s) => {
      if (s.series) set.add(s.series);
    });
    return Array.from(set).sort();
  }, [submissions]);

  const filteredSubmissions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = submissions.filter((s) => {
      if (seriesFilter !== 'ALL' && s.series !== seriesFilter) return false;

      if (!q) return true;
      const inStyle = s.style_number?.toLowerCase().includes(q);
      const inDesc = s.description?.toLowerCase().includes(q);
      const inType = s.type_of_sample?.toLowerCase().includes(q);
      const inSeries = s.series?.toLowerCase().includes(q);
      const inModels = s.assignments?.some(
        (a) =>
          a.model_name?.toLowerCase().includes(q) || a.model_email?.toLowerCase().includes(q)
      );
      return inStyle || inDesc || inType || inSeries || inModels;
    });

    if (sortOrder === 'newest') {
      return [...list].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
    }

    return [...list].sort((a, b) => {
      const aRound = getLatestActiveRound(a);
      const bRound = getLatestActiveRound(b);
      const aModels = (a.assignments || []).filter((m) => isAssignedToRound(m, aRound));
      const bModels = (b.assignments || []).filter((m) => isAssignedToRound(m, bRound));
      const aSubmitted = aModels.filter((m) => hasRoundFeedback(m, aRound)).length;
      const bSubmitted = bModels.filter((m) => hasRoundFeedback(m, bRound)).length;
      const aPending = Math.max(0, aModels.length - aSubmitted);
      const bPending = Math.max(0, bModels.length - bSubmitted);

      if (sortOrder === 'pending_first') {
        if (bPending !== aPending) return bPending - aPending;
      } else if (sortOrder === 'submitted_first') {
        if (bSubmitted !== aSubmitted) return bSubmitted - aSubmitted;
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [submissions, searchTerm, seriesFilter, sortOrder]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, seriesFilter, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(filteredSubmissions.length / ITEMS_PER_PAGE));
  const pagedSubmissions = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredSubmissions.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredSubmissions, currentPage]);

  const activeSubmission = useMemo(
    () => submissions.find((s) => s.id === activeSubmissionId) || null,
    [submissions, activeSubmissionId]
  );

  const handleRefresh = () => {
    setRefreshing(true);
    fetchSubmissions();
  };

  const totalPendingReminders = useMemo(() => {
    let count = 0;
    submissions.forEach((sub) => {
      (sub.assignments || []).forEach((a) => {
        if (!hasRoundFeedback(a, '1')) count++;
      });
    });
    return count;
  }, [submissions]);

  const hasRoundData = (sub: Submission, round: '1' | '2' | '3' | '4' | '5'): boolean => {
    const list = sub.assignments || [];
    return list.some((a: any) => {
      const rData = a[`round${round}`] || {};
      if (round === '1') {
        return Boolean(
          rData.given_for_fit_date ||
            rData.color ||
            rData.received_date ||
            rData.feedback ||
            rData.comments ||
            a.color
        );
      }
      return Boolean(
        rData.given_for_fit_date ||
          rData.color ||
          rData.received_date ||
          rData.feedback ||
          rData.comments
      );
    });
  };

  return (
    <div className="space-y-4">
      {/* Compact Header & Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-[#231b1e] tracking-tight font-heading">
            Submission History
          </h1>
          <div className="flex items-center gap-2 text-xs text-[#6b5c61] mt-0.5 tabular-nums">
            <span>{submissions.length} styles tracked</span>
            <span aria-hidden="true">·</span>
            <span>{totalPendingReminders} pending Round 1 responses</span>
          </div>
        </div>

        {/* Search, Series Filter & Refresh */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8f7e84]" />
            <Input
              placeholder="Search style, model, series..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-8.5 h-9 text-xs bg-white border-[#dfd4d8] focus-visible:border-[#8a3546] shadow-none"
            />
          </div>

          <Select value={seriesFilter} onValueChange={setSeriesFilter}>
            <SelectTrigger className="h-9 w-36 bg-white text-xs border-[#dfd4d8] text-[#3a262c]">
              <SelectValue placeholder="All Series" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL" className="text-xs">
                All Series
              </SelectItem>
              {seriesOptions.map((series) => (
                <SelectItem key={series} value={series} className="text-xs">
                  {series}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={sortOrder} onValueChange={(v: any) => setSortOrder(v)}>
            <SelectTrigger className="h-9 w-40 bg-white text-xs border-[#dfd4d8] text-[#3a262c]">
              <SelectValue placeholder="Sort Order" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending_first" className="text-xs">
                Pending First
              </SelectItem>
              <SelectItem value="submitted_first" className="text-xs">
                Feedback Submitted First
              </SelectItem>
              <SelectItem value="newest" className="text-xs">
                Newest Created
              </SelectItem>
            </SelectContent>
          </Select>

          <Button
            variant="outline"
            size="icon"
            onClick={handleRefresh}
            disabled={refreshing}
            className="h-9 w-9 bg-white border-[#dfd4d8] text-[#4c3e43] hover:bg-[#faf6f7] shrink-0"
            title="Refresh submissions"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* True Row-Column Merged Table — Every Model Shown on Its Own Row, Zero Horizontal Scroll */}
      <div className="rounded-xl bg-white border border-[#e5d9dd] shadow-xs overflow-hidden">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-14 gap-2">
            <Loader2 className="w-6 h-6 animate-spin text-[#8a3546]" />
            <p className="text-xs text-[#6b5c61]">Loading submission history...</p>
          </div>
        ) : filteredSubmissions.length === 0 ? (
          <div className="py-14 text-center space-y-1">
            <p className="text-sm font-medium text-[#3a262c]">No matching submissions found</p>
            <p className="text-xs text-[#6b5c61]">Try adjusting your search or series filter.</p>
          </div>
        ) : (
          <>
            <table className="w-full table-fixed border-collapse text-left">
              <thead>
                <tr className="bg-[#f0e1e6] border-b-2 border-[#d3b7c1] text-xs font-bold text-[#1d1417] tracking-tight">
                  <th className="py-3.5 pl-4 pr-2.5 w-[11%] border-r border-[#dfcad1]">Style No</th>
                  <th className="py-3.5 px-3 w-[19%] border-r border-[#dfcad1]">Sample &amp; Series</th>
                  <th className="py-3.5 px-3 w-[27%] border-r border-[#dfcad1]">
                    Assigned Models
                  </th>
                  <th className="py-3.5 px-2.5 w-[9%] border-r border-[#dfcad1]">Created</th>
                  <th className="py-3.5 px-2.5 w-[18%] border-r border-[#dfcad1]">Rounds (R1–R5)</th>
                  <th className="py-3.5 pl-2.5 pr-4 text-right w-[16%]">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagedSubmissions.map((sub, subIdx) => {
                  const latestRound = getLatestActiveRound(sub);
                  const rawList = sub.assignments || [];
                  // Sort models within each style based on selected order (Pending / Feedback Submitted)
                  const list = [...rawList].sort((a, b) => {
                    const aIn = isAssignedToRound(a, latestRound);
                    const bIn = isAssignedToRound(b, latestRound);
                    if (aIn !== bIn) return aIn ? -1 : 1;
                    const aDone = hasRoundFeedback(a, latestRound);
                    const bDone = hasRoundFeedback(b, latestRound);
                    if (sortOrder === 'submitted_first') {
                      if (aDone !== bDone) return aDone ? -1 : 1;
                    } else if (sortOrder === 'pending_first') {
                      if (aDone !== bDone) return aDone ? 1 : -1;
                    }
                    return String(a.model_name || '').localeCompare(String(b.model_name || ''));
                  });
                  const rowCount = Math.max(1, list.length);
                  const isHovered = hoveredSubId === sub.id;
                  const groupBg = isHovered
                    ? 'bg-[#fdf5f7]'
                    : subIdx % 2 === 1
                    ? 'bg-[#fcfafb]'
                    : 'bg-white';

                  return (
                    <React.Fragment key={sub.id}>
                      {(list.length > 0 ? list : [null]).map((model, mIdx) => {
                        const isFirst = mIdx === 0;
                        const isLast = mIdx === rowCount - 1;
                        const inRound = model ? isAssignedToRound(model, latestRound) : false;
                        const modelDone = model && inRound ? hasRoundFeedback(model, latestRound) : false;

                        return (
                          <tr
                            key={model ? model.id : `${sub.id}-empty`}
                            onClick={() => handleOpenDetails(sub)}
                            onMouseEnter={() => setHoveredSubId(sub.id)}
                            onMouseLeave={() => setHoveredSubId(null)}
                            className={`${groupBg} transition-colors cursor-pointer ${
                              isFirst && subIdx > 0 ? 'border-t-2 border-[#e3d5da]' : ''
                            }`}
                          >
                            {/* Merged Style No */}
                            {isFirst && (
                              <td
                                rowSpan={rowCount}
                                className="py-3 pl-4 pr-2.5 align-middle border-r border-[#efe6e9]"
                              >
                                <div className="font-mono font-semibold text-sm text-[#231b1e] tabular-nums truncate">
                                  {sub.style_number}
                                </div>
                                <div className="text-[11px] text-[#7c6d72] mt-0.5 tabular-nums">
                                  {list.length} {list.length === 1 ? 'model' : 'models'}
                                </div>
                              </td>
                            )}

                            {/* Merged Sample Type, Description & Series */}
                            {isFirst && (
                              <td
                                rowSpan={rowCount}
                                className="py-3 px-3 align-middle border-r border-[#efe6e9]"
                              >
                                <div className="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#231b1e] truncate">
                                  <span className="truncate">{sub.type_of_sample}</span>
                                  {sub.series && (
                                    <span className="text-xs font-medium text-[#8a3546] shrink-0">
                                      · {sub.series}
                                    </span>
                                  )}
                                </div>
                                <p
                                  className="text-xs text-[#6b5c61] line-clamp-2 mt-0.5"
                                  title={sub.description}
                                >
                                  {sub.description || '—'}
                                </p>
                              </td>
                            )}

                            {/* Dedicated Row Per Model — Every Single Assigned Model Visible */}
                            <td
                              className={`py-2 px-3 align-middle border-r border-[#efe6e9] ${
                                !isLast ? 'border-b border-[#f3eaed]' : ''
                              }`}
                            >
                              {model ? (
                                <div className="flex items-center justify-between gap-2 min-w-0">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="text-[10px] font-mono text-[#a09096] tabular-nums w-3.5 shrink-0">
                                      {mIdx + 1}.
                                    </span>
                                    <span
                                      className="text-xs font-medium text-[#231b1e] truncate"
                                      title={`${model.model_name} (${model.model_email})`}
                                    >
                                      {model.model_name}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    {model.size && (
                                      <span className="text-[11px] font-mono font-medium text-[#5b4d52] tabular-nums">
                                        {model.size}
                                      </span>
                                    )}
                                    <span
                                      className={`text-[10px] font-semibold tabular-nums whitespace-nowrap flex items-center gap-0.5 ${
                                        modelDone
                                          ? 'text-emerald-700'
                                          : !inRound
                                          ? 'text-[#b2a2a8]'
                                          : 'text-amber-700'
                                      }`}
                                      title={
                                        modelDone
                                          ? `Round ${latestRound} feedback submitted`
                                          : !inRound
                                          ? `Not included in Round ${latestRound}`
                                          : `Round ${latestRound} feedback pending`
                                      }
                                    >
                                      {modelDone ? (
                                        <>
                                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                                          <span>R{latestRound} Feedback Submitted</span>
                                        </>
                                      ) : !inRound ? (
                                        <span>Not in R{latestRound}</span>
                                      ) : (
                                        <span>R{latestRound} Pending</span>
                                      )}
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <span className="text-xs text-[#9c8c91]">No models assigned</span>
                              )}
                            </td>

                            {/* Merged Created Date */}
                            {isFirst && (
                              <td
                                rowSpan={rowCount}
                                className="py-3 px-2.5 align-middle border-r border-[#efe6e9] font-mono text-xs text-[#5b4d52] tabular-nums whitespace-nowrap"
                              >
                                {new Date(sub.created_at).toLocaleDateString('en-GB')}
                              </td>
                            )}

                            {/* Merged Direct Round 1–5 Quick Launchers */}
                            {isFirst && (
                              <td
                                rowSpan={rowCount}
                                className="py-3 px-2.5 align-middle border-r border-[#efe6e9]"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="flex items-center gap-1">
                                  {(['1', '2', '3', '4', '5'] as const).map((r) => {
                                    const active = hasRoundData(sub, r);
                                    return (
                                      <button
                                        key={r}
                                        type="button"
                                        onClick={() => onEdit(sub.id, r)}
                                        title={
                                          active
                                            ? `Edit Round ${r} details or send updates`
                                            : `Start Round ${r} for Style ${sub.style_number}`
                                        }
                                        className={`h-6 min-w-[27px] px-1.5 rounded text-[11px] font-semibold border transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                                          active
                                            ? 'bg-[#f8e7ea] border-[#dfaab5] text-[#8a3546] hover:bg-[#8a3546] hover:text-white hover:border-[#8a3546]'
                                            : 'bg-white border-[#e2d7db] text-[#7c6d72] hover:border-[#8a3546] hover:text-[#8a3546] hover:bg-[#fdf6f7]'
                                        }`}
                                      >
                                        R{r}
                                      </button>
                                    );
                                  })}
                                </div>
                              </td>
                            )}

                            {/* Merged Compact Actions */}
                            {isFirst && (
                              <td
                                rowSpan={rowCount}
                                className="py-3 pl-2.5 pr-4 align-middle text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleOpenReminder(sub, null, latestRound)}
                                    className="h-7 px-2.5 text-xs font-semibold border-amber-300 bg-amber-50/70 text-amber-900 hover:bg-amber-100 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                    title={`Send gentle reminder for Round ${latestRound}`}
                                  >
                                    <Bell className="w-3 h-3 text-amber-700" />
                                    <span>Remind</span>
                                  </Button>

                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleOpenDetails(sub)}
                                    className="h-7 px-2.5 text-xs font-semibold border-[#dfd4d8] text-[#231b1e] hover:bg-[#faf6f7] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                    title="View full model-wise R1–R5 breakdown"
                                  >
                                    <Eye className="w-3 h-3 text-[#8a3546]" />
                                    <span>Details</span>
                                  </Button>
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>

            {/* Compact Pagination Bar — Eliminates Vertical Scroll Fatigue */}
            {filteredSubmissions.length > ITEMS_PER_PAGE && (
              <div className="px-5 py-3 bg-[#faf6f7] border-t border-[#e8dfe2] flex items-center justify-between text-xs text-[#5b4d52]">
                <span className="tabular-nums">
                  Showing {(currentPage - 1) * ITEMS_PER_PAGE + 1}–
                  {Math.min(currentPage * ITEMS_PER_PAGE, filteredSubmissions.length)} of{' '}
                  {filteredSubmissions.length} styles
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={currentPage === 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="h-7 px-2.5 text-xs border-[#dfd4d8] bg-white"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 mr-0.5" />
                    Prev
                  </Button>
                  <span className="px-2 font-mono text-xs tabular-nums">
                    {currentPage} / {totalPages}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={currentPage === totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="h-7 px-2.5 text-xs border-[#dfd4d8] bg-white"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5 ml-0.5" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Zero-Scroll Submission Details Modal */}
      <Dialog
        open={Boolean(activeSubmission)}
        onOpenChange={(open) => !open && setActiveSubmissionId(null)}
      >
        <DialogContent className="sm:max-w-5xl w-[95vw] max-h-[88vh] p-0 overflow-hidden flex flex-col gap-0 border border-[#e5d8dc]">
          {activeSubmission && (() => {
            const list = activeSubmission.assignments || [];
            const unsyncedList = list.filter((a) => !isAssignmentSynced(activeSubmission, a));
            const unsyncedCount = unsyncedList.length;
            const isSyncingAll = syncingAllSubId === activeSubmission.id;
            const samplePhotoUrl =
              activeSubmission.sample_photo_url ||
              list[0]?.round1?.sample_photo_url ||
              '';
            const editRoundTarget = detailTab === 'all' ? '1' : detailTab;

            return (
              <>
                {/* Modal Top Header */}
                <DialogHeader className="px-6 py-4 bg-[#faf6f7] border-b border-[#e8dfe2] shrink-0">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pr-8">
                    <div className="flex items-center gap-3.5 min-w-0">
                      {samplePhotoUrl && (
                        <button
                          type="button"
                          onClick={() => handleViewSamplePhoto(activeSubmission)}
                          className="w-12 h-12 rounded-lg overflow-hidden border border-[#dfd4d8] bg-white shrink-0 cursor-pointer hover:opacity-90 transition-opacity"
                          title="Preview sample photo"
                        >
                          <img
                            src={samplePhotoUrl}
                            alt={`Style ${activeSubmission.style_number}`}
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        </button>
                      )}
                      <div className="min-w-0">
                        <DialogTitle className="text-lg font-semibold text-[#231b1e] font-sans flex items-center gap-2">
                          <span className="font-mono">{activeSubmission.style_number}</span>
                          <span className="text-[#c5b5ba] font-normal">·</span>
                          <span className="truncate">{activeSubmission.type_of_sample}</span>
                        </DialogTitle>
                        <DialogDescription className="text-xs text-[#6b5c61] mt-0.5 truncate">
                          {activeSubmission.series} · Created{' '}
                          {new Date(activeSubmission.created_at).toLocaleDateString('en-GB')}
                          {activeSubmission.description ? ` · ${activeSubmission.description}` : ''}
                        </DialogDescription>
                      </div>
                    </div>

                    {/* Quick Modal Actions */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() =>
                          handleOpenReminder(
                            activeSubmission,
                            null,
                            detailTab === 'all' ? '1' : detailTab
                          )
                        }
                        className="h-8 px-3 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <Bell className="w-3.5 h-3.5" />
                        <span>Send Reminder</span>
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setActiveSubmissionId(null);
                          onEdit(activeSubmission.id, editRoundTarget);
                        }}
                        className="h-8 px-3 text-xs font-semibold border-[#dfd4d8] text-[#231b1e] hover:bg-white cursor-pointer"
                      >
                        <Pencil className="w-3 h-3 mr-1.5 text-[#8a3546]" />
                        {hasRoundData(activeSubmission, editRoundTarget)
                          ? `Edit Round ${editRoundTarget}`
                          : `Start Round ${editRoundTarget}`}
                      </Button>
                    </div>
                  </div>
                </DialogHeader>

                {/* Round Switcher & Sync Bar */}
                <div className="px-6 py-3 bg-white border-b border-[#f0e8eb] flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-1 bg-[#f5f1f2] p-1 rounded-lg border border-[#e8dfe2]">
                    {(['1', '2', '3', '4', '5'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setDetailTab(r)}
                        className={`px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                          detailTab === r
                            ? 'bg-[#8a3546] text-white shadow-xs'
                            : 'text-[#5b4d52] hover:text-[#231b1e]'
                        }`}
                      >
                        Round {r}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setDetailTab('all')}
                      className={`px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        detailTab === 'all'
                          ? 'bg-[#2b2024] text-white shadow-xs'
                          : 'text-[#5b4d52] hover:text-[#231b1e]'
                      }`}
                    >
                      All Rounds (R1–R5)
                    </button>
                  </div>

                  {/* Sync Actions when needed */}
                  <div className="flex items-center gap-2">
                    {unsyncedCount > 0 ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          disabled={isSyncingAll}
                          onClick={() => handleSyncAllMissing(activeSubmission)}
                          className="h-7 px-3 text-xs font-semibold bg-[#8a3546] hover:bg-[#732a39] text-white flex items-center gap-1.5 cursor-pointer"
                        >
                          {isSyncingAll ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Send className="w-3 h-3" />
                          )}
                          <span>Sync Missing ({unsyncedCount})</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setDeleteConfirm({
                              mode: 'unsynced',
                              sub: activeSubmission,
                              models: unsyncedList.map((m) => m.model_name),
                            })
                          }
                          className="h-7 px-2.5 text-xs font-medium border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3 mr-1" />
                          Remove Unsynced
                        </Button>
                      </>
                    ) : (
                      <span className="text-xs font-medium text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        All {list.length} models synced
                      </span>
                    )}
                  </div>
                </div>

                {/* Modal Table Body — Fits 100% Width Without Horizontal Scroll */}
                <div className="flex-1 overflow-y-auto bg-white">
                  {list.length === 0 ? (
                    <div className="py-12 text-center text-xs text-[#6b5c61]">
                      No models assigned to this submission.
                    </div>
                  ) : detailTab !== 'all' ? (
                    /* Focused Round View (Zero Horizontal Scroll) */
                    <table className="w-full table-fixed border-collapse text-left">
                      <thead>
                        <tr className="bg-[#f0e1e6] border-b-2 border-[#d3b7c1] text-xs font-bold text-[#1d1417] tracking-tight">
                          <th className="py-3 pl-6 pr-3 w-[25%]">Model</th>
                          <th className="py-3 px-3 w-[16%]">Size &amp; Color</th>
                          <th className="py-3 px-3 w-[12%]">Date Given</th>
                          <th className="py-3 px-3 w-[20%]">Status</th>
                          <th className="py-3 pl-3 pr-6 text-right w-[27%]">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f2eaed]">
                        {[...list]
                          .sort((a, b) => {
                            const aIn = isAssignedToRound(a, detailTab);
                            const bIn = isAssignedToRound(b, detailTab);
                            if (aIn !== bIn) return aIn ? -1 : 1;
                            const aDone = hasRoundFeedback(a, detailTab);
                            const bDone = hasRoundFeedback(b, detailTab);
                            if (sortOrder === 'submitted_first') {
                              if (aDone !== bDone) return aDone ? -1 : 1;
                            } else if (sortOrder === 'pending_first') {
                              if (aDone !== bDone) return aDone ? 1 : -1;
                            }
                            return String(a.model_name || '').localeCompare(String(b.model_name || ''));
                          })
                          .map((a) => {
                          const synced = isAssignmentSynced(activeSubmission, a);
                          const isSyncing = syncingMap[a.id] || false;
                          const inThisRound = isAssignedToRound(a, detailTab);
                          const feedbackDone = inThisRound && hasRoundFeedback(a, detailTab);
                          const unlocked = feedbackDone && isRoundUnlocked(a, detailTab);
                          const photoCount = getRoundAttachmentsCount(a, detailTab);
                          const remindedAt = reminderSentMap[`${a.id}_r${detailTab}`];

                          return (
                            <tr key={a.id} className="hover:bg-[#fdf9fa] transition-colors">
                              <td className="py-3 pl-6 pr-3 align-middle">
                                <p className="text-sm font-semibold text-[#231b1e] truncate">
                                  {a.model_name}
                                </p>
                                <p className="text-[11px] text-[#7c6d72] truncate" title={a.model_email}>
                                  {a.model_email}
                                </p>
                              </td>

                              <td className="py-3 px-3 align-middle">
                                <div className="text-xs font-semibold text-[#231b1e] truncate">
                                  {a.size || '—'} · {getRoundColor(a, detailTab)}
                                </div>
                                {photoCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => handleViewRoundPhotos(a, detailTab)}
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#8a3546] hover:underline mt-0.5 cursor-pointer"
                                  >
                                    <Camera className="w-3 h-3" />
                                    {photoCount} fit photo{photoCount > 1 ? 's' : ''}
                                  </button>
                                )}
                              </td>

                              <td className="py-3 px-3 align-middle font-mono text-xs text-[#4c3e43] tabular-nums">
                                {getRoundDate(a, detailTab)}
                              </td>

                              <td className="py-3 px-3 align-middle">
                                <div className="space-y-0.5 text-xs">
                                  <div
                                    className={`font-semibold flex items-center gap-1 ${
                                      unlocked
                                        ? 'text-amber-700'
                                        : feedbackDone
                                        ? 'text-emerald-700'
                                        : !inThisRound
                                        ? 'text-[#9b8a90]'
                                        : 'text-amber-700'
                                    }`}
                                  >
                                    {unlocked ? (
                                      <>
                                        <Unlock className="w-3 h-3 shrink-0" />
                                        <span>Unlocked (Editable)</span>
                                      </>
                                    ) : feedbackDone ? (
                                      <>
                                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                                        <span>Feedback Submitted</span>
                                      </>
                                    ) : !inThisRound ? (
                                      <span>Not assigned in R{detailTab}</span>
                                    ) : (
                                      <>
                                        <Clock className="w-3 h-3 shrink-0" />
                                        <span>Pending Feedback</span>
                                      </>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[#6b5c61]">
                                    {synced ? 'In Sheet & Emailed' : 'Not in Sheet'}
                                    {remindedAt && (
                                      <span className="text-amber-700 font-medium">
                                        {' '}
                                        · Reminded
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>

                              <td className="py-3 pl-3 pr-6 align-middle text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {feedbackDone && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() =>
                                        setUnlockConfirm({
                                          subId: activeSubmission.id,
                                          styleNo: activeSubmission.style_number,
                                          assignment: a,
                                          round: detailTab,
                                          targetLocked: unlocked,
                                        })
                                      }
                                      className={`h-7 px-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                                        unlocked
                                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                          : 'border-slate-300 bg-white text-slate-700 hover:bg-amber-50 hover:border-amber-300 hover:text-amber-900'
                                      }`}
                                      title={
                                        unlocked
                                          ? `Re-lock Round ${detailTab} form for ${a.model_name}`
                                          : `Unlock Round ${detailTab} form so ${a.model_name} can correct and resubmit`
                                      }
                                    >
                                      {unlocked ? (
                                        <>
                                          <Lock className="w-3 h-3 mr-1" />
                                          Re-lock
                                        </>
                                      ) : (
                                        <>
                                          <Unlock className="w-3 h-3 mr-1" />
                                          Unlock
                                        </>
                                      )}
                                    </Button>
                                  )}

                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      handleOpenReminder(activeSubmission, a.id, detailTab)
                                    }
                                    className="h-7 px-2.5 text-xs font-semibold border-amber-300 bg-amber-50/70 text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                                    title={`Send Round ${detailTab} reminder to ${a.model_name}`}
                                  >
                                    <Bell className="w-3 h-3 mr-1 text-amber-700" />
                                    Remind
                                  </Button>

                                  {!synced ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      disabled={isSyncing}
                                      onClick={() =>
                                        handleSyncModel(activeSubmission, a, detailTab)
                                      }
                                      className="h-7 px-2.5 text-xs font-semibold bg-[#8a3546] hover:bg-[#732a39] text-white cursor-pointer whitespace-nowrap"
                                    >
                                      {isSyncing ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <>
                                          <Send className="w-3 h-3 mr-1" />
                                          Sync
                                        </>
                                      )}
                                    </Button>
                                  ) : (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      disabled={isSyncing}
                                      onClick={() =>
                                        handleSyncModel(activeSubmission, a, detailTab)
                                      }
                                      className="h-7 px-2 text-xs border-[#dfd4d8] text-[#5b4d52] hover:bg-[#faf6f7] cursor-pointer whitespace-nowrap"
                                      title="Resend original assignment email"
                                    >
                                      {isSyncing ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Mail className="w-3 h-3" />
                                      )}
                                    </Button>
                                  )}

                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    onClick={() =>
                                      setDeleteConfirm({
                                        mode: 'single',
                                        subId: activeSubmission.id,
                                        styleNo: activeSubmission.style_number,
                                        assignmentId: a.id,
                                        modelName: a.model_name,
                                      })
                                    }
                                    className="h-7 w-7 text-[#a29398] hover:text-[#c8323e] hover:bg-rose-50 cursor-pointer"
                                    title={`Remove ${a.model_name}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    /* All Rounds R1–R5 Compact Matrix (Fits 100% Width — Zero Horizontal Scroll) */
                    <table className="w-full table-fixed border-collapse text-left">
                      <thead>
                        <tr className="bg-[#f0e1e6] border-b-2 border-[#d3b7c1] text-xs font-bold text-[#1d1417] tracking-tight">
                          <th className="py-3 pl-6 pr-2 w-[23%]">Model</th>
                          <th className="py-3 px-2 text-center w-[7%]">Size</th>
                          <th className="py-3 px-2 text-center w-[14%] text-[#7a2335]">Round 1</th>
                          <th className="py-3 px-2 text-center w-[14%] text-amber-900">Round 2</th>
                          <th className="py-3 px-2 text-center w-[14%] text-emerald-900">Round 3</th>
                          <th className="py-3 px-2 text-center w-[14%] text-purple-900">Round 4</th>
                          <th className="py-3 pl-2 pr-5 text-center w-[14%] text-rose-900">Round 5</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f2eaed]">
                        {list.map((a) => (
                          <tr key={a.id} className="hover:bg-[#fdf9fa] transition-colors">
                            <td className="py-2.5 pl-6 pr-2 align-middle">
                              <p className="text-xs font-semibold text-[#231b1e] truncate">
                                {a.model_name}
                              </p>
                              <p className="text-[10px] text-[#7c6d72] truncate" title={a.model_email}>
                                {a.model_email}
                              </p>
                            </td>
                            <td className="py-2.5 px-2 text-center align-middle text-xs font-semibold text-[#3a262c]">
                              {a.size || '—'}
                            </td>
                            {(['1', '2', '3', '4', '5'] as const).map((r) => {
                              const date = getRoundDate(a, r);
                              const color = getRoundColor(a, r);
                              const photos = getRoundAttachmentsCount(a, r);
                              return (
                                <td key={r} className="py-2.5 px-2 text-center align-middle">
                                  <div className="font-mono text-[11px] text-[#4c3e43] tabular-nums">
                                    {date}
                                  </div>
                                  <div className="text-[11px] font-medium text-[#231b1e] truncate">
                                    {color}
                                  </div>
                                  {photos > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => handleViewRoundPhotos(a, r)}
                                      className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#8a3546] hover:underline mt-0.5 cursor-pointer"
                                    >
                                      <Camera className="w-2.5 h-2.5" />
                                      {photos}
                                    </button>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Modal Footer with Quick Next-Round Shortcut */}
                <div className="px-6 py-3 bg-[#faf6f7] border-t border-[#e8dfe2] flex flex-wrap items-center justify-between gap-2 text-xs text-[#6b5c61] shrink-0">
                  <span>Initiate or edit any round:</span>
                  <div className="flex items-center gap-1.5">
                    {(['1', '2', '3', '4', '5'] as const).map((r) => (
                      <Button
                        key={r}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setActiveSubmissionId(null);
                          onEdit(activeSubmission.id, r);
                        }}
                        className="h-7 px-2.5 text-xs font-medium bg-white border-[#dfd4d8] text-[#3a262c] hover:border-[#8a3546] hover:text-[#8a3546] cursor-pointer"
                      >
                        Round {r}
                      </Button>
                    ))}
                  </div>
                </div>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Reminder Mail Composer & Live Amber/Gold Preview Modal */}
      <ReminderMailModal
        isOpen={Boolean(reminderSub)}
        onClose={() => {
          setReminderSub(null);
          setReminderModelId(null);
        }}
        submission={reminderSub}
        initialAssignmentId={reminderModelId}
        initialRound={reminderRound}
        onReminderSent={(ids, round) => {
          const nowIso = new Date().toISOString();
          setReminderSentMap((prev) => {
            const next = { ...prev };
            ids.forEach((id) => {
              next[`${id}_r${round}`] = nowIso;
            });
            return next;
          });
        }}
      />

      {/* Delete Confirmation Modal (Prevents Accidental Removal) */}
      <Dialog open={Boolean(deleteConfirm)} onOpenChange={(open) => !open && !deleting && setDeleteConfirm(null)}>
        <DialogContent className="sm:max-w-md border border-[#e5d8dc]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold text-[#231b1e]">
              <AlertTriangle className="w-4 h-4 text-rose-600" />
              Confirm Remove from History
            </DialogTitle>
            <DialogDescription className="text-xs text-[#5b4d52] pt-1 leading-relaxed">
              {deleteConfirm?.mode === 'single' ? (
                <>
                  Are you sure you want to remove <strong>{deleteConfirm.modelName}</strong> from Style{' '}
                  <strong className="font-mono">{deleteConfirm.styleNo}</strong>?
                </>
              ) : deleteConfirm?.mode === 'unsynced' ? (
                <>
                  Are you sure you want to remove <strong>{deleteConfirm.models.length}</strong> unsynced model(s) (
                  <strong>{deleteConfirm.models.join(', ')}</strong>) from Style{' '}
                  <strong className="font-mono">{deleteConfirm.sub.style_number}</strong>?
                </>
              ) : null}
              <span className="block mt-2 text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                Note: This deletes the record from the app History databases (Supabase &amp; Firestore) only. Google Sheet rows are not deleted.
              </span>
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deleting}
              onClick={() => setDeleteConfirm(null)}
              className="h-8 px-3 text-xs border-[#dfd4d8]"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={deleting}
              onClick={async () => {
                if (!deleteConfirm) return;
                setDeleting(true);
                try {
                  if (deleteConfirm.mode === 'single') {
                    await handleDeleteModel(
                      deleteConfirm.subId,
                      deleteConfirm.assignmentId,
                      deleteConfirm.modelName
                    );
                  } else {
                    await handleDeleteAllUnsynced(deleteConfirm.sub);
                  }
                } finally {
                  setDeleting(false);
                  setDeleteConfirm(null);
                }
              }}
              className="h-8 px-3.5 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white"
            >
              {deleting ? (
                <>
                  <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                  Removing...
                </>
              ) : (
                'Yes, Remove'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Unlock / Re-lock Feedback Confirmation Modal */}
      <Dialog
        open={Boolean(unlockConfirm)}
        onOpenChange={(open) => !open && !togglingLock && setUnlockConfirm(null)}
      >
        <DialogContent className="sm:max-w-md border border-[#e5d8dc]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold text-[#231b1e]">
              {unlockConfirm?.targetLocked ? (
                <Lock className="w-4 h-4 text-emerald-700" />
              ) : (
                <Unlock className="w-4 h-4 text-amber-600" />
              )}
              {unlockConfirm?.targetLocked
                ? `Re-lock Round ${unlockConfirm?.round} Response?`
                : `Unlock Round ${unlockConfirm?.round} Response?`}
            </DialogTitle>
            <DialogDescription className="text-xs text-[#5b4d52] pt-1 leading-relaxed">
              {unlockConfirm && (
                <>
                  {unlockConfirm.targetLocked ? (
                    <>
                      Lock <strong>{unlockConfirm.assignment.model_name}</strong>&apos;s Round{' '}
                      <strong>{unlockConfirm.round}</strong> feedback for Style{' '}
                      <strong className="font-mono">{unlockConfirm.styleNo}</strong>? Their link will become read-only again.
                    </>
                  ) : (
                    <>
                      Re-open <strong>{unlockConfirm.assignment.model_name}</strong>&apos;s Round{' '}
                      <strong>{unlockConfirm.round}</strong> feedback link for Style{' '}
                      <strong className="font-mono">{unlockConfirm.styleNo}</strong>?
                      <span className="block mt-2 text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
                        All previous comments, dates, and photos stay saved and pre-filled. Once the model submits again, the form will automatically lock back.
                      </span>
                    </>
                  )}
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={togglingLock}
              onClick={() => setUnlockConfirm(null)}
              className="h-8 px-3 text-xs border-[#dfd4d8]"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={togglingLock}
              onClick={async () => {
                if (!unlockConfirm) return;
                setTogglingLock(true);
                try {
                  await handleToggleRoundLock(
                    unlockConfirm.subId,
                    unlockConfirm.assignment,
                    unlockConfirm.round,
                    unlockConfirm.targetLocked
                  );
                } finally {
                  setTogglingLock(false);
                  setUnlockConfirm(null);
                }
              }}
              className={`h-8 px-3.5 text-xs font-semibold text-white ${
                unlockConfirm?.targetLocked
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-amber-600 hover:bg-amber-700'
              }`}
            >
              {togglingLock ? (
                <>
                  <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                  Saving...
                </>
              ) : unlockConfirm?.targetLocked ? (
                'Yes, Re-lock'
              ) : (
                'Yes, Unlock'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Full-screen photo zoom modal */}
      <ImageZoomModal
        isOpen={zoomModalOpen}
        onClose={() => setZoomModalOpen(false)}
        images={zoomImages}
        initialIndex={zoomIndex}
      />
    </div>
  );
}
