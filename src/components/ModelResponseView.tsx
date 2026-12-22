import React, { useState, useEffect } from 'react';
import { supabase, supabaseUrl, supabaseAnonKey } from '../lib/supabase';
import { db, safeFirestoreWrite } from '../lib/firebase';
import { doc, setDoc, getDoc, collection, query, where, getDocs, serverTimestamp } from 'firebase/firestore';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Textarea } from './ui/textarea';
import { Badge } from './ui/badge';
import { Loader2, CheckCircle2, Info, Calendar as CalendarIcon, MessageSquare, UploadCloud, X, FileText, Paperclip, Download, Copy, Send, Printer, Eye, EyeOff, ZoomIn, Maximize2, Camera, Image as ImageIcon, Lock, Unlock } from 'lucide-react';
import { toast } from 'sonner';
import { saveToGoogleSheets } from '../services/googleSheetsService';
import { getSeriesFromStyleNumber, getDeterministicId } from '../lib/series-utils';
import { ImageZoomModal } from './ImageZoomModal';
import { 
  SoieFeedbackReportCard, 
  generateSoieReportHtml, 
  getRoundOrdinal, 
  getRoundName, 
  formatDisplayDate 
} from './SoieFeedbackReportCard';

// Helper for Today's date in YYYY-MM-DD format
const getTodayYyyymmdd = (): string => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export interface AttachmentItem {
  id: string;
  name: string;
  size: number;
  type: string;
  dataUrl: string; // base64 representation
}

// Helper to convert DD/MM/YYYY to YYYY-MM-DD for native HTML date controls
const ddmmyyyyToYyyymmdd = (dateStr: string): string => {
  if (!dateStr) return '';
  const cleanStr = String(dateStr).trim().toLowerCase();
  if (cleanStr === '' || cleanStr === 'null' || cleanStr === 'undefined' || cleanStr.includes('nan')) return '';
  
  const parts = dateStr.split('/');
  if (parts.length === 3) {
    const day = parts[0].padStart(2, '0');
    const month = parts[1].padStart(2, '0');
    const year = parts[2];
    if (isNaN(Number(day)) || isNaN(Number(month)) || isNaN(Number(year))) {
      return '';
    }
    return `${year}-${month}-${day}`;
  }
  
  // Try parsing ISO or other standard date string
  const t = Date.parse(dateStr);
  if (!isNaN(t)) {
    const d = new Date(t);
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${year}-${month}-${day}`;
  }
  return '';
};

// Helper to convert YYYY-MM-DD back to DD/MM/YYYY for storing in database and sheets
const yyyymmddToDdmmyyyy = (dateStr: string): string => {
  if (!dateStr) return '';
  const cleanStr = String(dateStr).trim().toLowerCase();
  if (cleanStr === '' || cleanStr === 'null' || cleanStr === 'undefined' || cleanStr.includes('nan')) return '';
  
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    const year = parts[0];
    const month = parts[1];
    const day = parts[2];
    if (isNaN(Number(day)) || isNaN(Number(month)) || isNaN(Number(year))) {
      return '';
    }
    return `${day}/${month}/${year}`;
  }
  return '';
};

// Helper to combine images into a composite thumbnail snapshot for spreadsheet cell
async function generateCollageAttachment(attachments: AttachmentItem[]): Promise<{ data: string; name: string } | null> {
  const imageAttachments = attachments.filter(a => a.type?.startsWith('image/') && a.dataUrl);
  if (imageAttachments.length === 0) return null;
  
  if (imageAttachments.length === 1) {
    const primary = imageAttachments[0];
    return {
      data: (primary.dataUrl || '').split(',')[1] || '',
      name: primary.name || 'fit_photo.jpg'
    };
  }

  // Combine up to 10 images into an optimized multi-photo grid snapshot for spreadsheet cell
  try {
    const count = Math.min(imageAttachments.length, 10);
    let cols = 2;
    let rows = 1;
    if (count === 2) { cols = 2; rows = 1; }
    else if (count === 3) { cols = 3; rows = 1; }
    else if (count === 4) { cols = 2; rows = 2; }
    else if (count <= 6) { cols = 3; rows = 2; }
    else if (count <= 9) { cols = 3; rows = 3; }
    else { cols = 5; rows = 2; }

    const cellWidth = 320;
    const cellHeight = 360;
    const canvas = document.createElement('canvas');
    canvas.width = cols * cellWidth;
    canvas.height = rows * cellHeight;
    const ctx = canvas.getContext('2d');
    
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      
      const loadPromises = imageAttachments.slice(0, count).map((att, i) => {
        return new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            const colIndex = i % cols;
            const rowIndex = Math.floor(i / cols);
            const x = colIndex * cellWidth;
            const y = rowIndex * cellHeight;

            const scale = Math.max(cellWidth / img.width, cellHeight / img.height);
            const w = img.width * scale;
            const h = img.height * scale;
            const offsetX = x + (cellWidth - w) / 2;
            const offsetY = y + (cellHeight - h) / 2;
            
            ctx.save();
            ctx.beginPath();
            ctx.rect(x, y, cellWidth, cellHeight);
            ctx.clip();
            ctx.drawImage(img, offsetX, offsetY, w, h);
            ctx.restore();
            
            // Clean separator borders
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 4;
            ctx.strokeRect(x, y, cellWidth, cellHeight);

            // Sequence badge (1, 2, 3...)
            ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(x + 10, y + 10, 36, 28, 6);
            } else {
              ctx.rect(x + 10, y + 10, 36, 28);
            }
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 16px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`${i + 1}`, x + 28, y + 24);

            resolve();
          };
          img.onerror = () => resolve();
          img.src = att.dataUrl!;
        });
      });
      
      await Promise.all(loadPromises);

      // Add a high-visibility bottom indicator banner
      const bannerHeight = 36;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
      ctx.fillRect(0, canvas.height - bannerHeight, canvas.width, bannerHeight);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 15px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`📸 ${count} PHOTOS • CLICK TO OPEN & ZOOM FULL HD`, canvas.width / 2, canvas.height - (bannerHeight / 2));

      const collageDataUrl = canvas.toDataURL('image/jpeg', 0.85);
      return {
        data: collageDataUrl.split(',')[1] || '',
        name: `composite_${count}_photos.jpg`
      };
    }
  } catch (err) {
    console.warn("Collage generation error, falling back to first image:", err);
  }

  const fallback = imageAttachments[0];
  return {
    data: (fallback.dataUrl || '').split(',')[1] || '',
    name: fallback.name || 'fit_photo.jpg'
  };
}

interface ModelResponseViewProps {
  submissionId: string;
  assignmentId: string;
  round: string;
}

// Strict assignment matcher: NEVER falls back to another model's record (prevents cross-model feedback leaks!)
const matchesAssignmentStrict = (
  candidate: any,
  sId: string,
  aId: string,
  urlEmail: string
): boolean => {
  if (!candidate) return false;
  const candId = String(candidate.id || '').trim();
  const candEmail = String(candidate.model_email || candidate.modelEmail || '').trim().toLowerCase();
  const cleanUrlEmail = (urlEmail || '').trim().toLowerCase();

  // If both URL and candidate have emails and they differ, it is definitely NOT this model
  if (cleanUrlEmail && candEmail && candEmail !== cleanUrlEmail) {
    return false;
  }
  if (aId && candId && candId === aId) {
    return true;
  }
  if (sId && aId && candEmail && getDeterministicId(sId, candEmail) === aId) {
    return true;
  }
  if (cleanUrlEmail && candEmail && candEmail === cleanUrlEmail) {
    return true;
  }
  return false;
};

// Helper to retrieve cached or URL-based initial data synchronously (0ms load)
const getInitialFeedbackData = (sIdProp: string, aIdProp: string) => {
  let initialSub: any = null;
  let initialAss: any = null;
  const sId = (sIdProp || '').trim();
  let aId = (aIdProp || '').trim();
  if (aId.startsWith('new-')) aId = aId.substring(4);
  aId = aId.replace(/--/g, '-');

  if (typeof window !== 'undefined') {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const styleNo = urlParams.get('styleNo') || urlParams.get('style_number');
      const sampleType = urlParams.get('sampleType') || urlParams.get('type_of_sample');
      const modelName = urlParams.get('modelName') || urlParams.get('name');
      const modelEmail = (urlParams.get('modelEmail') || urlParams.get('email') || '').trim();
      const size = urlParams.get('size');
      const colorParam = urlParams.get('color');
      const givenDate = urlParams.get('givenDate') || urlParams.get('date');
      const tabNameParam = urlParams.get('tabName') || urlParams.get('series') || '';
      const samplePhotoParam = urlParams.get('samplePhoto') || urlParams.get('samplePhotoUrl') || '';

      // 1. Check local key-value caches (strictly verify cached assignment matches URL model!)
      const cachedSubStr = localStorage.getItem(`fit_cache_sub_${sId}`);
      if (cachedSubStr) {
        initialSub = JSON.parse(cachedSubStr);
      }
      const cachedAssStr = localStorage.getItem(`fit_cache_ass_${aId}`);
      if (cachedAssStr) {
        const parsedAss = JSON.parse(cachedAssStr);
        if (matchesAssignmentStrict(parsedAss, sId, aId, modelEmail)) {
          initialAss = parsedAss;
        } else {
          // Clear previously poisoned cache entry from older bug
          try { localStorage.removeItem(`fit_cache_ass_${aId}`); } catch {}
        }
      }

      // Check local sample photo cache
      const cachedPhoto = localStorage.getItem(`fit_sample_photo_${sId}`) || 
                          (styleNo ? localStorage.getItem(`fit_sample_photo_${styleNo.trim()}`) : null);
      if (cachedPhoto && !initialSub?.sample_photo_url) {
        initialSub = { ...(initialSub || {}), sample_photo_url: cachedPhoto };
      }
      
      // 2. Check assignment list cache for this submission (strict match only!)
      if (!initialAss && sId) {
        const cachedListStr = localStorage.getItem(`fit_cache_ass_list_${sId}`);
        if (cachedListStr) {
          const list = JSON.parse(cachedListStr);
          if (Array.isArray(list) && list.length > 0) {
            initialAss = list.find((a: any) =>
              matchesAssignmentStrict(a, sId, aId, modelEmail)
            ) || null;
          }
        }
      }

      // 3. Check full submissions list cache (strict match only!)
      if (!initialSub || !initialAss) {
        const fullCacheStr = localStorage.getItem('fit_submissions_cache');
        if (fullCacheStr) {
          const fullList = JSON.parse(fullCacheStr);
          if (Array.isArray(fullList)) {
            const foundSub = fullList.find((s: any) => s.id === sId || s.style_number === sId);
            if (foundSub) {
              if (!initialSub) initialSub = foundSub;
              if (!initialAss && Array.isArray(foundSub.assignments)) {
                initialAss = foundSub.assignments.find((a: any) =>
                  matchesAssignmentStrict(a, sId, aId, modelEmail)
                ) || null;
              }
            }
          }
        }
      }

      // 4. If URL has query parameters, synthesize or enhance initial values
      const resolvedSeries = tabNameParam || initialSub?.series || getSeriesFromStyleNumber(styleNo || sId) || 'General';
      const resolvedPhoto = samplePhotoParam || initialSub?.sample_photo_url || cachedPhoto || '';

      if (styleNo || sampleType || tabNameParam || samplePhotoParam) {
        initialSub = {
          id: sId,
          style_number: styleNo || initialSub?.style_number || '',
          type_of_sample: sampleType || initialSub?.type_of_sample || '',
          description: initialSub?.description || '',
          series: resolvedSeries,
          sample_photo_url: resolvedPhoto,
          ...initialSub,
          // ensure explicit priority
          ...(tabNameParam ? { series: tabNameParam } : {}),
          ...(resolvedPhoto ? { sample_photo_url: resolvedPhoto } : {})
        };
      }
      if (modelName || modelEmail || size || colorParam || givenDate) {
        initialAss = {
          id: aId,
          submission_id: sId,
          model_name: modelName || initialAss?.model_name || '',
          model_email: modelEmail || initialAss?.model_email || '',
          size: size || initialAss?.size || '',
          color: colorParam || initialAss?.color || '',
          given_for_fit_date: givenDate || initialAss?.given_for_fit_date || '',
          ...initialAss
        };
      }

      // 5. Always synthesize optimistic objects if sId or aId exist so the form NEVER blocks on initial render
      if (!initialSub && sId) {
        initialSub = {
          id: sId,
          style_number: styleNo || sId,
          type_of_sample: sampleType || 'Sample Fit',
          description: '',
          series: resolvedSeries,
          sample_photo_url: resolvedPhoto
        };
      }
      if (!initialAss && aId) {
        initialAss = {
          id: aId,
          submission_id: sId,
          model_name: modelName || 'Model',
          model_email: modelEmail || '',
          size: size || '',
          color: colorParam || '',
          given_for_fit_date: givenDate || ''
        };
      }
    } catch (e) {}
  }

  return { initialSub, initialAss };
};

export function ModelResponseView({ submissionId, assignmentId, round }: ModelResponseViewProps) {
  const initialData = React.useMemo(() => getInitialFeedbackData(submissionId, assignmentId), [submissionId, assignmentId]);
  const [submissionData, setSubmissionData] = useState<any>(initialData.initialSub);
  const [assignmentData, setAssignmentData] = useState<any>(initialData.initialAss);
  const [loading, setLoading] = useState<boolean>(!initialData.initialSub && !initialData.initialAss);
  const [isSyncing, setIsSyncing] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [isTabClosed, setIsTabClosed] = useState(false);
  const [mailing, setMailing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Zoom modal state for full-screen photo viewing
  const [zoomModalOpen, setZoomModalOpen] = useState(false);
  const [zoomModalIndex, setZoomModalIndex] = useState(0);

  // Form states
  const [receivedDate, setReceivedDate] = useState('');
  const [commentsReceivedDate, setCommentsReceivedDate] = useState(getTodayYyyymmdd());
  const [givenForFitDate, setGivenForFitDate] = useState('');
  const [beforeWash, setBeforeWash] = useState('');
  const [afterWash, setAfterWash] = useState('');
  const [fabricTrims, setFabricTrims] = useState('');
  const [color, setColor] = useState('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [hasExistingSubmission, setHasExistingSubmission] = useState(false);
  const [isReopenedForEdit, setIsReopenedForEdit] = useState(false);
  const [showReportPreview, setShowReportPreview] = useState(false);

  const sampleGarmentPhoto = React.useMemo(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const queryPhoto = urlParams.get('samplePhoto') || urlParams.get('samplePhotoUrl') || urlParams.get('sample_photo_url') || '';
    const sId = (submissionId || '').trim();
    const styleNo = submissionData?.style_number || submissionData?.styleNo || '';
    const cachedPhoto = (typeof window !== 'undefined')
      ? (localStorage.getItem(`fit_sample_photo_${sId}`) || 
         (styleNo ? localStorage.getItem(`fit_sample_photo_${styleNo}`) : null) || 
         (submissionData?.id ? localStorage.getItem(`fit_sample_photo_${submissionData.id}`) : null) || '')
      : '';

    // The database is the authoritative source for updated garment photos.
    // If the database has a photo, ALWAYS prioritize it over URL params so any designer edits immediately reflect!
    const dbPhoto = 
      submissionData?.sample_photo_url || 
      submissionData?.samplePhotoUrl ||
      submissionData?.sample_photo ||
      submissionData?.samplePhoto ||
      submissionData?.imageUrl ||
      assignmentData?.sample_photo_url || 
      assignmentData?.samplePhotoUrl || 
      assignmentData?.sample_photo ||
      assignmentData?.[`round${round}`]?.sample_photo_url || 
      assignmentData?.[`round_${round}`]?.sample_photo_url || 
      assignmentData?.round1?.sample_photo_url || 
      assignmentData?.round_1?.sample_photo_url;

    if (dbPhoto) {
      return dbPhoto;
    }

    return queryPhoto || cachedPhoto || '';
  }, [submissionData, assignmentData, round, submissionId]);

  // Filter zoomable images from attachments + sample photo
  const zoomableImages = React.useMemo(() => {
    const list: Array<{ id: string; name: string; url: string; size?: number; type?: string }> = [];
    if (sampleGarmentPhoto) {
      list.push({
        id: 'sample-garment-photo',
        name: `Sample Garment - Style ${submissionData?.style_number || ''}`,
        url: sampleGarmentPhoto,
        type: 'image/jpeg'
      });
    }
    attachments
      .filter((a) => (a.dataUrl || (a as any).url) && (!a.type || a.type.startsWith('image/')))
      .forEach((a) => {
        list.push({
          id: a.id,
          name: a.name,
          url: a.dataUrl || (a as any).url || '',
          size: a.size,
          type: a.type
        });
      });
    return list;
  }, [sampleGarmentPhoto, attachments, submissionData?.style_number]);

  const handleOpenZoom = (attIdOrUrl: string) => {
    const idx = zoomableImages.findIndex((img) => img.id === attIdOrUrl || img.url === attIdOrUrl);
    setZoomModalIndex(idx >= 0 ? idx : 0);
    setZoomModalOpen(true);
  };

  useEffect(() => {
    let isMounted = true;

    const fetchData = async () => {
      if (!submissionId || !assignmentId) {
        if (isMounted) setLoading(false);
        return;
      }
      
      try {
        const sId = (submissionId || "").trim();
        let aId = (assignmentId || "").trim();
        
        // Sanitize aId - handle prefixes from old links and potential malformed characters
        if (aId.startsWith('new-')) aId = aId.substring(4);
        aId = aId.replace(/--/g, '-');
        
        console.log("[FastLoad] Fetching matching data for Style:", sId, "Assignment:", aId, "Round:", round);
        
        if (!sId || !aId) {
          if (isMounted) {
            setError("Malformed link. Submission or Assignment ID missing.");
            setLoading(false);
          }
          return;
        }

        const urlParamsForMatch = new URLSearchParams(window.location.search);
        const urlModelEmail = (urlParamsForMatch.get('modelEmail') || urlParamsForMatch.get('email') || '').trim().toLowerCase();

        // 1. Supabase Fast Joined Fetcher (1 Network Trip) — STRICT model matching only!
        const fetchSupabase = async () => {
          try {
            if (!supabase) return null;
            
            // Joined query: pulls submission AND all related assignments in 1 fast roundtrip!
            const { data: subWithAss } = await supabase
              .from('submissions')
              .select(`
                *,
                assignments(*)
              `)
              .eq('id', sId)
              .maybeSingle();

            if (subWithAss) {
              const assignmentsList: any[] = subWithAss.assignments || [];
              const sub = { ...subWithAss };
              delete sub.assignments;

              const matchedAss = assignmentsList.find((a: any) =>
                matchesAssignmentStrict(a, sId, aId, urlModelEmail)
              ) || null;

              return { sub, ass: matchedAss, allAss: assignmentsList };
            }

            // Fallback A: Lookup assignment directly by ID (verify email doesn't conflict!)
            if (aId) {
              const { data: directAssList } = await supabase
                .from('assignments')
                .select('*')
                .eq('id', aId)
                .limit(1);

              if (directAssList && directAssList.length > 0) {
                const candidate = directAssList[0];
                const ass = matchesAssignmentStrict(candidate, sId, aId, urlModelEmail) ? candidate : null;
                if (ass) {
                  const actualSubId = ass.submission_id || sId;
                  const { data: sub } = await supabase
                    .from('submissions')
                    .select('*')
                    .eq('id', actualSubId)
                    .maybeSingle();

                  return { sub: sub || null, ass, allAss: directAssList };
                }
              }
            }

            // Fallback B: If sId is a style number rather than UUID (strict match only!)
            const { data: subByStyle } = await supabase
              .from('submissions')
              .select('*, assignments(*)')
              .eq('style_number', sId)
              .maybeSingle();

            if (subByStyle) {
              const assignmentsList: any[] = subByStyle.assignments || [];
              const sub = { ...subByStyle };
              delete sub.assignments;
              const matchedAss = assignmentsList.find((a: any) =>
                matchesAssignmentStrict(a, sub.id, aId, urlModelEmail)
              ) || null;

              return { sub, ass: matchedAss, allAss: assignmentsList };
            }
          } catch (e: any) {
            console.warn("[FastLoad] Supabase query warning:", e.message);
          }
          return null;
        };

        // 2. Firestore Concurrent Fetcher with strict 2.5s Timeout — STRICT model matching only!
        const fetchFirestore = async () => {
          if (!db) return null;
          const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500));
          
          const worker = async () => {
            try {
              const subRef = doc(db, 'submissions', sId);
              const assRef = doc(db, 'assignments', aId);
              const [subDoc, assDoc] = await Promise.all([
                getDoc(subRef).catch(() => null),
                getDoc(assRef).catch(() => null)
              ]);

              let sub = subDoc?.exists() ? { id: subDoc.id, ...subDoc.data() } : null;
              let ass: any = assDoc?.exists() ? { id: assDoc.id, ...assDoc.data() } : null;
              if (ass && !matchesAssignmentStrict(ass, sId, aId, urlModelEmail)) {
                ass = null;
              }

              if (!ass && sId) {
                const assQ = query(collection(db, 'assignments'), where('submission_id', '==', sId));
                const snap = await getDocs(assQ).catch(() => null);
                if (snap && !snap.empty) {
                  const allAss = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                  ass = allAss.find((a: any) =>
                    matchesAssignmentStrict(a, sId, aId, urlModelEmail)
                  ) || null;
                }
              }

              if (sub || ass) {
                return { sub, ass };
              }
            } catch (e: any) {
              console.warn("[FastLoad] Firestore query warning:", e.message);
            }
            return null;
          };

          return Promise.race([worker(), timeout]);
        };

        // Step 1: Query Supabase and Firestore concurrently so admin Unlock/Re-lock updates
        // are always picked up immediately even if only one backend updated cleanly.
        let subData: any = null;
        let assData: any = null;

        const [sbData, fsData] = await Promise.all([
          fetchSupabase(),
          fetchFirestore(),
        ]);

        const toMs = (v: any): number => {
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

        const mergeRoundLockState = (supaRd: any, fsRd: any) => {
          const base = { ...(fsRd || {}), ...(supaRd || {}) };
          if (!supaRd && !fsRd) return null;
          const unlockedAt = Math.max(toMs(supaRd?.unlocked_at), toMs(fsRd?.unlocked_at));
          const relockedAt = Math.max(toMs(supaRd?.relocked_at), toMs(fsRd?.relocked_at));
          const submittedAt = Math.max(
            toMs(supaRd?.submitted_at || supaRd?.submittedAt),
            toMs(fsRd?.submitted_at || fsRd?.submittedAt)
          );
          const eitherUnlocked = supaRd?.is_locked === false || fsRd?.is_locked === false;
          if (eitherUnlocked && unlockedAt >= Math.max(relockedAt, submittedAt)) {
            base.is_locked = false;
            base.unlocked_at = toMs(supaRd?.unlocked_at) >= toMs(fsRd?.unlocked_at)
              ? supaRd?.unlocked_at
              : fsRd?.unlocked_at;
          } else if (supaRd?.is_locked === true || fsRd?.is_locked === true || relockedAt > unlockedAt) {
            base.is_locked = true;
          }
          return base;
        };

        if (sbData) {
          subData = sbData.sub;
          assData = sbData.ass;
        }

        if (fsData) {
          if (!subData) {
            subData = fsData.sub;
          } else if (fsData.sub) {
            subData.sample_photo_url = subData.sample_photo_url || fsData.sub.sample_photo_url;
            subData.series = subData.series || fsData.sub.series;
          }
          if (!assData) {
            assData = fsData.ass;
          } else if (fsData.ass) {
            assData.sample_photo_url = assData.sample_photo_url || fsData.ass.sample_photo_url;
            assData.series = assData.series || fsData.ass.series;
            (['1', '2', '3', '4', '5'] as const).forEach((rNum) => {
              const supaRd = assData[`round${rNum}`] || assData[`round_${rNum}`];
              const fsRd = fsData.ass[`round${rNum}`] || fsData.ass[`round_${rNum}`];
              if (supaRd || fsRd) {
                const mergedRd = mergeRoundLockState(supaRd, fsRd);
                if (mergedRd) {
                  assData[`round${rNum}`] = mergedRd;
                  assData[`round_${rNum}`] = mergedRd;
                }
              }
            });
          }
        }

        // Fallback to optimistic initialData
        if (!subData) subData = initialData.initialSub;
        if (!assData) assData = initialData.initialAss;

        if (!isMounted) return;

        const urlParams = new URLSearchParams(window.location.search);
        const queryTabName = urlParams.get('tabName') || urlParams.get('series') || '';
        const queryPhoto = urlParams.get('samplePhoto') || urlParams.get('samplePhotoUrl') || '';

        // Ensure keys are accessible via both snake_case and camelCase
        if (subData) {
          subData.style_number = subData.style_number || subData.styleNo || subData.styleNumber;
          subData.type_of_sample = subData.type_of_sample || subData.sampleType || subData.typeOfSample;
          subData.series = subData.series || queryTabName || getSeriesFromStyleNumber(subData.style_number || '');
          subData.sample_photo_url = subData.sample_photo_url || queryPhoto || localStorage.getItem(`fit_sample_photo_${sId}`) || localStorage.getItem(`fit_sample_photo_${subData.style_number}`) || '';
          setSubmissionData((prev: any) => ({ ...prev, ...subData }));

          try {
            localStorage.setItem(`fit_cache_sub_${sId}`, JSON.stringify(subData));
            if (subData.id && subData.id !== sId) {
              localStorage.setItem(`fit_cache_sub_${subData.id}`, JSON.stringify(subData));
            }
            if (subData.sample_photo_url) {
              localStorage.setItem(`fit_sample_photo_${sId}`, subData.sample_photo_url);
              if (subData.style_number) localStorage.setItem(`fit_sample_photo_${subData.style_number}`, subData.sample_photo_url);
            }
          } catch (e) {}
        }
        
        if (assData) {
          assData.model_name = assData.model_name || assData.modelName;
          assData.model_email = assData.model_email || assData.modelEmail;
          assData.given_for_fit_date = assData.given_for_fit_date || assData.givenForFitDate || '';
          assData.series = assData.series || queryTabName || subData?.series || 'General';
          setAssignmentData((prev: any) => ({ ...prev, ...assData }));

          try {
            localStorage.setItem(`fit_cache_ass_${aId}`, JSON.stringify(assData));
            if (assData.id && assData.id !== aId) {
              localStorage.setItem(`fit_cache_ass_${assData.id}`, JSON.stringify(assData));
            }
          } catch (e) {}
        }

        if (subData && assData) {
          setError(null);
        } else if (!subData && !assData) {
          setError("Feedback form not found. Please verify the link or contact your coordinator.");
        }

      } catch (error) {
        console.error("Critical fetch error:", error);
      } finally {
        if (isMounted) {
          setLoading(false);
          setIsSyncing(false);
        }
      }
    };

    fetchData();

    return () => {
      isMounted = false;
    };
  }, [submissionId, assignmentId, round]);

  // Refactored Prefill Logic (Triggers when assignmentData is loaded)
  useEffect(() => {
    if (!assignmentData) return;

    console.log("Analyzing assignment data for pre-fills:", assignmentData.id);
    
    // 1. Color handled dynamically: live assignment data takes priority
    let resolvedColor = assignmentData.color || '';
    const currentRoundKeys = [`round${round}`, `round_${round}`];
    for (const key of currentRoundKeys) {
      if (assignmentData[key]?.color) {
        resolvedColor = assignmentData[key].color;
        break;
      }
    }
    if (resolvedColor) {
      setColor(resolvedColor);
    }
    
    // 2. Given for Fit Date (determine correct date per round)
    const urlParams = new URLSearchParams(window.location.search);
    const queryGivenDate = urlParams.get('givenDate') || urlParams.get('date') || '';
    let resolvedFitDate = queryGivenDate ? decodeURIComponent(queryGivenDate).trim() : '';
    
    // Priority 1: Current specific round's given_for_fit_date
    if (!resolvedFitDate) {
      for (const key of currentRoundKeys) {
        if (assignmentData[key]?.given_for_fit_date) {
          resolvedFitDate = assignmentData[key].given_for_fit_date;
          break;
        }
      }
    }
    
    // Priority 2: Root level given_for_fit_date (which matches active round date from admin form)
    if (!resolvedFitDate && assignmentData.given_for_fit_date) {
      resolvedFitDate = assignmentData.given_for_fit_date;
    }
    
    // Priority 3: Fallback helper - previous round's given_for_fit_date
    const roundNumVal = parseInt(round) || 1;
    if (!resolvedFitDate && roundNumVal > 1) {
      const prevRoundNum = roundNumVal - 1;
      const prevData = assignmentData[`round${prevRoundNum}`] || assignmentData[`round_${prevRoundNum}`];
      if (prevData?.given_for_fit_date) {
        resolvedFitDate = prevData.given_for_fit_date;
      }
    }
    
    // Priority 4: Final fallback - Round 1 given date
    if (!resolvedFitDate) {
      resolvedFitDate = assignmentData.round1?.given_for_fit_date || assignmentData.round_1?.given_for_fit_date || '';
    }
    
    // Set resolved date directly - DO NOT fallback to today's date or created_at!
    setGivenForFitDate(resolvedFitDate || '');

    // 3. Reset form state first so no previous model's feedback ever leaks into this round/link
    setBeforeWash('');
    setAfterWash('');
    setFabricTrims('');
    setAttachments([]);
    setHasExistingSubmission(false);
    setIsReopenedForEdit(false);

    // Current active round saved data pre-fill (if already submitted/saved previously in this round)
    let loadedReceivedDate = '';
    let loadedCommentsDate = '';
    let foundExisting = false;
    let explicitlyUnlocked = false;
    
    for (const key of currentRoundKeys) {
      if (assignmentData[key]) {
        const roundData = assignmentData[key];
        if (roundData.is_locked === false) {
          explicitlyUnlocked = true;
        }
        if (roundData.received_date || roundData.receivedDate || roundData.fit_date) {
          loadedReceivedDate = roundData.received_date || roundData.receivedDate || roundData.fit_date || '';
          foundExisting = true;
        }
        if (roundData.comments_date || roundData.commentsDate || roundData.comments_received_date || roundData.commentsReceivedDate) {
          loadedCommentsDate = roundData.comments_date || roundData.commentsDate || roundData.comments_received_date || roundData.commentsReceivedDate || '';
          foundExisting = true;
        }
        if (roundData.before_wash || roundData.beforeWash) {
          setBeforeWash(roundData.before_wash || roundData.beforeWash);
          foundExisting = true;
        }
        if (roundData.after_wash || roundData.afterWash) {
          setAfterWash(roundData.after_wash || roundData.afterWash);
          foundExisting = true;
        }
        if (roundData.fabric_trims || roundData.fabricTrims) {
          setFabricTrims(roundData.fabric_trims || roundData.fabricTrims);
          foundExisting = true;
        }
        if (roundData.submitted_at || roundData.submittedAt) {
          foundExisting = true;
        }
        if (roundData.attachments && Array.isArray(roundData.attachments)) {
          setAttachments(roundData.attachments);
        }
      }
    }
    
    if (foundExisting && explicitlyUnlocked) {
      // Admin reopened this round for correction — keep form editable with existing values pre-filled
      setHasExistingSubmission(false);
      setIsReopenedForEdit(true);
    } else if (foundExisting) {
      setHasExistingSubmission(true);
      setIsReopenedForEdit(false);
    }

    setReceivedDate(ddmmyyyyToYyyymmdd(loadedReceivedDate));
    // Default to Today's date if no comments date has been previously saved
    if (loadedCommentsDate) {
      setCommentsReceivedDate(ddmmyyyyToYyyymmdd(loadedCommentsDate));
    } else {
      setCommentsReceivedDate(getTodayYyyymmdd());
    }
  }, [assignmentData, round]);

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingFiles(true);
    try {
      const newItems: AttachmentItem[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.size > 10 * 1024 * 1024) {
          toast.error(`File ${file.name} is too large (max 10MB)`);
          continue;
        }

        if (file.type.startsWith('image/')) {
          // Compress image using canvas for quick & lightweight upload
          const item = await new Promise<AttachmentItem>((resolve) => {
            const reader = new FileReader();
            reader.onload = (e) => {
              const img = new Image();
              img.onload = () => {
                const maxDim = 1200;
                let width = img.width;
                let height = img.height;
                if (width > maxDim || height > maxDim) {
                  if (width > height) {
                    height = Math.round((height * maxDim) / width);
                    width = maxDim;
                  } else {
                    width = Math.round((width * maxDim) / height);
                    height = maxDim;
                  }
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                if (ctx) {
                  ctx.drawImage(img, 0, 0, width, height);
                  const compressed = canvas.toDataURL('image/jpeg', 0.75);
                  resolve({
                    id: `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
                    name: file.name,
                    size: Math.round((compressed.length * 3) / 4),
                    type: 'image/jpeg',
                    dataUrl: compressed
                  });
                } else {
                  resolve({
                    id: `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
                    name: file.name,
                    size: file.size,
                    type: file.type,
                    dataUrl: e.target?.result as string
                  });
                }
              };
              img.onerror = () => {
                resolve({
                  id: `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
                  name: file.name,
                  size: file.size,
                  type: file.type,
                  dataUrl: e.target?.result as string
                });
              };
              img.src = e.target?.result as string;
            };
            reader.readAsDataURL(file);
          });
          newItems.push(item);
        } else {
          // PDF or other documents
          const item = await new Promise<AttachmentItem>((resolve) => {
            const reader = new FileReader();
            reader.onload = (e) => {
              resolve({
                id: `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
                name: file.name,
                size: file.size,
                type: file.type,
                dataUrl: e.target?.result as string
              });
            };
            reader.readAsDataURL(file);
          });
          newItems.push(item);
        }
      }
      setAttachments(prev => [...prev, ...newItems]);
      toast.success(`${newItems.length} file(s) attached`);
    } catch (err) {
      console.error("Error processing attachment files:", err);
      toast.error("Failed to process one or more files.");
    } finally {
      setUploadingFiles(false);
    }
  };

  const removeAttachment = (id: string) => {
    setAttachments(prev => prev.filter(a => a.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (hasExistingSubmission) {
      toast.info(`Feedback for Round ${round} is already submitted and locked.`);
      return;
    }
    
    setSubmitting(true);
    const sId = (submissionId || '').trim();
    const aId = (assignmentId || '').trim();

    console.log("Submitting response for round:", round, "sId:", sId, "aId:", aId);

    try {
      if (!assignmentData || !submissionData) {
        throw new Error("Form data not loaded properly. Please refresh and try again.");
      }

      // Show success state early & lock form in memory
      setHasExistingSubmission(true);
      setIsReopenedForEdit(false);
      setCompleted(true);
      toast.success('Submission Successful!');

      const targetAssId = aId || assignmentData?.id;

      // Firebase Save (use setDoc with merge so even recovered/old links save under THIS model's own doc)
      safeFirestoreWrite(async () => {
        const fbRoundKey = `round_${round}`;
        const roundPayload = {
          given_for_fit_date: givenForFitDate,
          received_date: yyyymmddToDdmmyyyy(receivedDate),
          comments_date: yyyymmddToDdmmyyyy(commentsReceivedDate),
          comments_received_date: yyyymmddToDdmmyyyy(commentsReceivedDate),
          before_wash: beforeWash,
          after_wash: afterWash,
          fabric_trims: fabricTrims,
          color: color || assignmentData.color || assignmentData.modelColor,
          attachments: attachments.map(a => ({ id: a.id, name: a.name, size: a.size, type: a.type, dataUrl: a.dataUrl })),
          is_locked: true,
          unlocked_at: null,
          submitted_at: serverTimestamp()
        };

        await setDoc(doc(db, 'assignments', targetAssId), {
          id: targetAssId,
          submission_id: sId,
          model_name: assignmentData.model_name || assignmentData.modelName || '',
          model_email: assignmentData.model_email || assignmentData.modelEmail || '',
          size: assignmentData.size || '',
          color: color || assignmentData.color || assignmentData.modelColor || '',
          [fbRoundKey]: roundPayload,
          [`round${round}`]: roundPayload,
          last_updated: serverTimestamp()
        }, { merge: true });
      });

      // 1b. Supabase Update (Sync round data & photos strictly under THIS model's own ID)
      try {
        if (targetAssId) {
          const supabaseRoundKey = `round${round}`; // round1, round2, round3
          const roundData = {
            fit_date: yyyymmddToDdmmyyyy(receivedDate),
            received_date: yyyymmddToDdmmyyyy(receivedDate),
            given_for_fit_date: givenForFitDate,
            comments_date: yyyymmddToDdmmyyyy(commentsReceivedDate),
            comments_received_date: yyyymmddToDdmmyyyy(commentsReceivedDate),
            before_wash: beforeWash,
            after_wash: afterWash,
            fabric_trims: fabricTrims,
            color: color || assignmentData.color || assignmentData.modelColor,
            attachments: attachments.map(a => ({ 
              id: a.id, 
              name: a.name, 
              size: a.size, 
              type: a.type, 
              dataUrl: a.dataUrl // Crucial: Store image dataUrl so photos are saved in Supabase
            })),
            is_locked: true,
            unlocked_at: null,
            submitted_at: new Date().toISOString()
          };
          
          console.log(`Updating Supabase Assignment ${targetAssId} for Round ${round}...`);
          
          const { error: updErr } = await supabase
            .from('assignments')
            .update({ 
              [supabaseRoundKey]: roundData,
              attachments_count: attachments.length,
              attachment_names: attachments.map(a => a.name)
            })
            .eq('id', targetAssId);
          
          if (updErr) {
            console.warn("Supabase Assignment Update Error (retrying core round column):", updErr.message);
            // Retry updating only the round JSON column (in case optional metadata columns do not exist)
            const { error: coreErr } = await supabase
              .from('assignments')
              .update({
                [supabaseRoundKey]: roundData
              })
              .eq('id', targetAssId);

            if (coreErr) {
              console.warn("Supabase core round update failed (retrying with compressed thumbnails):", coreErr.message);
              const thumbnailAttachments = attachments.map(a => ({
                id: a.id,
                name: a.name,
                size: a.size,
                type: a.type,
                dataUrl: a.dataUrl ? a.dataUrl.slice(0, 100000) : undefined
              }));
              await supabase
                .from('assignments')
                .update({ 
                  [supabaseRoundKey]: { ...roundData, attachments: thumbnailAttachments }
                })
                .eq('id', targetAssId);
            }
          } else {
            console.log("Supabase Assignment Update with photos successful");
          }

          // Cache submitted round locally for instant reopen
          try {
            const updatedAss = {
              ...assignmentData,
              [`round${round}`]: roundData,
              [`round_${round}`]: roundData
            };
            setAssignmentData(updatedAss);
            localStorage.setItem(`fit_cache_ass_${aId}`, JSON.stringify(updatedAss));
            if (targetAssId) {
              localStorage.setItem(`fit_cache_ass_${targetAssId}`, JSON.stringify(updatedAss));
            }
          } catch (e) {}
        }
      } catch (suErr) {
        console.warn("Supabase round update exception:", suErr);
      }

      // 2. Google Sheets Save
      const userEmail = assignmentData.model_email || assignmentData.modelEmail || 'model@example.com'; 
      const userName = assignmentData.model_name || assignmentData.modelName || userEmail;
      const sheetId = import.meta.env.VITE_GOOGLE_SHEET_ID;
      
      // Determine absolute preference for VITE_APP_URL
      let appBaseUrl = window.location.origin;
      const envAppUrl = import.meta.env.VITE_APP_URL;
      
      console.log("ModelView: DEBUG - VITE_APP_URL:", envAppUrl);
      
      if (envAppUrl && envAppUrl !== 'undefined' && envAppUrl.length > 5) {
        console.log("ModelView: Using VITE_APP_URL priority:", envAppUrl);
        appBaseUrl = envAppUrl;
      }
      
      if (appBaseUrl.endsWith('/')) {
        appBaseUrl = appBaseUrl.slice(0, -1);
      }
      
      const modelFeedbackBaseUrl = appBaseUrl;
      console.log("ModelView: Final base URL for links:", modelFeedbackBaseUrl);
      
      // Pre-baked query params for 0ms instantaneous loading without waiting for network
      const styleParam = encodeURIComponent(submissionData.style_number || submissionData.styleNo || '');
      const sampleParam = encodeURIComponent(submissionData.type_of_sample || submissionData.sampleType || '');
      const nameParam = encodeURIComponent(assignmentData.model_name || assignmentData.modelName || '');
      const emailParam = encodeURIComponent(assignmentData.model_email || assignmentData.modelEmail || '');
      const sizeParam = encodeURIComponent(assignmentData.size || '');
      const colorParam = encodeURIComponent(color || assignmentData.color || '');
      const givenParam = encodeURIComponent(givenForFitDate || '');
      const fastParams = `&styleNo=${styleParam}&sampleType=${sampleParam}&modelName=${nameParam}&modelEmail=${emailParam}&size=${sizeParam}&color=${colorParam}&givenDate=${givenParam}`;

      // Links for the Google Sheet
      const resR1Link = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${aId}&round=1${fastParams}`;
      const resR2Link = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${aId}&round=2${fastParams}`;
      const resR3Link = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${aId}&round=3${fastParams}`;
      const resR4Link = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${aId}&round=4${fastParams}`;
      const resR5Link = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${aId}&round=5${fastParams}`;
      
      const adminEditR1Link = `${appBaseUrl}/?mode=edit&submissionId=${submissionId}&assignmentId=${aId}&round=1${fastParams}`;
      const adminEditR2Link = `${appBaseUrl}/?mode=edit&submissionId=${submissionId}&assignmentId=${aId}&round=2${fastParams}`;
      const adminEditR3Link = `${appBaseUrl}/?mode=edit&submissionId=${submissionId}&assignmentId=${aId}&round=3${fastParams}`;
      const adminEditR4Link = `${appBaseUrl}/?mode=edit&submissionId=${submissionId}&assignmentId=${aId}&round=4${fastParams}`;
      const adminEditR5Link = `${appBaseUrl}/?mode=edit&submissionId=${submissionId}&assignmentId=${aId}&round=5${fastParams}`;

      const urlParams = new URLSearchParams(window.location.search);
      const queryTab = urlParams.get('tabName') || urlParams.get('series') || '';
      const series = queryTab || submissionData.series || assignmentData?.series || getSeriesFromStyleNumber(submissionData.style_number || submissionData.styleNo || "") || "General";
      const collage = await generateCollageAttachment(attachments);

      const targetFeedbackCol = round === "1" ? "BJ" : round === "2" ? "BL" : round === "3" ? "BN" : round === "4" ? "BP" : "BR";

      const sheetPayload = {
        assignmentId: assignmentId,
        submissionId: submissionId,
        sheetId: sheetId,
        tabName: series,
        series: series,
        senderEmail: userEmail,
        timestamp: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
        round: String(round),
        color: color || assignmentData.color || "",
        givenForFitDate: givenForFitDate,
        receivedDate: yyyymmddToDdmmyyyy(receivedDate),
        received_date: yyyymmddToDdmmyyyy(receivedDate),
        commentsDate: yyyymmddToDdmmyyyy(commentsReceivedDate),
        commentsReceivedDate: yyyymmddToDdmmyyyy(commentsReceivedDate),
        comments_received_date: yyyymmddToDdmmyyyy(commentsReceivedDate),
        beforeWash: beforeWash,
        before_wash: beforeWash,
        afterWash: afterWash,
        after_wash: afterWash,
        fabricComments: fabricTrims,
        fabricTrims: fabricTrims,
        fabric_trims: fabricTrims,
        AX: assignmentId || aId,
        attachmentColumn: targetFeedbackCol,
        attachmentsCount: attachments.length,
        attachments: attachments.map(a => ({
          name: a.name,
          size: a.size,
          type: a.type,
          data: (a.dataUrl || '').split(',')[1] || ''
        })),
        collageAttachment: collage,
        allImages: attachments.filter(a => a.type.startsWith('image/')).map(a => ({
          name: a.name,
          type: a.type,
          size: a.size,
          data: (a.dataUrl || '').split(',')[1] || ''
        })),
        images: attachments.filter(a => a.type.startsWith('image/')).map(a => ({
          name: a.name,
          data: (a.dataUrl || '').split(',')[1] || ''
        })),
        
        // Direct column photo snapshot indicators (BJ for R1, BL for R2, BN for R3, BP for R4, BR for R5)
        "BJ": round === "1" ? (attachments.length ? `${attachments.length} photo(s)` : "") : (assignmentData?.round1?.attachment_name || ""),
        "BL": round === "2" ? (attachments.length ? `${attachments.length} photo(s)` : "") : (assignmentData?.round2?.attachment_name || ""),
        "BN": round === "3" ? (attachments.length ? `${attachments.length} photo(s)` : "") : (assignmentData?.round3?.attachment_name || ""),
        "BP": round === "4" ? (attachments.length ? `${attachments.length} photo(s)` : "") : (assignmentData?.round4?.attachment_name || ""),
        "BR": round === "5" ? (attachments.length ? `${attachments.length} photo(s)` : "") : (assignmentData?.round5?.attachment_name || ""),
        // Removed explicit link from N, V, AD as per user request
        
        // Round 1 (G-M)
        "G": round === "1" ? (color || assignmentData.color || "") : (assignmentData.round1?.color || assignmentData.round_1?.color || ""),
        "H": round === "1" ? (givenForFitDate || "") : (assignmentData.round1?.given_for_fit_date || assignmentData.round_1?.given_for_fit_date || ""),
        "I": round === "1" ? (yyyymmddToDdmmyyyy(receivedDate) || "") : (assignmentData.round1?.received_date || assignmentData.round_1?.received_date || ""),
        "J": round === "1" ? (yyyymmddToDdmmyyyy(commentsReceivedDate) || "") : (assignmentData.round1?.comments_date || assignmentData.round1?.comments_received_date || assignmentData.round_1?.comments_received_date || ""),
        "K": round === "1" ? (beforeWash || "") : (assignmentData.round1?.before_wash || assignmentData.round_1?.before_wash || ""),
        "L": round === "1" ? (afterWash || "") : (assignmentData.round1?.after_wash || assignmentData.round_1?.after_wash || ""),
        "M": round === "1" ? (fabricTrims || "") : (assignmentData.round1?.fabric_trims || assignmentData.round_1?.fabric_trims || ""),
        
        // Round 2 (O-U)
        "O": round === "2" ? (color || assignmentData.color || "") : (assignmentData.round2?.color || assignmentData.round_2?.color || ""),
        "P": round === "2" ? (givenForFitDate || "") : (assignmentData.round2?.given_for_fit_date || assignmentData.round_2?.given_for_fit_date || ""),
        "Q": round === "2" ? (yyyymmddToDdmmyyyy(receivedDate) || "") : (assignmentData.round2?.received_date || assignmentData.round_2?.received_date || ""),
        "R": round === "2" ? (yyyymmddToDdmmyyyy(commentsReceivedDate) || "") : (assignmentData.round2?.comments_date || assignmentData.round2?.comments_received_date || assignmentData.round_2?.comments_received_date || ""),
        "S": round === "2" ? (beforeWash || "") : (assignmentData.round2?.before_wash || assignmentData.round_2?.before_wash || ""),
        "T": round === "2" ? (afterWash || "") : (assignmentData.round2?.after_wash || assignmentData.round_2?.after_wash || ""),
        "U": round === "2" ? (fabricTrims || "") : (assignmentData.round2?.fabric_trims || assignmentData.round_2?.fabric_trims || ""),

        // Round 3 (W-AC)
        "W": round === "3" ? (color || assignmentData.color || "") : (assignmentData.round3?.color || assignmentData.round_3?.color || ""),
        "X": round === "3" ? (givenForFitDate || "") : (assignmentData.round3?.given_for_fit_date || assignmentData.round_3?.given_for_fit_date || ""),
        "Y": round === "3" ? (yyyymmddToDdmmyyyy(receivedDate) || "") : (assignmentData.round3?.received_date || assignmentData.round_3?.received_date || ""),
        "Z": round === "3" ? (yyyymmddToDdmmyyyy(commentsReceivedDate) || "") : (assignmentData.round3?.comments_date || assignmentData.round3?.comments_received_date || assignmentData.round_3?.comments_received_date || ""),
        "AA": round === "3" ? (beforeWash || "") : (assignmentData.round3?.before_wash || assignmentData.round_3?.before_wash || ""),
        "AB": round === "3" ? (afterWash || "") : (assignmentData.round3?.after_wash || assignmentData.round_3?.after_wash || ""),
        "AC": round === "3" ? (fabricTrims || "") : (assignmentData.round3?.fabric_trims || assignmentData.round_3?.fabric_trims || ""),

        // Round 4 (AE-AK)
        "AE": round === "4" ? (color || assignmentData.color || "") : (assignmentData.round4?.color || (assignmentData.round_4?.color || "")),
        "AF": round === "4" ? (givenForFitDate || "") : (assignmentData.round4?.given_for_fit_date || (assignmentData.round_4?.given_for_fit_date || "")),
        "AG": round === "4" ? (yyyymmddToDdmmyyyy(receivedDate) || "") : (assignmentData.round4?.received_date || (assignmentData.round_4?.received_date || "")),
        "AH": round === "4" ? (yyyymmddToDdmmyyyy(commentsReceivedDate) || "") : (assignmentData.round4?.comments_date || assignmentData.round4?.comments_received_date || (assignmentData.round_4?.comments_received_date || "")),
        "AI": round === "4" ? (beforeWash || "") : (assignmentData.round4?.before_wash || (assignmentData.round_4?.before_wash || "")),
        "AJ": round === "4" ? (afterWash || "") : (assignmentData.round4?.after_wash || (assignmentData.round_4?.after_wash || "")),
        "AK": round === "4" ? (fabricTrims || "") : (assignmentData.round4?.fabric_trims || (assignmentData.round_4?.fabric_trims || "")),

        // Round 5 (AM-AS)
        "AM": round === "5" ? (color || assignmentData.color || "") : (assignmentData.round5?.color || (assignmentData.round_5?.color || "")),
        "AN": round === "5" ? (givenForFitDate || "") : (assignmentData.round5?.given_for_fit_date || (assignmentData.round_5?.given_for_fit_date || "")),
        "AO": round === "5" ? (yyyymmddToDdmmyyyy(receivedDate) || "") : (assignmentData.round5?.received_date || (assignmentData.round_5?.received_date || "")),
        "AP": round === "5" ? (yyyymmddToDdmmyyyy(commentsReceivedDate) || "") : (assignmentData.round5?.comments_date || assignmentData.round5?.comments_received_date || (assignmentData.round_5?.comments_received_date || "")),
        "AQ": round === "5" ? (beforeWash || "") : (assignmentData.round5?.before_wash || (assignmentData.round_5?.before_wash || "")),
        "AR": round === "5" ? (afterWash || "") : (assignmentData.round5?.after_wash || (assignmentData.round_5?.after_wash || "")),
        "AS": round === "5" ? (fabricTrims || "") : (assignmentData.round5?.fabric_trims || (assignmentData.round_5?.fabric_trims || "")),
        
        "Style No": submissionData.style_number || submissionData.styleNo || "",
        "Style Number": submissionData.style_number || submissionData.styleNo || "",
        "Style N": submissionData.style_number || submissionData.styleNo || "",
        "Type of Sample": submissionData.type_of_sample || submissionData.sampleType || "",
        "Sample Type": submissionData.type_of_sample || submissionData.sampleType || "",
        "Model Name": assignmentData.model_name || assignmentData.modelName || "",
        "Model Email": assignmentData.model_email || assignmentData.modelEmail || "",
        "Size": assignmentData.size || "",
        "Color": color || assignmentData.color || "",
        "Round": String(round),
        "Date Sent": givenForFitDate || assignmentData?.given_for_fit_date || assignmentData?.givenForFitDate || "",
        "Sample Given for Fit Date": givenForFitDate || assignmentData?.given_for_fit_date || assignmentData?.givenForFitDate || "",
        "Comments Date": yyyymmddToDdmmyyyy(commentsReceivedDate),
        "Sample Received Date": yyyymmddToDdmmyyyy(receivedDate),
        "Instructions": submissionData.description || "",
        "Round 2 Edit Link": adminEditR2Link,
        "Round 3 Edit Link": adminEditR3Link,
        "Round 4 Edit Link": adminEditR4Link,
        "Round 5 Edit Link": adminEditR5Link
      };
      
      const sheetResult = await saveToGoogleSheets(sheetPayload);
      if (!sheetResult.success) {
         console.warn("Google Sheets update failed:", sheetResult.error);
         toast.error("Feedback saved locally, but failed to sync to Google Sheet. Please inform the administrator.");
      } else {
         console.log("Feedback successfully synced to Google Sheets");
      }

      // AUTOMATIC EMAIL TRIGGER REMOVED per user request
      // Admin will send next round link manually from the fit history / admin panel
      /*
      if (parseInt(round) < 5) {
        console.log("Next round notification is now manual via Fit History.");
      }
      */

    } catch (error: any) {
      console.error("Submission error:", error);
      toast.error(error.message || 'Failed to submit response');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendNextRoundLink = async () => {
    if (mailing) return;
    setMailing(true);
    
    try {
      const nextRound = parseInt(round) + 1;
      
      // Determine base URL
      let appBaseUrl = window.location.origin;
      const envAppUrl = import.meta.env.VITE_APP_URL;
      
      // Use env URL if set (priority)
      if (envAppUrl && envAppUrl !== 'undefined' && envAppUrl.length > 5) {
        console.log("ModelView: Using VITE_APP_URL for email:", envAppUrl);
        appBaseUrl = envAppUrl;
      }

      if (appBaseUrl.endsWith('/')) {
        appBaseUrl = appBaseUrl.slice(0, -1);
      }
      
      const modelFeedbackBaseUrl = appBaseUrl;
      console.log("ModelView: Mail generation base URL:", modelFeedbackBaseUrl);

      const styleParam = encodeURIComponent(submissionData.style_number || submissionData.styleNo || '');
      const sampleParam = encodeURIComponent(submissionData.type_of_sample || submissionData.sampleType || '');
      const nameParam = encodeURIComponent(assignmentData.model_name || assignmentData.modelName || '');
      const emailParam = encodeURIComponent(assignmentData.model_email || assignmentData.modelEmail || '');
      const sizeParam = encodeURIComponent(assignmentData.size || '');
      const colorParam = encodeURIComponent(color || assignmentData.color || '');
      const givenParam = encodeURIComponent(givenForFitDate || '');
      const fastParams = `&styleNo=${styleParam}&sampleType=${sampleParam}&modelName=${nameParam}&modelEmail=${emailParam}&size=${sizeParam}&color=${colorParam}&givenDate=${givenParam}`;

      const nextRoundLink = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${assignmentId}&round=${nextRound}${fastParams}`;
      
      const mailPayload = {
        type: 'SEND_MAIL',
        modelEmail: assignmentData.model_email || assignmentData.modelEmail,
        modelName: assignmentData.model_name || assignmentData.modelName,
        email: assignmentData.model_email || assignmentData.modelEmail,
        recipientEmail: assignmentData.model_email || assignmentData.modelEmail,
        recipient_email: assignmentData.model_email || assignmentData.modelEmail,
        recipient: assignmentData.model_email || assignmentData.modelEmail,
        model_email:  assignmentData.model_email || assignmentData.modelEmail,
        senderEmail: submissionData.submitted_by || 'Admin',
        senderName: "Fit System Notification",
        styleNo: submissionData.style_number || submissionData.styleNo,
        round: String(round),
        date: receivedDate,
        beforeWash: beforeWash,
        afterWash: afterWash,
        responseUrl: nextRound < 6 ? nextRoundLink : "",
        link: nextRound < 6 ? nextRoundLink : "", // Adding both link and responseUrl
        tabName: submissionData.series || "General"
      };

      toast.promise(saveToGoogleSheets(mailPayload), {
        loading: 'Sending link to your email...',
        success: 'Email sent successfully!',
        error: 'Failed to send email. You can still use the link columns in the sheet.'
      });
      
    } catch (error) {
      console.error("Mail error:", error);
    } finally {
      setMailing(false);
    }
  };

  const handlePrintReport = () => {
    window.print();
  };

  const handleDownloadHtml = () => {
    const htmlContent = generateSoieReportHtml({
      submissionData,
      assignmentData,
      round,
      sampleColor: color || assignmentData?.color || '-',
      sampleGivenFitDate: formatDisplayDate(givenForFitDate),
      sampleReceivedDate: formatDisplayDate(receivedDate),
      commentsDate: formatDisplayDate(commentsReceivedDate),
      fitBeforeWash: beforeWash,
      fitAfterWash: afterWash,
      commentsFabricTrims: fabricTrims,
      attachments
    });

    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const styleNo = (submissionData?.style_number || 'Style').replace(/[^a-zA-Z0-9_-]/g, '_');
    const model = (assignmentData?.model_name || 'Model').replace(/[^a-zA-Z0-9_-]/g, '_');
    a.download = `SOIE_Feedback_Round${round}_${styleNo}_${model}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success('Downloaded feedback report file!');
  };

  const handleCopyReportText = () => {
    const roundOrd = getRoundOrdinal(round);
    const model = assignmentData?.model_name || 'Model';
    const styleNo = submissionData?.style_number || '-';
    const desc = submissionData?.description || '-';
    const sz = assignmentData?.size || '-';
    const clr = color || assignmentData?.color || '-';
    const givenDate = formatDisplayDate(givenForFitDate);
    const recDate = formatDisplayDate(receivedDate);
    const commDate = formatDisplayDate(commentsReceivedDate);

    const textReport = `SOIE FIT AUDIT • ${roundOrd} ROUND EVALUATION
Quality Feedback Update
Model: ${model}

Model Name: ${model}
Type of Sample: ${submissionData?.type_of_sample || '1st Fit Sample'}

Sample Specifications:
Style no: ${styleNo}
Description: ${desc}
Size: ${sz}
Sample color: ${clr}
Sample given for Fit date: ${givenDate}

${getRoundName(round)} Fit & Wash Evaluation:
Sample received date: ${recDate}
Comments Date: ${commDate}
Fit comments before wash: ${beforeWash || 'No remarks noted'}
Fit comments after wash: ${afterWash || 'No remarks noted'}
Comments on fabric / trims: ${fabricTrims || 'No remarks noted'}

"Thanks for your feedback. Your valuable feedback is essential for our continuous improvement and service excellence."

Warm regards,
Deepika
Sr.Designer
SOIE • Ginza Industries Limited
designer02@soie.in`;

    navigator.clipboard.writeText(textReport);
    toast.success('Feedback report copied to clipboard!');
  };

  if ((!supabaseUrl || !supabaseAnonKey) && !submissionData && !assignmentData && !loading) {
    return (
      <div className="max-w-2xl mx-auto p-4">
        <Card className="border-destructive/50 bg-destructive/5">
          <CardHeader>
            <CardTitle className="text-destructive flex items-center gap-2">
              <Info className="w-5 h-5" />
              Configuration Missing
            </CardTitle>
            <CardDescription>
              Database credentials are not set. The administrator needs to configure the application.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const dateSentFormatted = givenForFitDate || 
    assignmentData?.given_for_fit_date || 
    assignmentData?.givenForFitDate || 
    '-';

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] p-8 space-y-3">
        <Loader2 className="w-9 h-9 animate-spin text-primary" />
        <p className="text-sm font-medium text-slate-600">Opening feedback form...</p>
        <p className="text-xs text-slate-400">Loading details for Round {round}...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-lg mx-auto p-8 text-center bg-white rounded-xl shadow-sm border mt-10 space-y-4">
        <div className="h-16 w-16 bg-destructive/10 rounded-full flex items-center justify-center mx-auto">
          <Info className="h-8 w-8 text-destructive" />
        </div>
        <h2 className="text-xl font-bold text-slate-900">Oops!</h2>
        <p className="text-slate-500">{error}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>Retry</Button>
      </div>
    );
  }

  if (!submissionData || !assignmentData) {
    return (
      <div className="max-w-lg mx-auto p-8 text-center bg-white rounded-xl shadow-sm border mt-10">
        <p className="text-slate-500">Invalid link or assignment not found.</p>
      </div>
    );
  }

  if (isTabClosed) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-xl p-6 sm:p-8 text-center space-y-5 animate-in fade-in duration-300">
          <div className="h-16 w-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-sm">
            <CheckCircle2 className="h-9 w-9" />
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-bold text-slate-900">Feedback Safely Saved!</h2>
            <p className="text-sm text-slate-600">
              Your feedback for <strong>{getRoundName(round)}</strong> ({submissionData?.style_number || 'Style'}) has been recorded in the audit records and Google Sheet.
            </p>
          </div>
          <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 text-left space-y-2 text-xs text-slate-600">
            <p className="font-semibold text-slate-800">You can now safely exit this page:</p>
            <p>• <strong>On Mobile:</strong> Swipe up or tap your browser tab icon to close this tab.</p>
            <p>• <strong>On Computer:</strong> Press <kbd className="px-1.5 py-0.5 bg-white border rounded text-[11px]">Ctrl+W</kbd> (or <kbd className="px-1.5 py-0.5 bg-white border rounded text-[11px]">Cmd+W</kbd>) to close.</p>
          </div>
          <div className="pt-2 flex flex-col gap-2">
            <Button
              variant="outline"
              onClick={() => setIsTabClosed(false)}
              className="w-full text-xs h-10 border-slate-300 text-slate-700 hover:bg-slate-50 font-medium"
            >
              ← Back to My Feedback Report
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (completed) {
    return (
      <div className="max-w-4xl mx-auto p-4 md:p-8 space-y-6 animate-in fade-in duration-300">
        {/* Success Banner (Hidden during Print) */}
        <div className="no-print bg-emerald-50 border border-emerald-200 rounded-2xl p-6 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="h-12 w-12 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-emerald-950">Submission Successful!</h2>
              <p className="text-sm text-emerald-800">
                Thank you! Your feedback for <strong>{getRoundName(round)}</strong> has been recorded in the system.
              </p>
              <p className="text-xs text-emerald-700">
                The tracking sheet and audit records have been updated automatically. You can save or print your feedback below before closing this tab.
              </p>
            </div>
          </div>

          {/* Quick Close Button */}
          <div className="flex items-center gap-2 w-full md:w-auto">
            <Button
              variant="outline"
              onClick={() => {
                try {
                  window.close();
                  window.self.close();
                } catch (e) {}
                setIsTabClosed(true);
              }}
              className="w-full md:w-auto border-emerald-300 hover:bg-emerald-100 text-emerald-900 text-xs h-10 px-5 font-bold shadow-xs cursor-pointer"
            >
              Close Tab
            </Button>
          </div>
        </div>

        {/* Action Controls Toolbar (Hidden during Print) */}
        <div className="no-print bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Badge className="bg-slate-900 text-white hover:bg-slate-800 px-3 py-1 text-xs font-semibold">
              Quality Feedback Update
            </Badge>
            <span className="text-xs text-slate-500 hidden sm:inline">
              Download your signed copy anytime
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={handlePrintReport}
              className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs h-10 px-4 font-semibold shadow-sm flex items-center gap-2"
            >
              <Printer className="w-4 h-4" />
              Download / Print PDF
            </Button>

            <Button
              variant="outline"
              onClick={handleDownloadHtml}
              className="border-slate-300 text-slate-700 hover:bg-slate-50 text-xs h-10 px-3.5 flex items-center gap-1.5"
            >
              <Download className="w-4 h-4 text-slate-500" />
              Save File (.html)
            </Button>

            <Button
              variant="outline"
              onClick={handleCopyReportText}
              className="border-slate-300 text-slate-700 hover:bg-slate-50 text-xs h-10 px-3.5 flex items-center gap-1.5"
            >
              <Copy className="w-4 h-4 text-slate-500" />
              Copy Text
            </Button>

            {parseInt(round) < 5 && (
              <Button
                variant="outline"
                onClick={handleSendNextRoundLink}
                disabled={mailing}
                className="border-indigo-200 text-indigo-700 hover:bg-indigo-50 text-xs h-10 px-3.5 flex items-center gap-1.5"
              >
                {mailing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                Email Round {parseInt(round) + 1} Link
              </Button>
            )}
          </div>
        </div>

        {/* The Exact Printable Feedback Report Card */}
        <div className="soie-print-zone">
          <SoieFeedbackReportCard
            submissionData={submissionData}
            assignmentData={assignmentData}
            round={round}
            sampleColor={color || assignmentData?.color || '-'}
            sampleGivenFitDate={formatDisplayDate(givenForFitDate)}
            sampleReceivedDate={formatDisplayDate(receivedDate)}
            commentsDate={formatDisplayDate(commentsReceivedDate)}
            fitBeforeWash={beforeWash}
            fitAfterWash={afterWash}
            commentsFabricTrims={fabricTrims}
            attachments={attachments}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto p-4 md:p-8 space-y-6">
      {/* Non-blocking background sync indicator */}
      {isSyncing && (
        <div className="fixed top-0 left-0 right-0 h-1 bg-indigo-100/70 overflow-hidden z-50 pointer-events-none" title="Syncing fresh updates...">
          <div className="h-full bg-indigo-600 animate-pulse w-full" />
        </div>
      )}
      {/* Unlocked for Correction Banner */}
      {isReopenedForEdit && !hasExistingSubmission && (
        <div className="no-print bg-amber-50 border border-amber-300 rounded-2xl p-4 shadow-sm flex items-start gap-3">
          <div className="h-9 w-9 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0 mt-0.5">
            <Unlock className="w-4 h-4" />
          </div>
          <div>
            <p className="text-sm font-bold text-amber-950">
              Re-opened for Correction ({getRoundName(round)})
            </p>
            <p className="text-xs text-amber-800 mt-0.5">
              Your coordinator unlocked this link so you can correct your feedback. Your previous details are pre-filled below — once you submit again, this form will lock automatically.
            </p>
          </div>
        </div>
      )}

      {/* Locked Submission Banner & Report Preview Toggle */}
      {hasExistingSubmission && (
        <div className="no-print bg-emerald-50/95 border border-emerald-200 rounded-2xl p-4 md:p-5 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                <Lock className="w-4 h-4" />
              </div>
              <div>
                <p className="text-sm font-bold text-emerald-950">
                  Feedback Submitted &amp; Locked ({getRoundName(round)})
                </p>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Thank you! Your feedback for this round has already been submitted. This link is now read-only and cannot be edited or resubmitted.
                </p>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => setShowReportPreview(!showReportPreview)}
              className="border-emerald-300 text-emerald-950 bg-white hover:bg-emerald-100/70 shrink-0 text-xs h-9 px-3.5 flex items-center gap-1.5 font-medium self-start sm:self-auto cursor-pointer"
            >
              {showReportPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showReportPreview ? 'Hide Report Preview' : 'View / Download Report'}
            </Button>
          </div>

          {/* Expanded Report Preview & Actions */}
          {showReportPreview && (
            <div className="pt-3 border-t border-emerald-200/70 space-y-4 animate-in fade-in duration-200">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  onClick={handlePrintReport}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs h-8 px-3 font-medium flex items-center gap-1.5 shadow-sm"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Download PDF
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleDownloadHtml}
                  className="bg-white border-slate-300 text-slate-700 text-xs h-8 px-3 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  Save File (.html)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleCopyReportText}
                  className="bg-white border-slate-300 text-slate-700 text-xs h-8 px-3 flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  Copy Text
                </Button>
              </div>

              <div className="soie-print-zone">
                <SoieFeedbackReportCard
                  submissionData={submissionData}
                  assignmentData={assignmentData}
                  round={round}
                  sampleColor={color || assignmentData?.color || '-'}
                  sampleGivenFitDate={formatDisplayDate(givenForFitDate)}
                  sampleReceivedDate={formatDisplayDate(receivedDate)}
                  commentsDate={formatDisplayDate(commentsReceivedDate)}
                  fitBeforeWash={beforeWash}
                  fitAfterWash={afterWash}
                  commentsFabricTrims={fabricTrims}
                  attachments={attachments}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Header Image and Box */}
      <Card className="border-0 shadow-sm bg-white overflow-hidden">
        <a href="https://ibb.co/dsWLS09q" target="_blank" rel="noopener noreferrer" className="block outline-none">
          <img 
            src="https://i.ibb.co/1Yvd3fV5/Chat-GPT-Image-May-15-2026-11-52-16-AM.png" 
            alt="Intimate Apparel Feedback" 
            className="w-full h-40 object-cover block bg-slate-50 hover:opacity-95 transition-opacity"
            loading="eager"
            referrerPolicy="no-referrer"
          />
        </a>
        <CardHeader className="bg-slate-50/50 border-b">
          <div className="flex justify-between items-center">
            <div>
              <CardTitle className="text-2xl font-normal">Bio Model Feedback</CardTitle>
              <CardDescription>Details for style {submissionData.style_number}</CardDescription>
            </div>
            <Badge variant="outline" className="bg-white border-primary/20 text-primary px-3 py-1">
              Round {round}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="pt-6 space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-y-6 gap-x-4">
            <div className="space-y-1">
              <span className="text-[10px] uppercase text-slate-400 font-bold tracking-wider">Model Name</span>
              <p className="font-medium text-sm text-slate-900">{assignmentData.model_name}</p>
            </div>
            <div className="space-y-1">
              <span className="text-[10px] uppercase text-slate-400 font-bold tracking-wider">Type of Sample</span>
              <p className="font-medium text-sm text-slate-900">{submissionData.type_of_sample}</p>
            </div>
            <div className="space-y-1">
              <span className="text-[10px] uppercase text-slate-400 font-bold tracking-wider">Style No</span>
              <p className="font-medium text-sm text-primary font-mono">{submissionData.style_number}</p>
            </div>
            <div className="space-y-1">
              <span className="text-[10px] uppercase text-slate-400 font-bold tracking-wider">Size</span>
              <p className="font-medium text-sm text-slate-900 font-semibold">{assignmentData.size || '-'}</p>
            </div>
            <div className="space-y-1">
              <span className="text-[10px] uppercase text-slate-400 font-bold tracking-wider">Color</span>
              <p className="font-medium text-sm text-slate-900 font-semibold">{color || assignmentData.color || '-'}</p>
            </div>
            <div className="space-y-1">
              <span className="text-[10px] uppercase text-slate-400 font-bold tracking-wider">Sample Given for Fit Date</span>
              <p className="font-medium text-sm text-slate-900">{givenForFitDate || '-'}</p>
            </div>
          </div>
          {submissionData.description && (
            <div className="pt-4 border-t space-y-1">
              <span className="text-[10px] uppercase text-slate-400 font-bold tracking-wider">Instructions / Description</span>
              <p className="text-sm text-slate-600 italic">"{submissionData.description}"</p>
            </div>
          )}

          {/* Sample Product Garment Photo (Attached in Main Form) */}
          {sampleGarmentPhoto && (
            <div className="pt-4 border-t">
              <div className="p-3.5 bg-indigo-50/60 rounded-xl border border-indigo-200 flex flex-col sm:flex-row items-center gap-4">
                <div 
                  onClick={() => handleOpenZoom(sampleGarmentPhoto)}
                  className="relative group cursor-pointer w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden border-2 border-indigo-300 shadow-sm shrink-0 bg-white"
                  title="Click to Zoom Sample Photo"
                >
                  <img 
                    src={sampleGarmentPhoto} 
                    alt="Sample Product Garment" 
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform" 
                  />
                  <div className="absolute inset-0 bg-black/35 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <ZoomIn className="w-6 h-6 text-white" />
                  </div>
                </div>

                <div className="space-y-1 text-center sm:text-left min-w-0">
                  <Badge className="bg-indigo-600 text-white text-[10px] font-bold">
                    📸 Product Sample Garment Photo
                  </Badge>
                  <h4 className="text-sm font-bold text-slate-900">
                    Sample Photo for Style {submissionData.style_number}
                  </h4>
                  <p className="text-xs text-slate-600">
                    Please inspect this sample photo while assessing the fit, fabric feel, and trims.
                  </p>
                  <button 
                    type="button" 
                    onClick={() => handleOpenZoom(sampleGarmentPhoto)} 
                    className="text-xs text-indigo-700 hover:text-indigo-900 font-semibold underline flex items-center gap-1 mx-auto sm:mx-0 pt-0.5"
                  >
                    <Maximize2 className="w-3.5 h-3.5" /> Click Photo to Zoom in High Resolution
                  </button>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Response Form */}
      <form onSubmit={handleSubmit} className="space-y-6">
        <Card className="shadow-lg border-2 border-primary/5">
          <CardHeader className="border-b bg-white">
            <CardTitle className="text-lg">Response Form</CardTitle>
            <CardDescription>
              {hasExistingSubmission
                ? 'Read-only view — feedback for this round has already been submitted and locked.'
                : 'Fill in the fitting details below'}
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-6 space-y-6">
            <div className="grid md:grid-cols-2 gap-6">
              <div className="space-y-2 md:col-span-2">
                <Label className="flex items-center gap-2 text-slate-700 font-bold">
                  <CalendarIcon className="w-4 h-4 text-primary" />
                  Sample Given for Fit Date (Read-only)
                </Label>
                <Input 
                  value={givenForFitDate || '-'}
                  readOnly
                  placeholder="DD/MM/YYYY"
                  className="border-primary/20 bg-slate-50 text-slate-600 cursor-not-allowed font-medium shadow-none focus-visible:ring-0"
                />
              </div>
              {parseInt(round) > 1 && (
                <div className="space-y-2 md:col-span-2">
                  <Label className="flex items-center gap-2 text-slate-700 font-bold">
                    <Info className="w-4 h-4 text-primary" />
                    Updated Color for Round {round} *
                  </Label>
                  <Input 
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                    placeholder="Enter new color name..."
                    className={`border-primary/20 focus:border-primary ${hasExistingSubmission ? 'bg-slate-50 text-slate-600 cursor-not-allowed' : ''}`}
                    disabled={hasExistingSubmission}
                    readOnly={hasExistingSubmission}
                    required
                  />
                </div>
              )}
              <div className="space-y-2">
                <Label className="flex items-center gap-2 text-slate-700">
                  <CalendarIcon className="w-4 h-4 text-primary" />
                  Sample Received Date *
                </Label>
                <Input 
                  type="date"
                  value={receivedDate}
                  onChange={(e) => setReceivedDate(e.target.value)}
                  className={`border-primary/20 focus:border-primary ${hasExistingSubmission ? 'bg-slate-50 text-slate-600 cursor-not-allowed' : ''}`}
                  disabled={hasExistingSubmission}
                  readOnly={hasExistingSubmission}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label className="flex items-center gap-2 text-slate-700 font-medium">
                  <MessageSquare className="w-4 h-4 text-primary" />
                  Comments Date *
                </Label>
                <Input 
                  type="date"
                  value={commentsReceivedDate}
                  onChange={(e) => setCommentsReceivedDate(e.target.value)}
                  className={`border-primary/20 focus:border-primary ${hasExistingSubmission ? 'bg-slate-50 text-slate-600 cursor-not-allowed' : ''}`}
                  disabled={hasExistingSubmission}
                  readOnly={hasExistingSubmission}
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-slate-700">Fit comments before wash *</Label>
              <Textarea 
                placeholder="Enter comments..." 
                value={beforeWash}
                onChange={(e) => setBeforeWash(e.target.value)}
                className={`min-h-[100px] resize-none ${hasExistingSubmission ? 'bg-slate-50 text-slate-600 cursor-not-allowed' : ''}`}
                disabled={hasExistingSubmission}
                readOnly={hasExistingSubmission}
                required
              />
            </div>

            <div className="space-y-2">
              <Label className="text-slate-700">Fit comments after wash *</Label>
              <Textarea 
                placeholder="Enter comments..." 
                value={afterWash}
                onChange={(e) => setAfterWash(e.target.value)}
                className={`min-h-[100px] resize-none ${hasExistingSubmission ? 'bg-slate-50 text-slate-600 cursor-not-allowed' : ''}`}
                disabled={hasExistingSubmission}
                readOnly={hasExistingSubmission}
                required
              />
            </div>

            <div className="space-y-2">
              <Label className="text-slate-700">Comments on fabric / trims *</Label>
              <Textarea 
                placeholder="Enter comments..." 
                value={fabricTrims}
                onChange={(e) => setFabricTrims(e.target.value)}
                className={`min-h-[100px] resize-none ${hasExistingSubmission ? 'bg-slate-50 text-slate-600 cursor-not-allowed' : ''}`}
                disabled={hasExistingSubmission}
                readOnly={hasExistingSubmission}
                required
              />
            </div>

            {/* Attachments Section */}
            <div className="space-y-3 pt-4 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-2 text-slate-700 font-medium text-base">
                  <Paperclip className="w-4 h-4 text-primary" />
                  Fit Photos & Attachments (Optional)
                </Label>
                <Badge variant="outline" className="text-xs bg-slate-50 text-slate-600">
                  {attachments.length} attached
                </Badge>
              </div>
              <p className="text-xs text-slate-500">
                Upload fit pictures, garment details, before/after wash comparison, or trims issues (JPG, PNG, WEBP, PDF - max 10MB per file).
              </p>

              {/* Native Mobile & Desktop Upload Controls (hidden once submitted & locked) */}
              {!hasExistingSubmission && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Option 1: Native Mobile Camera Capture */}
                    <div className="relative overflow-hidden flex items-center justify-center gap-2.5 px-4 py-3.5 bg-indigo-50 hover:bg-indigo-100 active:bg-indigo-200 border-2 border-indigo-200 text-indigo-900 rounded-xl cursor-pointer transition-all shadow-xs group">
                      <Camera className="w-5 h-5 text-indigo-600 shrink-0 pointer-events-none group-hover:scale-110 transition-transform" />
                      <div className="text-left pointer-events-none">
                        <p className="text-xs font-bold leading-tight">Take Photo (Camera)</p>
                        <p className="text-[10px] text-indigo-700">Open mobile camera directly</p>
                      </div>
                      <input 
                        id="mobile-camera-capture"
                        type="file" 
                        accept="image/*" 
                        capture="environment"
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-30"
                        disabled={uploadingFiles || hasExistingSubmission}
                        onChange={(e) => {
                          handleFileUpload(e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </div>

                    {/* Option 2: Gallery or File Picker */}
                    <div className="relative overflow-hidden flex items-center justify-center gap-2.5 px-4 py-3.5 bg-white hover:bg-slate-50 active:bg-slate-100 border-2 border-slate-300 text-slate-800 rounded-xl cursor-pointer transition-all shadow-xs group">
                      <ImageIcon className="w-5 h-5 text-slate-600 shrink-0 pointer-events-none group-hover:scale-110 transition-transform" />
                      <div className="text-left pointer-events-none">
                        <p className="text-xs font-bold leading-tight">Upload from Gallery / Files</p>
                        <p className="text-[10px] text-slate-500">Pick 1 or multiple photos (JPG, PNG)</p>
                      </div>
                      <input 
                        id="mobile-gallery-picker"
                        type="file" 
                        multiple 
                        accept="image/*,application/pdf"
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-30"
                        disabled={uploadingFiles || hasExistingSubmission}
                        onChange={(e) => {
                          handleFileUpload(e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </div>

                  {/* Option 3: Unified Tap to Browse or Drag & Drop Zone (Works on Mobile & Desktop) */}
                  <div 
                    className="relative overflow-hidden border-2 border-dashed border-indigo-200 hover:border-indigo-400 active:border-indigo-500 rounded-xl p-3.5 text-center bg-indigo-50/30 hover:bg-indigo-50/60 flex items-center justify-center gap-2.5 cursor-pointer transition-colors"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (e.dataTransfer.files) {
                        handleFileUpload(e.dataTransfer.files);
                      }
                    }}
                  >
                    {uploadingFiles ? (
                      <Loader2 className="w-5 h-5 animate-spin text-indigo-600 pointer-events-none" />
                    ) : (
                      <UploadCloud className="w-5 h-5 text-indigo-500 pointer-events-none" />
                    )}
                    <div className="pointer-events-none text-left sm:text-center">
                      <p className="text-xs font-medium text-slate-700">
                        {uploadingFiles ? 'Optimizing & attaching photos...' : 'Tap to browse or drag & drop files here'}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        Works on mobile and PC • JPG, PNG, WEBP auto-compressed in HD
                      </p>
                    </div>
                    <input 
                      type="file" 
                      multiple 
                      accept="image/*,application/pdf"
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-30"
                      disabled={uploadingFiles || hasExistingSubmission}
                      onChange={(e) => {
                        handleFileUpload(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Attachment Preview Grid */}
              {attachments.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-2">
                  {attachments.map((att) => {
                    const isImg = (att.dataUrl || (att as any).url) && (!att.type || att.type.startsWith('image/'));
                    return (
                      <div 
                        key={att.id} 
                        onClick={() => {
                          if (isImg) {
                            handleOpenZoom(att.id || att.dataUrl || (att as any).url || '');
                          }
                        }}
                        className={`relative group rounded-lg border border-slate-200 bg-white overflow-hidden shadow-sm flex flex-col transition-all ${
                          isImg ? 'cursor-pointer hover:border-indigo-400 hover:shadow-md' : ''
                        }`}
                      >
                        {isImg ? (
                          <div className="h-28 w-full bg-slate-100 overflow-hidden relative group">
                            <img 
                              src={att.dataUrl || (att as any).url} 
                              alt={att.name} 
                              className="w-full h-full object-cover transition-transform group-hover:scale-105 duration-200"
                            />
                            {/* Hover overlay indicating click to zoom */}
                            <div className="absolute inset-0 bg-slate-950/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5 text-white">
                              <ZoomIn className="w-5 h-5 text-indigo-200" />
                              <span className="text-xs font-semibold drop-shadow-xs">Click to Zoom</span>
                            </div>
                            <div className="absolute bottom-1 left-1 bg-black/60 backdrop-blur-xs text-white rounded px-1.5 py-0.5 text-[9px] flex items-center gap-1 font-medium pointer-events-none">
                              <Maximize2 className="w-2.5 h-2.5" />
                              Zoom
                            </div>
                          </div>
                        ) : (
                          <div className="h-28 w-full bg-slate-50 flex flex-col items-center justify-center p-2 text-slate-400">
                            <FileText className="w-8 h-8 text-primary/70 mb-1" />
                            <span className="text-[10px] font-mono uppercase font-bold text-slate-500">PDF Document</span>
                          </div>
                        )}
                        <div className="p-2 flex flex-col justify-between flex-1 bg-white">
                          <p className="text-[11px] font-medium text-slate-700 truncate" title={att.name}>
                            {att.name}
                          </p>
                          <p className="text-[10px] text-slate-400 flex items-center justify-between">
                            <span>
                              {att.size < 1024 * 1024 
                                ? `${Math.round(att.size / 1024)} KB` 
                                : `${(att.size / (1024 * 1024)).toFixed(1)} MB`}
                            </span>
                            {isImg && (
                              <span className="text-indigo-600 font-semibold text-[9px] flex items-center gap-0.5">
                                <ZoomIn className="w-2.5 h-2.5" />
                                HD Zoom
                              </span>
                            )}
                          </p>
                        </div>
                        {!hasExistingSubmission && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeAttachment(att.id);
                            }}
                            className="absolute top-1 right-1 h-6 w-6 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-destructive transition-colors shadow-sm z-10"
                            title="Remove attachment"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {hasExistingSubmission ? (
          <div className="w-full rounded-xl bg-emerald-50 border border-emerald-200 px-5 py-4 text-center space-y-1">
            <p className="text-sm font-bold text-emerald-900 flex items-center justify-center gap-2">
              <Lock className="w-4 h-4 text-emerald-700" />
              Response Locked — Already Submitted for Round {round}
            </p>
            <p className="text-xs text-emerald-700">
              You have already submitted feedback using this link. Contact your SOIE coordinator if any correction is needed.
            </p>
          </div>
        ) : (
          <Button 
            type="submit" 
            className="w-full h-12 text-lg font-medium shadow-md shadow-primary/20 hover:shadow-lg transition-all"
            disabled={submitting}
          >
            {submitting ? (
              <div className="flex items-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin" />
                Submitting Feedback...
              </div>
            ) : isReopenedForEdit ? (
              "Update & Re-submit Feedback"
            ) : (
              "Complete Response"
            )}
          </Button>
        )}
      </form>

      {/* Full-screen photo zoom modal for attachments */}
      <ImageZoomModal
        isOpen={zoomModalOpen}
        onClose={() => setZoomModalOpen(false)}
        images={zoomableImages}
        initialIndex={zoomModalIndex}
      />
    </div>
  );
}
