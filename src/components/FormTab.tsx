import React, { useState, useEffect } from 'react';
import { supabase, supabaseUrl, supabaseAnonKey } from '../lib/supabase';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Label } from './ui/label';
import { Plus, Trash2, Send, Loader2, Info, RefreshCw, User, Camera, Paperclip, Image as ImageIcon, ZoomIn, X, ChevronDown, Check } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from './ui/badge';
import { getSeriesFromStyleNumber, getDeterministicId, PRESET_SHEET_TABS, SAMPLE_PHOTO_COLUMNS } from '../lib/series-utils';
import { v4 as uuidv4 } from 'uuid';
import { saveToGoogleSheets } from '../services/googleSheetsService';
import { ImageZoomModal } from './ImageZoomModal';
import { db, auth, safeFirestoreWrite, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from '../lib/firebase';
import { doc, setDoc, getDoc, getDocs, deleteDoc, collection, query, where, serverTimestamp } from 'firebase/firestore';

interface ModelListItem {
  id: string;
  name: string;
  email: string;
}

interface AssignmentRow {
  id: string;
  modelId: string;
  modelName: string;
  modelEmail: string;
  color: string;
  size: string;
  givenForFitDate: string;
  round1Data?: any;
  round2Data?: any;
  round3Data?: any;
  round4Data?: any;
  round5Data?: any;
}

interface FormTabProps {
  key?: string;
  modelPool: ModelListItem[];
  loadingModels: boolean;
  refreshModels: () => Promise<void>;
  onResetNewForm?: () => void;
}

const hasRoundAssignmentData = (rd: any): boolean => {
  if (!rd || typeof rd !== 'object') return false;
  return Boolean(
    rd.given_for_fit_date ||
      rd.color ||
      rd.link ||
      rd.sheet_synced ||
      rd.email_sent ||
      rd.received_date ||
      rd.fit_date ||
      rd.comments_date ||
      rd.comments_received_date ||
      rd.before_wash ||
      rd.after_wash ||
      rd.fabric_trims ||
      rd.feedback ||
      rd.comments ||
      rd.submitted_at ||
      (Array.isArray(rd.attachments) && rd.attachments.length > 0)
  );
};

export function FormTab({ modelPool, loadingModels, refreshModels, onResetNewForm }: FormTabProps) {
  const [typeOfSample, setTypeOfSample] = useState('');
  const [styleNo, setStyleNo] = useState('');
  const [description, setDescription] = useState('');
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [sharedColor, setSharedColor] = useState('');
  const [sharedSize, setSharedSize] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [lastSubmission, setLastSubmission] = useState<any>(null);
  const [editMode, setEditMode] = useState(false);
  const [currentRound, setCurrentRound] = useState('1');
  const [existingSubmissionId, setExistingSubmissionId] = useState<string | null>(null);
  const [user, setUser] = useState<any>(null);
  const [deletedAssignmentIds, setDeletedAssignmentIds] = useState<string[]>([]);
  const [deletedModelNames, setDeletedModelNames] = useState<Record<string, string>>({});
  const [confirmDeleteUnchecked, setConfirmDeleteUnchecked] = useState(false);
  const [showConfirmClear, setShowConfirmClear] = useState(false);
  const [notifyModelsOnUpdate, setNotifyModelsOnUpdate] = useState<boolean>(true);

  // Sheet Tab Selection state
  const [selectedTabName, setSelectedTabName] = useState<string>('');
  const [isCustomTab, setIsCustomTab] = useState<boolean>(false);
  const [customTabName, setCustomTabName] = useState<string>('');
  const [showTabSelector, setShowTabSelector] = useState<boolean>(false);

  // Sample photo attachment state
  const [samplePhoto, setSamplePhoto] = useState<{
    name: string;
    dataUrl: string;
    size: number;
    type: string;
  } | null>(null);
  const [sampleZoomOpen, setSampleZoomOpen] = useState<boolean>(false);
  const [uploadingSample, setUploadingSample] = useState<boolean>(false);

  const cameraInputRef = React.useRef<HTMLInputElement>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  // Handle sample photo upload or camera capture
  const handleSamplePhotoChange = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (file.size > 20 * 1024 * 1024) {
      toast.error("File is too large (max 20MB)");
      return;
    }
    setUploadingSample(true);
    try {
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
            const compressed = canvas.toDataURL('image/jpeg', 0.82);
            setSamplePhoto({
              name: file.name || `sample_${styleNo || 'garment'}.jpg`,
              dataUrl: compressed,
              size: Math.round((compressed.length * 3) / 4),
              type: 'image/jpeg'
            });
            toast.success("Sample garment photo attached!");
          } else {
            setSamplePhoto({
              name: file.name,
              dataUrl: e.target?.result as string,
              size: file.size,
              type: file.type || 'image/jpeg'
            });
            toast.success("Sample photo attached!");
          }
          setUploadingSample(false);
        };
        img.onerror = () => {
          toast.error("Invalid image file");
          setUploadingSample(false);
        };
        img.src = e.target?.result as string;
      };
      reader.readAsDataURL(file);
    } catch (err) {
      console.error("Error processing sample photo:", err);
      toast.error("Failed to read image file");
      setUploadingSample(false);
    }
  };

  // Sync detected sheet tab when styleNo changes if user has not picked a specific custom tab
  useEffect(() => {
    if (styleNo && !editMode && !isCustomTab) {
      const autoSeries = getSeriesFromStyleNumber(styleNo);
      if (!selectedTabName || selectedTabName === 'General') {
        setSelectedTabName(autoSeries);
      }
    }
  }, [styleNo, editMode]);

  // Listen for Style No changes to auto-detect existing submissions
  useEffect(() => {
    const timer = setTimeout(() => {
      if (styleNo && styleNo.length > 3 && !editMode) {
        checkExistingStyle();
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [styleNo]);

  const checkExistingStyle = async () => {
    const series = getSeriesFromStyleNumber(styleNo);
    const { data } = await supabase
      .from('submissions')
      .select('id')
      .eq('style_number', styleNo.trim())
      .eq('series', series || 'General')
      .maybeSingle();

    if (data && data.id) {
      toast.info(`Found existing submission for ${styleNo}. Switching to Update Mode.`, {
        action: {
          label: "Load Data",
          onClick: () => {
            setEditMode(true);
            setExistingSubmissionId(data.id);
            loadExistingSubmission(data.id, '1');
          }
        }
      });
    }
  };

  // Listen for Auth changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser: any) => {
      setUser(currentUser);
    });
    return () => unsubscribe();
  }, []);

  // No auto-syncing useEffect here anymore. 
  // Shared values will be used as defaults when toggleModelSelection adds a new model.

  const handleLogin = async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
      toast.success("Signed in successfully");
    } catch (error: any) {
      console.error("Login failed:", error);
      if (error.code === 'auth/unauthorized-domain') {
        toast.error("Domain unauthorized. Please add this domain to your Firebase Console -> Authentication -> Authorized Domains.");
      } else {
        toast.error("Cloud not sign in with Google: " + (error.message || "Unknown error"));
      }
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      toast.success("Signed out");
    } catch (error) {
      console.error("Logout failed:", error);
    }
  };

  // Fetch existing data if in edit mode
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const submissionId = params.get('submissionId');
    const round = params.get('round') || '1';

    if (mode === 'edit' && submissionId) {
      setEditMode(true);
      setCurrentRound(round);
      setExistingSubmissionId(submissionId);
      loadExistingSubmission(submissionId, round);
    }
  }, [modelPool]);

  const loadExistingSubmission = async (id: string, round: string) => {
    setLoadingData(true);
    setDeletedAssignmentIds([]);
    setDeletedModelNames({});
    setConfirmDeleteUnchecked(false);
    try {
      console.log(`Loading submission: ${id} for Round ${round}`);
      
      // 1. Try Supabase for Submission
      const { data: sub, error: subErr } = await supabase
        .from('submissions')
        .select('*') // Select all but handle missing gracefully
        .eq('id', id)
        .maybeSingle();
      
      // 2. Try Supabase for Assignments - Fetch all columns to preserve feedback during rounds
      const { data: ass, error: assErr } = await supabase
        .from('assignments')
        .select('*')
        .eq('submission_id', id);

      if (subErr) console.log("Supabase sub fetch error ignored:", subErr.message);
      if (assErr) console.log("Supabase ass fetch error ignored:", assErr.message);

      // Firestore Fallback if any Supabase fetch failed or returned nothing
      let finalSub: any = sub;
      let finalAss: any = ass;

      if (!finalSub) {
        console.log("Firestore fallback for submission...");
        const subDoc = await getDoc(doc(db, 'submissions', id));
        if (subDoc.exists()) {
          const d = subDoc.data();
          finalSub = {
            id: d.id,
            type_of_sample: d.type_of_sample,
            style_number: d.style_number,
            description: d.description,
            series: d.series,
            submitted_by: d.submitted_by
          };
        }
      }

      // Always merge Firestore assignments so any model missing from Supabase is recovered
      try {
        const q = query(collection(db, 'assignments'), where('submission_id', '==', id));
        const querySnapshot = await getDocs(q);
        if (!querySnapshot.empty) {
          const baseList = Array.isArray(finalAss) ? [...finalAss] : [];
          const seenIds = new Set(baseList.map((item: any) => item.id).filter(Boolean));
          const seenEmails = new Set(
            baseList
              .map((item: any) => (item.model_email ? String(item.model_email).trim().toLowerCase() : ''))
              .filter(Boolean)
          );

          querySnapshot.forEach((docSnap) => {
            const d = docSnap.data();
            const docId = d.id || docSnap.id;
            const emailKey = d.model_email ? String(d.model_email).trim().toLowerCase() : '';
            if (!seenIds.has(docId) && (!emailKey || !seenEmails.has(emailKey))) {
              seenIds.add(docId);
              if (emailKey) seenEmails.add(emailKey);
              baseList.push({
                id: docId,
                model_id: d.model_id,
                model_name: d.model_name,
                model_email: d.model_email,
                color: d.color,
                size: d.size,
                given_for_fit_date: d.given_for_fit_date,
                round1: d.round1,
                round2: d.round2,
                round3: d.round3,
                round4: d.round4,
                round5: d.round5
              });
            }
          });
          finalAss = baseList;
        }
      } catch (fsLoadErr) {
        console.warn("Firestore assignment merge skipped:", fsLoadErr);
      }

      // Populate state
      if (finalSub) {
        setTypeOfSample(finalSub.type_of_sample || '');
        setStyleNo(finalSub.style_number || '');
        setDescription(finalSub.description || '');
        if (finalSub.series) {
          setSelectedTabName(finalSub.series);
        }

        const existingPhoto = finalSub.sample_photo_url ||
          (finalAss && finalAss.find((a: any) => a.sample_photo_url)?.sample_photo_url) ||
          (finalAss && finalAss.find((a: any) => a.round1?.sample_photo_url)?.round1?.sample_photo_url) ||
          localStorage.getItem(`fit_sample_photo_${id}`) ||
          (finalSub.style_number ? localStorage.getItem(`fit_sample_photo_${finalSub.style_number}`) : null);

        if (existingPhoto) {
          setSamplePhoto({
            name: `Sample Garment - ${finalSub.style_number || 'Style'}`,
            dataUrl: existingPhoto,
            size: 0,
            type: 'image/jpeg'
          });
        }
      }

      if (finalAss && finalAss.length > 0) {
        console.log(`Found ${finalAss.length} assignments for this submission`);
        const roundKey = `round${round}`;
        const isLaterRound = Number(round) > 1;
        // If this later round already has models assigned, pre-select ONLY those models for this round!
        const hasAnyInTargetRound = isLaterRound
          ? finalAss.some((a: any) => hasRoundAssignmentData(a?.[roundKey] || a?.[`round_${round}`]))
          : true;

        const filteredForRound =
          isLaterRound && hasAnyInTargetRound
            ? finalAss.filter((a: any) => hasRoundAssignmentData(a?.[roundKey] || a?.[`round_${round}`]))
            : finalAss;

        const mappedAssignments = filteredForRound.map((a: any) => {
          const r1 = a.round1 || {};
          const r2 = a.round2 || {};
          const r3 = a.round3 || {};
          const r4 = a.round4 || {};
          const r5 = a.round5 || {};
          
          // Use current round color if available, otherwise fallback to main color
          let currentColor = a.color || '';
          if (round === '1') currentColor = r1.color || a.color || '';
          if (round === '2') currentColor = r2.color || a.color || '';
          if (round === '3') currentColor = r3.color || a.color || '';
          if (round === '4') currentColor = r4.color || a.color || '';
          if (round === '5') currentColor = r5.color || a.color || '';

          // Use current round date if available, otherwise blank (do not copy Round 1 date into a fresh Round 2–5!)
          let currentDate = round === '1' ? (r1.given_for_fit_date || a.given_for_fit_date || '') : '';
          if (round === '2') currentDate = r2.given_for_fit_date || '';
          if (round === '3') currentDate = r3.given_for_fit_date || '';
          if (round === '4') currentDate = r4.given_for_fit_date || '';
          if (round === '5') currentDate = r5.given_for_fit_date || '';

          // CRITICAL: Ensure model name and email are present. Fallback to modelPool lookup if db record is missing them.
          let mName = a.model_name || '';
          let mEmail = a.model_email || '';
          
          if ((!mName || !mEmail) && a.model_id && modelPool.length > 0) {
            const poolModel = modelPool.find(m => m.id === a.model_id);
            if (poolModel) {
              if (!mName) mName = poolModel.name;
              if (!mEmail) mEmail = poolModel.email;
            }
          }

          // If STILL no name (rare), use a placeholder
          if (!mName) mName = "Assigned Model";

          return {
            id: a.id,
            modelId: a.model_id || modelPool.find(m => m.email?.toLowerCase() === mEmail.toLowerCase())?.id || '',
            modelName: mName,
            modelEmail: mEmail,
            color: currentColor,
            size: a.size,
            givenForFitDate: currentDate,
            round1Data: r1,
            round2Data: r2,
            round3Data: r3,
            round4Data: r4,
            round5Data: r5
          };
        });
        
        if (mappedAssignments.length > 0) {
          setAssignments(mappedAssignments);
        }
      } else {
        console.warn("No assignments found for submission ID:", id);
      }
    } catch (err) {
      console.error("Critical error loading existing submission:", err);
      toast.error("Failed to load existing data");
    } finally {
      setLoadingData(false);
    }
  };

  const toggleModelSelection = (model: ModelListItem) => {
    const isSelected = assignments.some(a => a.modelId === model.id);
    if (isSelected) {
      // Find the assignment(s) for this model
      const modelAssignment = assignments.find(a => a.modelId === model.id);
      
      if (editMode && modelAssignment) {
        setDeletedAssignmentIds(prev => (prev.includes(modelAssignment.id) ? prev : [...prev, modelAssignment.id]));
        setDeletedModelNames(prev => ({
          ...prev,
          [modelAssignment.id]: modelAssignment.modelName || model.name || 'Model',
        }));
      }

      if (assignments.length > 1) {
        setAssignments(assignments.filter(a => a.modelId !== model.id));
      } else {
        setAssignments(assignments.map(a => 
          a.modelId === model.id ? { ...a, modelId: '', modelName: '', modelEmail: '', color: '', size: '' } : a
        ));
      }
    } else {
      // row.id mark logic: use deterministic ID if we have a submission ID, otherwise a temp uuid
      const aId = existingSubmissionId ? getDeterministicId(existingSubmissionId, model.email) : uuidv4();
      // If this model was previously unchecked in this edit session, do NOT delete it on save
      setDeletedAssignmentIds(prev => prev.filter(id => id !== aId));
      setDeletedModelNames(prev => {
        if (!prev[aId]) return prev;
        const next = { ...prev };
        delete next[aId];
        return next;
      });
      
      const newAssignment: AssignmentRow = { 
        id: aId, 
        modelId: model.id, 
        modelName: model.name, 
        modelEmail: model.email, 
        color: sharedColor, 
        size: sharedSize, 
        givenForFitDate: '',
        round1Data: {},
        round2Data: {},
        round3Data: {},
        round4Data: {},
        round5Data: {}
      };

      // If we are in edit mode, ensure the round data reflects current round
      if (editMode) {
        if (currentRound === '1') newAssignment.round1Data = { color: sharedColor, given_for_fit_date: '' };
        if (currentRound === '2') newAssignment.round2Data = { color: sharedColor, given_for_fit_date: '' };
        if (currentRound === '3') newAssignment.round3Data = { color: sharedColor, given_for_fit_date: '' };
        if (currentRound === '4') newAssignment.round4Data = { color: sharedColor, given_for_fit_date: '' };
        if (currentRound === '5') newAssignment.round5Data = { color: sharedColor, given_for_fit_date: '' };
      }

      const emptyRowIndex = assignments.findIndex(a => !a.modelId);
      if (emptyRowIndex !== -1) {
        setAssignments(assignments.map((a, idx) => 
          idx === emptyRowIndex ? newAssignment : a
        ));
      } else {
        setAssignments([...assignments, newAssignment]);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      toast.error('Please sign in with Google first');
      return;
    }

    if (!typeOfSample || !styleNo || !description) {
      toast.error('Please fill in all basic fields');
      return;
    }

    const selectedAssignments = assignments.filter(a => a.modelId);
    if (selectedAssignments.length === 0) {
      toast.error('Please select at least one model');
      return;
    }

    const missingFields = selectedAssignments.filter(a => !a.color?.trim() || !a.size?.trim());
    if (missingFields.length > 0) {
      const names = missingFields.map(a => a.modelName || 'Model').join(', ');
      toast.error(`Please provide Color and Size for: ${names}. Use "Apply to All" in Default Details to fill them quickly.`);
      return;
    }

    const validAssignments = selectedAssignments;

    setSubmitting(true);
    
    const submissionPromise = (async () => {
      let submissionId = existingSubmissionId;
      const targetTabName = (isCustomTab && customTabName.trim()) 
        ? customTabName.trim() 
        : (selectedTabName || getSeriesFromStyleNumber(styleNo) || "General");

      // Final check for submissionId if we don't have one (e.g. user ignored the toast)
      if (!submissionId) {
        const { data: existingSub } = await supabase
          .from('submissions')
          .select('id')
          .eq('style_number', styleNo.trim())
          .eq('series', targetTabName)
          .maybeSingle();
        
        if (existingSub) {
          submissionId = existingSub.id;
        } else {
          submissionId = uuidv4();
        }
      }

      // Upload sample photo to Supabase storage if present
      let uploadedSamplePhotoUrl = '';
      if (samplePhoto && samplePhoto.dataUrl) {
        if (samplePhoto.dataUrl.startsWith('http://') || samplePhoto.dataUrl.startsWith('https://')) {
          uploadedSamplePhotoUrl = samplePhoto.dataUrl;
        } else {
          try {
            const base64Data = samplePhoto.dataUrl.split(',')[1] || '';
            if (base64Data) {
              const byteCharacters = atob(base64Data);
              const byteNumbers = new Array(byteCharacters.length);
              for (let i = 0; i < byteCharacters.length; i++) {
                byteNumbers[i] = byteCharacters.charCodeAt(i);
              }
              const byteArray = new Uint8Array(byteNumbers);
              const blob = new Blob([byteArray], { type: 'image/jpeg' });
              const sFileName = `sample_${submissionId}_r${currentRound}_${Date.now()}.jpg`;
              const sPath = `samples/${sFileName}`;

              const { data: upRes, error: upErr } = await supabase.storage
                .from('fit-attachments')
                .upload(sPath, blob, { contentType: 'image/jpeg', upsert: true });

              if (upErr) {
                console.warn("Storage upload error for sample photo:", upErr);
                // If bucket missing, attempt to create it
                if (upErr.message?.includes('Bucket not found') || (upErr as any).statusCode === '404' || (upErr as any).error === 'Bucket not found') {
                  try {
                    console.log("Attempting to auto-create 'fit-attachments' public bucket in Supabase...");
                    const { error: bErr } = await supabase.storage.createBucket('fit-attachments', { public: true });
                    if (!bErr) {
                      const { data: retryRes, error: retryErr } = await supabase.storage
                        .from('fit-attachments')
                        .upload(sPath, blob, { contentType: 'image/jpeg', upsert: true });
                      if (!retryErr && retryRes) {
                        const { data: pubData } = supabase.storage
                          .from('fit-attachments')
                          .getPublicUrl(sPath);
                        uploadedSamplePhotoUrl = pubData?.publicUrl || '';
                      }
                    }
                  } catch (bCreateErr) {
                    console.warn("Could not auto-create bucket:", bCreateErr);
                  }
                }
              } else if (upRes) {
                const { data: pubData } = supabase.storage
                  .from('fit-attachments')
                  .getPublicUrl(sPath);
                uploadedSamplePhotoUrl = pubData?.publicUrl || '';
              }
            }
          } catch (stErr) {
            console.warn("Storage upload exception for sample photo:", stErr);
          }
        }
      }

      // Determine the base URL for links
      let appBaseUrl = window.location.origin;
      const envAppUrl = import.meta.env.VITE_APP_URL;
      
      console.log("FormTab: DEBUG - VITE_APP_URL:", envAppUrl);

      // Provide absolute preference to VITE_APP_URL if configured by user
      if (envAppUrl && envAppUrl !== 'undefined' && envAppUrl.length > 5) {
        console.log("FormTab: Using VITE_APP_URL priority:", envAppUrl);
        appBaseUrl = envAppUrl;
      }
      
      if (appBaseUrl.endsWith('/')) {
        appBaseUrl = appBaseUrl.slice(0, -1);
      }
      
      const modelFeedbackBaseUrl = appBaseUrl; 
        
      const userEmail = user.email || 'Admin'; 
      const userName = user.displayName || userEmail;

      // Cache sample photo locally so model form and preview can load it instantly
      if (samplePhoto && samplePhoto.dataUrl) {
        try {
          const photoToCache = uploadedSamplePhotoUrl || samplePhoto.dataUrl;
          localStorage.setItem(`fit_sample_photo_${submissionId}`, photoToCache);
          localStorage.setItem(`fit_sample_photo_${styleNo.trim()}`, photoToCache);
        } catch (e) {}
      } else {
        try {
          localStorage.removeItem(`fit_sample_photo_${submissionId}`);
          localStorage.removeItem(`fit_sample_photo_${styleNo.trim()}`);
        } catch (e) {}
      }

      const samplePhotoQuery = (uploadedSamplePhotoUrl && uploadedSamplePhotoUrl.length > 5)
        ? `&samplePhoto=${encodeURIComponent(uploadedSamplePhotoUrl)}` 
        : '';

      const assignmentsWithLinks = validAssignments.map(a => {
        // Ensure the ID is deterministic based on current submission and model email
        // This forces merging in the database and Google Sheets
        const finalAId = getDeterministicId(submissionId!, a.modelEmail);
        const dateQuery = a.givenForFitDate?.trim() ? `&givenDate=${encodeURIComponent(a.givenForFitDate.trim())}` : '';
        const tabQuery = `&tabName=${encodeURIComponent(targetTabName)}&series=${encodeURIComponent(targetTabName)}`;
        const metaQuery = `&styleNo=${encodeURIComponent(styleNo.trim())}&sampleType=${encodeURIComponent(typeOfSample)}&modelName=${encodeURIComponent(a.modelName)}&modelEmail=${encodeURIComponent(a.modelEmail)}&size=${encodeURIComponent(a.size || '')}&color=${encodeURIComponent(a.color || '')}${tabQuery}${samplePhotoQuery}`;
        
        const r1Link = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${finalAId}&round=1${dateQuery}${metaQuery}`;
        const r2Link = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${finalAId}&round=2${dateQuery}${metaQuery}`;
        const r3Link = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${finalAId}&round=3${dateQuery}${metaQuery}`;
        const r4Link = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${finalAId}&round=4${dateQuery}${metaQuery}`;
        const r5Link = `${modelFeedbackBaseUrl}/?submissionId=${submissionId}&assignmentId=${finalAId}&round=5${dateQuery}${metaQuery}`;
        return { ...a, id: finalAId, r1Link, r2Link, r3Link, r4Link, r5Link };
      });

      // 1. Supabase Submission
      await supabase.from('submissions').upsert({
        id: submissionId,
        style_number: styleNo.trim(),
        type_of_sample: typeOfSample,
        description: description,
        series: targetTabName,
        sample_photo_url: uploadedSamplePhotoUrl || samplePhoto?.dataUrl || null,
        submitted_by: userEmail
      });

      // 1b. Firestore Submission (Backup for ModelResponseView)
      safeFirestoreWrite(async () => {
        await setDoc(doc(db, 'submissions', submissionId), {
          id: submissionId,
          style_number: styleNo.trim(),
          type_of_sample: typeOfSample,
          description: description,
          series: targetTabName,
          sample_photo_url: uploadedSamplePhotoUrl || samplePhoto?.dataUrl || null,
          submitted_by: userEmail,
          updatedAt: serverTimestamp()
        }, { merge: true });
      });

      // 2. Supabase Assignments
      const samplePhotoToStore = uploadedSamplePhotoUrl || samplePhoto?.dataUrl || null;
      const assPayload = assignmentsWithLinks.map(a => {
        // Dynamic assignment round specific updates during admin submission
        const r1 = currentRound === '1' ? { ...a.round1Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r1Link, sample_photo_url: samplePhotoToStore } : a.round1Data;
        const r2 = currentRound === '2' ? { ...a.round2Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r2Link, sample_photo_url: samplePhotoToStore } : a.round2Data;
        const r3 = currentRound === '3' ? { ...a.round3Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r3Link, sample_photo_url: samplePhotoToStore } : a.round3Data;
        const r4 = currentRound === '4' ? { ...a.round4Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r4Link, sample_photo_url: samplePhotoToStore } : a.round4Data;
        const r5 = currentRound === '5' ? { ...a.round5Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r5Link, sample_photo_url: samplePhotoToStore } : a.round5Data;

        return {
          id: a.id,
          submission_id: submissionId,
          model_id: a.modelId || null,
          model_name: a.modelName,
          model_email: a.modelEmail,
          color: a.color,
          size: a.size,
          sample_photo_url: samplePhotoToStore,
          r4_link: a.r4Link || null,
          r5_link: a.r5Link || null,
          // Preserve and update feedback data per round (including given_for_fit_date)
          round1: r1 || null,
          round2: r2 || null,
          round3: r3 || null,
          round4: r4 || null,
          round5: r5 || null
        };
      });

      const { error: assError } = await supabase.from('assignments').upsert(assPayload);
      
      if (assError) {
        console.warn("Supabase Assignments batch failed, trying fallback preserving rounds:", assError);
        const safePhotoUrlForFallback =
          samplePhotoToStore && samplePhotoToStore.startsWith('http') ? samplePhotoToStore : null;
        const minimalAss = assignmentsWithLinks.map(a => {
          const r1 = currentRound === '1' ? { ...a.round1Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r1Link, sample_photo_url: safePhotoUrlForFallback } : a.round1Data;
          const r2 = currentRound === '2' ? { ...a.round2Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r2Link, sample_photo_url: safePhotoUrlForFallback } : a.round2Data;
          const r3 = currentRound === '3' ? { ...a.round3Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r3Link, sample_photo_url: safePhotoUrlForFallback } : a.round3Data;
          const r4 = currentRound === '4' ? { ...a.round4Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r4Link, sample_photo_url: safePhotoUrlForFallback } : a.round4Data;
          const r5 = currentRound === '5' ? { ...a.round5Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r5Link, sample_photo_url: safePhotoUrlForFallback } : a.round5Data;
          return {
            id: a.id,
            submission_id: submissionId,
            model_name: a.modelName,
            model_email: a.modelEmail,
            color: a.color,
            size: a.size,
            round1: r1 || null,
            round2: r2 || null,
            round3: r3 || null,
            round4: r4 || null,
            round5: r5 || null
          };
        });
        const { error: minErr } = await supabase.from('assignments').upsert(minimalAss);
        if (minErr) {
          console.warn("Minimal batch Supabase upsert failed, retrying row-by-row:", minErr);
          for (const row of minimalAss) {
            const { error: singleErr } = await supabase.from('assignments').upsert(row);
            if (singleErr) console.error(`Supabase single upsert failed for ${row.model_name}:`, singleErr);
          }
        }
      }

      // 2b. Firestore Assignments (Critical backup for History & ModelResponseView)
      safeFirestoreWrite(async () => {
        await Promise.all(
          assignmentsWithLinks.map(async (a) => {
            const r1 = currentRound === '1' ? { ...a.round1Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r1Link, sample_photo_url: samplePhotoToStore } : a.round1Data;
            const r2 = currentRound === '2' ? { ...a.round2Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r2Link, sample_photo_url: samplePhotoToStore } : a.round2Data;
            const r3 = currentRound === '3' ? { ...a.round3Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r3Link, sample_photo_url: samplePhotoToStore } : a.round3Data;
            const r4 = currentRound === '4' ? { ...a.round4Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r4Link, sample_photo_url: samplePhotoToStore } : a.round4Data;
            const r5 = currentRound === '5' ? { ...a.round5Data, color: a.color, given_for_fit_date: a.givenForFitDate, link: a.r5Link, sample_photo_url: samplePhotoToStore } : a.round5Data;

            await setDoc(doc(db, 'assignments', a.id), {
              id: a.id,
              submission_id: submissionId,
              model_id: a.modelId || null,
              model_name: a.modelName,
              model_email: a.modelEmail,
              color: a.color,
              size: a.size,
              given_for_fit_date: a.givenForFitDate,
              sample_photo_url: samplePhotoToStore,
              r1_link: a.r1Link,
              r2_link: a.r2Link,
              r3_link: a.r3Link,
              r4_link: a.r4Link,
              r5_link: a.r5Link,
              round1: r1 || null,
              round2: r2 || null,
              round3: r3 || null,
              round4: r4 || null,
              round5: r5 || null,
              last_updated: serverTimestamp()
            }, { merge: true });
          })
        );
      });

      // 2b-2. Local Storage Instant Cache (Enables 0ms opening for any feedback form)
      try {
        const cachedSubObj = {
          id: submissionId,
          style_number: styleNo.trim(),
          styleNo: styleNo.trim(),
          type_of_sample: typeOfSample,
          sampleType: typeOfSample,
          description: description,
          series: targetTabName,
          sample_photo_url: samplePhotoToStore,
          submitted_by: userEmail
        };
        localStorage.setItem(`fit_cache_sub_${submissionId}`, JSON.stringify(cachedSubObj));
        localStorage.setItem(`fit_cache_ass_list_${submissionId}`, JSON.stringify(assignmentsWithLinks));
        assignmentsWithLinks.forEach(a => {
          localStorage.setItem(`fit_cache_ass_${a.id}`, JSON.stringify({
            id: a.id,
            submission_id: submissionId,
            model_name: a.modelName,
            model_email: a.modelEmail,
            color: a.color,
            size: a.size,
            given_for_fit_date: a.givenForFitDate,
            sample_photo_url: samplePhotoToStore,
            round1: a.round1Data,
            round2: a.round2Data,
            round3: a.round3Data,
            round4: a.round4Data,
            round5: a.round5Data
          }));
        });
      } catch (e) {}

      // 2c. Handle Deletions ONLY when the user explicitly opted in via confirmation checkbox
      if (editMode && deletedAssignmentIds.length > 0) {
        const activeIds = new Set(assignmentsWithLinks.map(a => a.id));
        const idsToDelete: string[] = Array.from(new Set<string>(deletedAssignmentIds)).filter(
          (id): id is string => Boolean(id) && !activeIds.has(id)
        );
        if (confirmDeleteUnchecked && idsToDelete.length > 0) {
          console.log("Deleting user-confirmed assignments:", idsToDelete);
          await supabase.from('assignments').delete().in('id', idsToDelete);
          safeFirestoreWrite(async () => {
            await Promise.all(idsToDelete.map(delId => deleteDoc(doc(db, 'assignments', delId))));
          });
        } else if (idsToDelete.length > 0) {
          console.log("Preserving unchecked existing assignments safely in database:", idsToDelete);
        }
        setDeletedAssignmentIds([]);
        setDeletedModelNames({});
        setConfirmDeleteUnchecked(false);
      }

      // 3. Google Sheets Sync (Sequential with delay to prevent Google Apps Script lock timeouts)
      const targetSampleCol = SAMPLE_PHOTO_COLUMNS[currentRound] || "BI";
      console.log(`Syncing ${assignmentsWithLinks.length} items to Google Sheets Tab: "${targetTabName}", Sample Col: "${targetSampleCol}" sequentially...`);
      
      const results: { assignmentId: string; modelName: string; email: string; success: boolean; error?: string }[] = [];
      const totalToSync = assignmentsWithLinks.length;

      for (let i = 0; i < totalToSync; i++) {
        const a = assignmentsWithLinks[i];
        const currentLink = currentRound === '2' ? a.r2Link : (currentRound === '3' ? a.r3Link : (currentRound === '4' ? a.r4Link : (currentRound === '5' ? a.r5Link : a.r1Link)));
        
        const payload = {
          type: editMode ? 'UPDATE_SUBMISSION' : 'NEW_SUBMISSION',
          assignmentId: a.id,
          submissionId: submissionId,
          modelName: a.modelName,
          modelEmail: a.modelEmail,
          email: a.modelEmail,
          recipientEmail: a.modelEmail,
          recipient_email: a.modelEmail,
          recipient: a.modelEmail,
          model_email: a.modelEmail,
          model_name: a.modelName,
          sampleType: typeOfSample,
          styleNo: styleNo.trim(),
          style_number: styleNo.trim(),
          description: description,
          size: a.size,
          color: a.color,
          round: currentRound,
          "B": a.modelName || "",
          "C": typeOfSample || "",
          "D": styleNo.trim() || "",
          "E": description || "",
          "F": a.size || "",
          ...(currentRound === '1' ? { "G": a.color || "", "H": a.givenForFitDate || "" } : {}),
          ...(currentRound === '2' ? { "O": a.color || "", "P": a.givenForFitDate || "" } : {}),
          ...(currentRound === '3' ? { "W": a.color || "", "X": a.givenForFitDate || "" } : {}),
          ...(currentRound === '4' ? { "AE": a.color || "", "AF": a.givenForFitDate || "" } : {}),
          ...(currentRound === '5' ? { "AM": a.color || "", "AN": a.givenForFitDate || "" } : {}),
          link: currentLink,
          responseUrl: currentLink,
          tabName: targetTabName,
          triggerEmail: editMode ? notifyModelsOnUpdate : true,
          isUpdate: editMode,
          senderEmail: userEmail,
          senderName: userName,
          timestamp: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
          "AX": a.id,

          // Target Column for Sample Attachment (BI for R1, BK for R2, BM for R3, BO for R4, BQ for R5)
          samplePhotoColumn: targetSampleCol,
          samplePhotoUrl: uploadedSamplePhotoUrl || (samplePhoto?.dataUrl?.startsWith('http') ? samplePhoto.dataUrl : ''),
          samplePhoto: samplePhoto ? {
            name: samplePhoto.name,
            data: samplePhoto.dataUrl.startsWith('data:') ? (samplePhoto.dataUrl.split(',')[1] || '') : '',
            type: samplePhoto.type
          } : null,
          [targetSampleCol]: samplePhoto ? (samplePhoto.name || 'Sample Photo Attached') : ''
        };

        const res = await saveToGoogleSheets(payload);
        results.push({
          assignmentId: a.id,
          modelName: a.modelName,
          email: a.modelEmail,
          success: res.success,
          error: res.error
        });

        // Record sync status in localStorage and Supabase
        if (res.success) {
          try {
            const syncMap = JSON.parse(localStorage.getItem('fit_synced_assignments_map') || '{}');
            syncMap[a.id] = true;
            localStorage.setItem('fit_synced_assignments_map', JSON.stringify(syncMap));
          } catch (e) {}

          const syncUpdate = {
            sheet_synced: true,
            email_sent: editMode ? notifyModelsOnUpdate : true,
            synced_at: new Date().toISOString()
          };
          const mergedRoundPayload = {
            ...(a[`round${currentRound}Data`] || {}),
            color: a.color,
            given_for_fit_date: a.givenForFitDate,
            link: currentLink,
            sample_photo_url: samplePhotoToStore,
            ...syncUpdate
          };
          try {
            await supabase.from('assignments').update({
              [`round${currentRound}`]: mergedRoundPayload
            }).eq('id', a.id);
          } catch (e) {}
          safeFirestoreWrite(async () => {
            await setDoc(doc(db, 'assignments', a.id), {
              ...syncUpdate,
              [`round${currentRound}`]: mergedRoundPayload
            }, { merge: true });
          });
        }

        // 600ms delay between calls to let Google Apps Script release the lock cleanly
        if (i < totalToSync - 1) {
          await new Promise(r => setTimeout(r, 600));
        }
      }

      const successCount = results.filter(r => r.success).length;
      const allSuccess = successCount === totalToSync;

      setLastSubmission({
        id: submissionId,
        assignments: assignmentsWithLinks,
        type: typeOfSample,
        style: styleNo,
        round: currentRound,
        isUpdate: editMode
      });

      if (!editMode) {
        setTypeOfSample('');
        setStyleNo('');
        setDescription('');
        setSharedColor('');
        setSharedSize('');
        setAssignments([]);
        setSelectedTabName('');
        setIsCustomTab(false);
        setCustomTabName('');
        setSamplePhoto(null);
      }

      if (!allSuccess) {
        return editMode 
          ? `Round ${currentRound}: ${successCount}/${totalToSync} models synced to Google Sheet. Check History Tab to resync remaining models.` 
          : `Form Submitted: ${successCount}/${totalToSync} models synced to Google Sheet. Check History Tab to resync remaining models.`;
      }
      
      return editMode 
        ? `Round ${currentRound} Updated! All ${totalToSync} models synced to Google Sheet & notified.` 
        : `Form Submitted! All ${totalToSync} models saved to Google Sheet & notified by email.`;
    })();

    toast.promise(submissionPromise, {
      loading: editMode ? `Updating and notifying models for Round ${currentRound}...` : 'Submitting and sending emails...',
      success: (msg) => msg,
      error: (err) => `Error: ${err.message || 'Unknown failure'}`
    });

    try {
      await submissionPromise;
    } catch (e) {
      console.error("Submission failed:", e);
    } finally {
      setSubmitting(false);
    }
  };

  if (!supabaseUrl || !supabaseAnonKey) {
    return (
      <div className="max-w-2xl mx-auto p-4">
        <Card className="border-destructive/50 bg-destructive/5">
          <CardHeader>
            <CardTitle className="text-destructive flex items-center gap-2">
              <Info className="w-5 h-5" />
              Configuration Missing
            </CardTitle>
            <CardDescription>
              Supabase credentials are not set. Please add <strong>VITE_SUPABASE_URL</strong> and <strong>VITE_SUPABASE_ANON_KEY</strong> to your environment variables.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  if (lastSubmission) {
    const isUpdate = lastSubmission.isUpdate;
    const round = lastSubmission.round;
    
    return (
      <div className="space-y-4 max-w-2xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500">
        <Card className="overflow-hidden border-t-0 shadow-sm">
          <div className={`h-2.5 ${isUpdate ? 'bg-amber-500' : 'bg-green-500'} w-full`}></div>
          <CardHeader className="pt-6 pb-4">
            <CardTitle className="text-3xl font-normal text-slate-900 tracking-tight">
              {isUpdate ? `Round ${round} Updated!` : 'Submission Successful!'}
            </CardTitle>
            <CardDescription className="text-sm text-slate-600 mt-2">
              {isUpdate 
                ? `The fit request has been updated for Round ${round}. Models have been notified with the new link.`
                : 'Your fit request has been recorded. The models listed below have been notified.'}
            </CardDescription>
          </CardHeader>
        </Card>

        <div className="space-y-4">
          <Card className="shadow-sm">
            <CardContent className="pt-6 space-y-4">
              <h3 className="font-medium text-slate-800 border-b pb-2">Assigned Model Links</h3>
              {lastSubmission.assignments.map((a: any) => (
                <div key={a.id} className="p-4 border rounded-lg bg-slate-50/50 space-y-4">
                  <div className="flex justify-between items-start">
                    <div className="space-y-1">
                      <span className="font-semibold text-slate-900 block">{a.modelName}</span>
                      <p className="text-[10px] text-slate-500">{a.modelEmail}</p>
                    </div>
                    <Badge variant="secondary" className="bg-white border text-[10px] font-bold uppercase">{a.color} • {a.size}</Badge>
                  </div>
                  
          <div className="space-y-4 pt-2 border-t border-slate-200/50">
                    <div className="space-y-1.5">
                      <Label className="text-[10px] text-slate-400 font-bold uppercase">Round 1 (Main Response)</Label>
                      <div className="flex gap-2">
                        <Input readOnly value={a.r1Link} className="text-[10px] bg-white h-8" />
                        <Button size="sm" variant="outline" className="h-8 shrink-0 text-[10px]" onClick={() => window.open(a.r1Link, '_blank')}>Open</Button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Label className="text-[10px] text-slate-400 font-bold uppercase">Round 2 Link</Label>
                        <div className="flex gap-1">
                          <Input readOnly value={a.r2Link} className="text-[9px] bg-white h-7" />
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 shrink-0" onClick={() => { navigator.clipboard.writeText(a.r2Link); toast.success("Copied R2"); }}>📋</Button>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-[10px] text-slate-400 font-bold uppercase">Round 3 Link</Label>
                        <div className="flex gap-1">
                          <Input readOnly value={a.r3Link} className="text-[9px] bg-white h-7" />
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 shrink-0" onClick={() => { navigator.clipboard.writeText(a.r3Link); toast.success("Copied R3"); }}>📋</Button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Label className="text-[10px] text-slate-400 font-bold uppercase">Round 4 Link</Label>
                        <div className="flex gap-1">
                          <Input readOnly value={a.r4Link} className="text-[9px] bg-white h-7" />
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 shrink-0" onClick={() => { navigator.clipboard.writeText(a.r4Link); toast.success("Copied R4"); }}>📋</Button>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-[10px] text-slate-400 font-bold uppercase">Round 5 Link</Label>
                        <div className="flex gap-1">
                          <Input readOnly value={a.r5Link} className="text-[9px] bg-white h-7" />
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 shrink-0" onClick={() => { navigator.clipboard.writeText(a.r5Link); toast.success("Copied R5"); }}>📋</Button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button 
              variant="outline" 
              className="text-amber-800 border-amber-300 bg-amber-50 hover:bg-amber-100 font-semibold shadow-sm"
              onClick={() => {
                const subId = lastSubmission.id;
                const rnd = lastSubmission.round;
                setLastSubmission(null);
                setEditMode(true);
                setExistingSubmissionId(subId);
                setCurrentRound(rnd);
                loadExistingSubmission(subId, rnd);
              }}
            >
              ✏️ Edit / Correct Details
            </Button>

            <Button
              variant="ghost"
              className="text-primary hover:bg-primary/5"
              onClick={() => {
                if (onResetNewForm) {
                  onResetNewForm();
                } else {
                  const url = new URL(window.location.href);
                  url.searchParams.delete('mode');
                  url.searchParams.delete('submissionId');
                  url.searchParams.delete('round');
                  window.history.replaceState({}, '', url);
                  setLastSubmission(null);
                  setEditMode(false);
                  setExistingSubmissionId(null);
                  setCurrentRound('1');
                  setTypeOfSample('');
                  setStyleNo('');
                  setDescription('');
                  setSharedColor('');
                  setSharedSize('');
                  setAssignments([]);
                  setSamplePhoto(null);
                  setDeletedAssignmentIds([]);
                  setDeletedModelNames({});
                  setConfirmDeleteUnchecked(false);
                }
              }}
            >
              Submit New Fit Request
            </Button>
            {Number(lastSubmission.round) < 5 && (
              <Button variant="outline" className="text-slate-600 border-slate-200" onClick={() => {
                const nextRound = String(Number(lastSubmission.round) + 1);
                window.location.search = `?mode=edit&submissionId=${lastSubmission.id}&round=${nextRound}`;
              }}>
                Initiate Round {Number(lastSubmission.round) + 1}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-full mx-auto pb-8">
      {editMode && (
        <div className="space-y-3">
          <div className="rounded-xl bg-white border border-[#e8dfe2] p-5 shadow-xs">
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-[#231b1e] flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-[#8a3546]" />
                  Round Selection (Style {styleNo || '—'})
                </h3>
                <p className="text-xs text-[#6b5c61] mt-0.5">
                  Add new models or uncheck models not needed for Round {currentRound} — previous round data stays 100% safe.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-stretch md:self-auto">
                <div className="flex gap-1 bg-[#f5f1f2] p-1 rounded-lg border border-[#e8dfe2]">
                {['1', '2', '3', '4', '5'].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      setCurrentRound(r);
                      const url = new URL(window.location.href);
                      url.searchParams.set('round', r);
                      window.history.pushState({}, '', url);
                      if (existingSubmissionId) {
                        loadExistingSubmission(existingSubmissionId, r);
                      }
                    }}
                    className={`flex-1 md:w-20 py-1.5 px-3 text-xs font-semibold rounded-md transition-all whitespace-nowrap cursor-pointer ${
                      currentRound === r
                        ? 'bg-[#8a3546] text-white shadow-xs'
                        : 'text-[#5b4d52] hover:text-[#231b1e] hover:bg-white/70'
                    }`}
                  >
                    Round {r}
                  </button>
                ))}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onResetNewForm) {
                      onResetNewForm();
                    } else {
                      const url = new URL(window.location.href);
                      url.searchParams.delete('mode');
                      url.searchParams.delete('submissionId');
                      url.searchParams.delete('round');
                      window.history.replaceState({}, '', url);
                      setEditMode(false);
                      setExistingSubmissionId(null);
                      setCurrentRound('1');
                      setTypeOfSample('');
                      setStyleNo('');
                      setDescription('');
                      setSharedColor('');
                      setSharedSize('');
                      setAssignments([]);
                      setSamplePhoto(null);
                    }
                  }}
                  className="h-8 px-3 text-xs font-semibold border-[#dfd4d8] text-[#8a3546] hover:bg-[#fdf5f7] whitespace-nowrap"
                >
                  + New Form
                </Button>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-amber-50/90 border border-amber-200 px-4 py-2.5 flex items-center justify-between gap-3">
            <p className="text-xs font-medium text-amber-900">
              <span className="font-bold mr-1.5">Edit Mode:</span>
              Updating Style <strong className="font-mono">{styleNo}</strong> · Round {currentRound}
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                window.history.pushState({}, '', window.location.origin);
                setEditMode(false);
                setCurrentRound('1');
                setTypeOfSample('');
                setStyleNo('');
                setDescription('');
                setSharedColor('');
                setSharedSize('');
                setAssignments([]);
              }}
              className="h-7 px-3 text-xs text-amber-800 hover:bg-amber-100"
            >
              Cancel Edit
            </Button>
          </div>
        </div>
      )}

      {/* Compact Admin Bar */}
      <div className="rounded-xl bg-white border border-[#e8dfe2] px-5 py-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          {user ? (
            <>
              <div className="h-9 w-9 rounded-lg bg-[#fcecee] text-[#8a3546] flex items-center justify-center font-semibold text-sm shrink-0">
                {user.displayName?.[0] || user.email?.[0] || 'A'}
              </div>
              <div>
                <p className="text-sm font-semibold text-[#231b1e]">
                  {user.displayName || 'Authorized Admin'}
                </p>
                <p className="text-xs text-[#6b5c61]">{user.email}</p>
              </div>
            </>
          ) : (
            <>
              <div className="h-9 w-9 rounded-lg bg-[#f5f1f2] text-[#6b5c61] flex items-center justify-center shrink-0">
                <User className="w-4 h-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#231b1e]">Admin Sign In</p>
                <p className="text-xs text-[#6b5c61]">Sign in to send notifications under your account.</p>
              </div>
            </>
          )}
        </div>
        {user ? (
          <Button variant="outline" size="sm" onClick={handleLogout} className="h-8 px-4 text-xs border-[#dfd4d8] text-[#4c3e43] hover:bg-[#faf6f7]">
            Sign Out
          </Button>
        ) : (
          <Button onClick={handleLogin} size="sm" className="h-8 px-4 text-xs bg-[#2b2024] hover:bg-[#3f3035] text-white">
            Sign in with Google
          </Button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-5 relative">
        {loadingData && (
          <div className="absolute inset-0 z-50 bg-white/75 backdrop-blur-xs flex flex-col items-center justify-center rounded-xl min-h-[360px]">
            <Loader2 className="w-8 h-8 animate-spin text-[#8a3546] mb-3" />
            <p className="text-sm text-[#4c3e43] font-medium">Loading round details...</p>
          </div>
        )}

        {/* Section 1: Sample Specification */}
        <div className="rounded-xl bg-white border border-[#e8dfe2] p-6 shadow-xs space-y-5">
          <div className="border-b border-[#f0e8eb] pb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#231b1e] tracking-tight">
              Sample Details
            </h2>
            {editMode && (
              <span className="text-xs font-medium text-amber-700">Editing Round {currentRound}</span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Type of Sample */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-[#4c3e43]">
                Type of Sample <span className="text-[#c8323e]">*</span>
              </Label>
              <Input
                placeholder="e.g. Proto / Fit / PPS / Long Sleeve T-Shirts"
                value={typeOfSample}
                onChange={e => setTypeOfSample(e.target.value)}
                className="h-10 rounded-lg border-[#dfd4d8] bg-white px-3.5 text-sm text-[#231b1e] placeholder:text-[#a29398] focus-visible:ring-2 focus-visible:ring-[#efa4a9]/40 focus-visible:border-[#8a3546] shadow-none"
                required
              />
            </div>

            {/* Style Number */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-[#4c3e43]">
                  Style Number <span className="text-[#c8323e]">*</span>
                </Label>
                {styleNo && !editMode && (
                  <button
                    type="button"
                    onClick={() => setShowTabSelector(!showTabSelector)}
                    className="text-xs font-medium text-[#8a3546] hover:underline cursor-pointer"
                  >
                    {showTabSelector ? 'Hide Sheet Tab' : 'Change Sheet Tab'}
                  </button>
                )}
              </div>
              <Input
                placeholder="e.g. AT-34, CB-101, 2BD-7"
                value={styleNo}
                onChange={e => {
                  const val = e.target.value;
                  setStyleNo(val);
                  if (!isCustomTab && val) {
                    const detected = getSeriesFromStyleNumber(val);
                    setSelectedTabName(detected);
                    if (detected === 'General') {
                      setShowTabSelector(true);
                    }
                  }
                }}
                readOnly={editMode}
                className={`h-10 rounded-lg border-[#dfd4d8] bg-white px-3.5 text-sm font-mono text-[#231b1e] placeholder:font-sans placeholder:text-[#a29398] focus-visible:ring-2 focus-visible:ring-[#efa4a9]/40 focus-visible:border-[#8a3546] shadow-none ${
                  editMode ? 'bg-[#faf6f7] text-[#6b5c61] font-semibold' : ''
                }`}
                required
              />
            </div>
          </div>

          {/* Sheet Tab Routing */}
          {styleNo && (
            <div className="pt-1">
              {!showTabSelector && (selectedTabName || getSeriesFromStyleNumber(styleNo)) !== 'General' ? (
                <div className="flex items-center justify-between bg-[#faf6f7] px-3.5 py-2 rounded-lg border border-[#ede4e7] text-xs text-[#5b4d52]">
                  <span>
                    Target Sheet Tab:{' '}
                    <strong className="text-[#8a3546] font-semibold">
                      {isCustomTab && customTabName
                        ? customTabName
                        : selectedTabName || getSeriesFromStyleNumber(styleNo)}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowTabSelector(true)}
                    className="text-xs font-medium text-[#8a3546] hover:underline cursor-pointer"
                  >
                    Change
                  </button>
                </div>
              ) : null}

              {(showTabSelector || (selectedTabName || getSeriesFromStyleNumber(styleNo)) === 'General') && !editMode && (
                <div className="p-4 rounded-lg border border-[#e6cfd4] bg-[#fdf9fa] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#3a262c]">
                      Select Target Sheet Tab
                    </span>
                    <span className="text-xs font-medium text-[#8a3546]">
                      {isCustomTab && customTabName ? customTabName : selectedTabName || 'General'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Select
                      value={isCustomTab ? 'CUSTOM' : selectedTabName || 'General'}
                      onValueChange={(val) => {
                        if (val === 'CUSTOM') {
                          setIsCustomTab(true);
                        } else {
                          setIsCustomTab(false);
                          setSelectedTabName(val);
                        }
                      }}
                    >
                      <SelectTrigger className="h-9 bg-white text-xs border-[#dfd4d8] font-medium">
                        <SelectValue placeholder="Choose Sheet Tab..." />
                      </SelectTrigger>
                      <SelectContent className="max-h-72">
                        <SelectItem value="CUSTOM" className="text-xs font-semibold text-[#8a3546] bg-[#fcecee]/60 border-b border-[#f0e2e5]">
                          + Type Custom Tab Name...
                        </SelectItem>
                        {PRESET_SHEET_TABS.map((tab) => (
                          <SelectItem key={tab} value={tab} className="text-xs font-medium text-[#231b1e]">
                            {tab}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    {isCustomTab ? (
                      <Input
                        placeholder="Enter Tab Name (e.g. Shapewear)"
                        value={customTabName}
                        onChange={(e) => setCustomTabName(e.target.value)}
                        className="h-9 bg-white text-xs border-[#dfd4d8] font-medium"
                        autoFocus
                      />
                    ) : (
                      <div className="flex items-center text-xs text-[#5b4d52] bg-white px-3 rounded-md border border-[#ede4e7]">
                        Saving to <strong className="text-[#231b1e] ml-1">{selectedTabName || 'General'}</strong>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Sample Garment Photo (Clean — helper text removed as requested) */}
          <div className="pt-2 border-t border-[#f0e8eb]">
            <div className="flex items-center justify-between mb-3">
              <Label className="text-xs font-semibold text-[#4c3e43] flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-[#8a3546]" />
                Sample Garment Photo
              </Label>
            </div>

            <input
              type="file"
              ref={cameraInputRef}
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => handleSamplePhotoChange(e.target.files)}
            />
            <input
              type="file"
              ref={fileInputRef}
              accept="image/jpeg,image/png,image/jpg,image/webp"
              className="hidden"
              onChange={(e) => handleSamplePhotoChange(e.target.files)}
            />

            {!samplePhoto ? (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => cameraInputRef.current?.click()}
                  disabled={uploadingSample}
                  className="h-9 px-4 text-xs font-semibold border-[#dfd4d8] hover:bg-[#fcecee]/60 hover:border-[#efa4a9] text-[#231b1e] flex items-center gap-2"
                >
                  <Camera className="w-3.5 h-3.5 text-[#8a3546]" />
                  Take Photo
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingSample}
                  className="h-9 px-4 text-xs font-semibold border-[#dfd4d8] hover:bg-[#faf6f7] text-[#231b1e] flex items-center gap-2"
                >
                  <Paperclip className="w-3.5 h-3.5 text-[#6b5c61]" />
                  Upload Image
                </Button>

                {uploadingSample && (
                  <div className="flex items-center gap-1.5 text-xs text-[#8a3546]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Processing image...</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3 bg-[#faf6f7] rounded-lg border border-[#e8dfe2] flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    onClick={() => setSampleZoomOpen(true)}
                    className="relative group cursor-pointer shrink-0 w-14 h-14 rounded-lg overflow-hidden border border-[#dfd4d8] bg-white"
                  >
                    <img
                      src={samplePhoto.dataUrl}
                      alt={samplePhoto.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <ZoomIn className="w-4 h-4 text-white" />
                    </div>
                  </div>

                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#231b1e] truncate">{samplePhoto.name}</p>
                    <div className="flex items-center gap-2 text-xs text-[#6b5c61] mt-0.5">
                      <span>{samplePhoto.size ? `${Math.round(samplePhoto.size / 1024)} KB` : 'Attached'}</span>
                      <span>·</span>
                      <button
                        type="button"
                        onClick={() => setSampleZoomOpen(true)}
                        className="font-medium text-[#8a3546] hover:underline cursor-pointer"
                      >
                        Preview
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => cameraInputRef.current?.click()}
                    className="h-8 px-2.5 text-xs text-[#5b4d52] hover:text-[#231b1e]"
                  >
                    Replace
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setSamplePhoto(null)}
                    className="h-8 w-8 text-[#8f7e84] hover:text-[#c8323e] hover:bg-rose-50"
                    title="Remove photo"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Instructions / Description */}
          <div className="pt-2 border-t border-[#f0e8eb] space-y-2">
            <Label className="text-xs font-semibold text-[#4c3e43]">
              Instructions / Description <span className="text-[#c8323e]">*</span>
            </Label>
            <textarea
              rows={3}
              placeholder="Enter garment description or fit instructions for models..."
              className="w-full rounded-lg border border-[#dfd4d8] bg-white px-3.5 py-2.5 text-sm text-[#231b1e] placeholder:text-[#a29398] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#efa4a9]/40 focus-visible:border-[#8a3546] resize-none transition-all"
              value={description}
              onChange={e => setDescription(e.target.value)}
              required
            />
          </div>
        </div>

        {/* Modal Zoom for Sample Photo Preview */}
        {samplePhoto && (
          <ImageZoomModal
            isOpen={sampleZoomOpen}
            onClose={() => setSampleZoomOpen(false)}
            images={[{
              url: samplePhoto.dataUrl,
              name: samplePhoto.name || `Sample Product - Style ${styleNo}`
            }]}
            initialIndex={0}
          />
        )}

        {/* Section 2: Model Selection & Assignments */}
        <div className="rounded-xl bg-white border border-[#e8dfe2] p-6 shadow-xs space-y-5">
          <div className="border-b border-[#f0e8eb] pb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#231b1e] tracking-tight">
                {editMode ? `Models for Round ${currentRound}` : 'Model Assignments'}
              </h2>
              <p className="text-xs text-[#6b5c61] mt-0.5">
                {editMode
                  ? 'Toggle models to include in this fitting round.'
                  : 'Select models below and fill in their date, color, and size.'}
              </p>
            </div>
            <span className="text-xs font-semibold text-[#8a3546] tabular-nums whitespace-nowrap">
              {assignments.filter(a => a.modelId).length} selected
            </span>
          </div>

          {/* Model Pool Selector */}
          <div>
            {loadingModels ? (
              <div className="flex items-center gap-2 py-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8a3546]" />
                <span className="text-xs text-[#6b5c61]">Loading models...</span>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {modelPool.map(model => {
                  const isSelected = assignments.some(a => a.modelId === model.id);
                  return (
                    <button
                      key={model.id}
                      type="button"
                      onClick={() => toggleModelSelection(model)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        isSelected
                          ? 'bg-[#8a3546] text-white border-[#8a3546] shadow-xs'
                          : 'bg-[#faf6f7] text-[#4c3e43] border-[#e5d8dc] hover:border-[#efa4a9] hover:bg-[#fcecee]/60'
                      }`}
                    >
                      <span>{model.name}</span>
                      {isSelected && <Plus className="w-3 h-3 rotate-45" />}
                    </button>
                  );
                })}
                {modelPool.length === 0 && (
                  <p className="text-xs text-[#8f7e84] italic">No models available. Add them in the Models Directory tab.</p>
                )}
              </div>
            )}
          </div>

          {/* Default Color & Size Quick Fill */}
          {assignments.length > 0 && (
            <div className="rounded-lg bg-[#faf6f7] border border-[#ede4e7] p-4">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-semibold text-[#3a262c]">Quick Fill Defaults</span>
                <span className="text-[11px] text-[#6b5c61]">Apply a shared color or size to all selected models</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <Label className="text-xs font-medium text-[#5b4d52]">Default Color</Label>
                    <button
                      type="button"
                      onClick={() => setAssignments(prev => prev.map(a => ({ ...a, color: sharedColor })))}
                      className="text-xs font-semibold text-[#8a3546] hover:underline cursor-pointer"
                    >
                      Apply to all
                    </button>
                  </div>
                  <Input
                    placeholder="e.g. Pink, Black, Navy"
                    value={sharedColor}
                    onChange={e => setSharedColor(e.target.value)}
                    className="h-9 rounded-md border-[#dfd4d8] bg-white px-3 text-xs font-medium focus-visible:ring-2 focus-visible:ring-[#efa4a9]/40 focus-visible:border-[#8a3546] shadow-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <Label className="text-xs font-medium text-[#5b4d52]">Default Size</Label>
                    <button
                      type="button"
                      onClick={() => setAssignments(prev => prev.map(a => ({ ...a, size: sharedSize })))}
                      className="text-xs font-semibold text-[#8a3546] hover:underline cursor-pointer"
                    >
                      Apply to all
                    </button>
                  </div>
                  <Input
                    placeholder="e.g. S, M, L, XL, XXL"
                    value={sharedSize}
                    onChange={e => setSharedSize(e.target.value)}
                    className="h-9 rounded-md border-[#dfd4d8] bg-white px-3 text-xs font-medium focus-visible:ring-2 focus-visible:ring-[#efa4a9]/40 focus-visible:border-[#8a3546] shadow-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Assigned Models Table */}
          <div>
            {assignments.length > 0 ? (
              <div className="rounded-lg border border-[#e8dfe2] overflow-hidden">
                <Table>
                  <TableHeader className="bg-[#faf6f7]">
                    <TableRow className="border-b border-[#e8dfe2]">
                      <TableHead className="font-semibold text-xs text-[#5b4d52] py-2.5 pl-4">Model</TableHead>
                      <TableHead className="font-semibold text-xs text-[#5b4d52] py-2.5">
                        {editMode ? 'Date Given' : 'Date'}
                      </TableHead>
                      <TableHead className="font-semibold text-xs text-[#5b4d52] py-2.5">
                        {editMode ? `Round ${currentRound} Color` : 'Color'}
                      </TableHead>
                      <TableHead className="font-semibold text-xs text-[#5b4d52] py-2.5">Size</TableHead>
                      <TableHead className="w-10 py-2.5"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {assignments.map((row) => (
                      <TableRow key={row.id} className={`${!row.modelId ? 'hidden' : ''} hover:bg-[#fdf9fa] border-b border-[#f2eaed] last:border-b-0`}>
                        <TableCell className="py-3 pl-4">
                          <div className="flex flex-col">
                            <span className="text-sm font-semibold text-[#231b1e]">{row.modelName || 'Unknown Model'}</span>
                            <span className="text-[11px] text-[#7c6d72]">{row.modelEmail}</span>
                          </div>
                        </TableCell>
                        <TableCell className="py-3">
                          <Input
                            value={row.givenForFitDate}
                            placeholder="DD/MM/YYYY"
                            onChange={e => {
                              const newAss = assignments.map(a => a.id === row.id ? { ...a, givenForFitDate: e.target.value } : a);
                              setAssignments(newAss);
                            }}
                            className="h-8 rounded-md border-[#e5d8dc] bg-white px-2.5 text-xs font-mono tabular-nums w-28 focus-visible:border-[#8a3546] shadow-none"
                          />
                        </TableCell>
                        <TableCell className="py-3">
                          <div className="space-y-1">
                            <Input
                              value={row.color}
                              placeholder="Color"
                              onChange={e => {
                                const newAss = assignments.map(a => a.id === row.id ? { ...a, color: e.target.value } : a);
                                setAssignments(newAss);
                              }}
                              className="h-8 rounded-md border-[#e5d8dc] bg-white px-2.5 text-xs font-semibold text-[#231b1e] w-28 focus-visible:border-[#8a3546] shadow-none"
                            />
                            {editMode && currentRound !== '1' && row.round1Data?.color && (
                              <p className="text-[10px] text-[#7c6d72]">R1: {row.round1Data.color}</p>
                            )}
                            {editMode && currentRound === '3' && row.round2Data?.color && (
                              <p className="text-[10px] text-[#7c6d72]">R2: {row.round2Data.color}</p>
                            )}
                            {editMode && currentRound === '4' && row.round3Data?.color && (
                              <p className="text-[10px] text-[#7c6d72]">R3: {row.round3Data.color}</p>
                            )}
                            {editMode && currentRound === '5' && row.round4Data?.color && (
                              <p className="text-[10px] text-[#7c6d72]">R4: {row.round4Data.color}</p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="py-3">
                          <Input
                            value={row.size}
                            placeholder="Size"
                            onChange={e => {
                              const newAss = assignments.map(a => a.id === row.id ? { ...a, size: e.target.value } : a);
                              setAssignments(newAss);
                            }}
                            className="h-8 rounded-md border-[#e5d8dc] bg-white px-2.5 text-xs font-semibold text-[#231b1e] w-20 focus-visible:border-[#8a3546] shadow-none"
                          />
                        </TableCell>
                        <TableCell className="py-3 pr-3 text-right">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                              const model = modelPool.find(m => m.id === row.modelId);
                              if (model) toggleModelSelection(model);
                            }}
                            className="h-8 w-8 text-[#a29398] hover:text-[#c8323e] hover:bg-rose-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <div className="text-center py-8 rounded-lg border border-dashed border-[#dfd4d8] bg-[#faf6f7]/60">
                <User className="w-6 h-6 text-[#bdaeb3] mx-auto mb-1.5" />
                <p className="text-xs text-[#6b5c61]">Select one or more models above to assign this sample.</p>
              </div>
            )}
          </div>
        </div>

        {/* Safety Notice for Unchecked Existing Models in Edit Mode */}
        {editMode && (() => {
          const activeIds = new Set(assignments.filter(a => a.modelId).map(a => a.id));
          const uncheckedIds = Array.from(new Set(deletedAssignmentIds)).filter(id => id && !activeIds.has(id));
          if (uncheckedIds.length === 0) return null;
          const uncheckedNames = uncheckedIds.map(id => deletedModelNames[id] || 'Model').join(', ');
          return (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 space-y-2">
              <p className="text-xs text-amber-900 leading-relaxed">
                <strong>Safety Protection:</strong> You unchecked <strong>{uncheckedIds.length}</strong> existing model{uncheckedIds.length > 1 ? 's' : ''} ({uncheckedNames}). By default, they will stay <strong>safe in History</strong> with all their previous feedback intact.
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="confirmDeleteUnchecked"
                  checked={confirmDeleteUnchecked}
                  onChange={e => setConfirmDeleteUnchecked(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-amber-400 accent-rose-600 cursor-pointer"
                />
                <Label htmlFor="confirmDeleteUnchecked" className="text-xs text-rose-800 font-medium cursor-pointer">
                  Also permanently delete {uncheckedIds.length > 1 ? 'these models' : 'this model'} from History
                </Label>
              </div>
            </div>
          );
        })()}

        {/* Form Footer Actions */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pt-2">
          {editMode ? (
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="notifyModelsUpdate"
                checked={notifyModelsOnUpdate}
                onChange={e => setNotifyModelsOnUpdate(e.target.checked)}
                className="h-4 w-4 rounded border-[#dfd4d8] accent-[#8a3546] cursor-pointer"
              />
              <Label htmlFor="notifyModelsUpdate" className="text-xs text-[#4c3e43] font-medium cursor-pointer">
                Send updated email notification to models
              </Label>
            </div>
          ) : showConfirmClear ? (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => {
                  setTypeOfSample('');
                  setStyleNo('');
                  setDescription('');
                  setSharedColor('');
                  setSharedSize('');
                  setAssignments([]);
                  setShowConfirmClear(false);
                }}
                className="h-9 px-3.5 text-xs"
              >
                Confirm Clear
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowConfirmClear(false)}
                className="h-9 px-3 text-xs text-[#6b5c61]"
              >
                Cancel
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setShowConfirmClear(true);
                setTimeout(() => setShowConfirmClear(false), 4000);
              }}
              className="text-xs text-[#6b5c61] hover:text-[#231b1e] hover:bg-[#efe6e9]"
            >
              Clear Form
            </Button>
          )}

          <Button
            type="submit"
            size="lg"
            className="px-8 h-10 bg-[#8a3546] hover:bg-[#732a39] text-white font-semibold text-sm rounded-lg shadow-xs w-full sm:w-auto cursor-pointer"
            disabled={submitting}
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                {editMode ? 'Updating...' : 'Submitting...'}
              </>
            ) : editMode ? (
              `Update Round ${currentRound} & Sync`
            ) : (
              'Submit Fit Request'
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}
