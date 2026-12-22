import React, { useState, useEffect, useMemo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import {
  Bell,
  Send,
  Loader2,
  Copy,
  Check,
  ExternalLink,
  CheckCircle2,
  Mail,
} from 'lucide-react';
import { toast } from 'sonner';
import { saveToGoogleSheets } from '../services/googleSheetsService';

export interface ReminderSubmission {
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

interface ReminderMailModalProps {
  isOpen: boolean;
  onClose: () => void;
  submission: ReminderSubmission | null;
  initialAssignmentId?: string | null;
  initialRound?: string;
  onReminderSent?: (assignmentIds: string[], round: string) => void;
}

export function buildFeedbackLink(
  sub: ReminderSubmission,
  assignment: any,
  round: string
): string {
  let appBaseUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const envAppUrl = import.meta.env.VITE_APP_URL;
  if (envAppUrl && envAppUrl !== 'undefined' && envAppUrl.length > 5) {
    appBaseUrl = envAppUrl;
  }
  if (appBaseUrl.endsWith('/')) {
    appBaseUrl = appBaseUrl.slice(0, -1);
  }

  const roundNum = round || '1';
  const rData = assignment?.[`round${roundNum}`] || {};
  if (
    rData?.link &&
    typeof rData.link === 'string' &&
    rData.link.startsWith('http') &&
    assignment?.id &&
    rData.link.includes(`assignmentId=${assignment.id}`) &&
    rData.link.includes(`round=${roundNum}`)
  ) {
    return rData.link;
  }

  const givenDate = rData.given_for_fit_date || assignment.given_for_fit_date || '';
  const color = rData.color || (roundNum === '1' ? assignment.color : '') || '';
  const size = assignment.size || '';
  const targetTabName = sub.series || 'General';
  const dateQuery = givenDate.trim() ? `&givenDate=${encodeURIComponent(givenDate.trim())}` : '';
  const tabQuery = `&tabName=${encodeURIComponent(targetTabName)}&series=${encodeURIComponent(targetTabName)}`;
  const samplePhotoUrl =
    rData.sample_photo_url || sub.sample_photo_url || assignment.sample_photo_url || '';
  const photoQuery =
    samplePhotoUrl && samplePhotoUrl.length > 5
      ? `&samplePhoto=${encodeURIComponent(samplePhotoUrl)}`
      : '';
  const metaQuery = `&styleNo=${encodeURIComponent((sub.style_number || '').trim())}&sampleType=${encodeURIComponent(sub.type_of_sample || '')}&modelName=${encodeURIComponent(assignment.model_name || '')}&modelEmail=${encodeURIComponent(assignment.model_email || '')}&size=${encodeURIComponent(size)}&color=${encodeURIComponent(color)}${tabQuery}${photoQuery}`;

  return `${appBaseUrl}/?submissionId=${sub.id}&assignmentId=${assignment.id}&round=${roundNum}${dateQuery}${metaQuery}`;
}

export function buildReminderHtml(params: {
  modelName: string;
  styleNo: string;
  round: string;
  sampleType: string;
  size: string;
  color: string;
  instructions: string;
  message: string;
  feedbackLink: string;
  samplePhotoUrl?: string;
}): string {
  const {
    modelName,
    styleNo,
    round,
    sampleType,
    size,
    color,
    instructions,
    message,
    feedbackLink,
    samplePhotoUrl,
  } = params;

  const safePhoto =
    samplePhotoUrl && (samplePhotoUrl.startsWith('http') || samplePhotoUrl.startsWith('data:image'))
      ? `<div style="text-align:center;margin:20px 0;background-color:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:14px;">
          <p style="margin:0 0 8px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#92400e;">Garment Sample Reference Photo</p>
          <a href="${samplePhotoUrl}" target="_blank" style="display:inline-block;text-decoration:none;">
            <img src="${samplePhotoUrl}" alt="Sample Photo for Style ${styleNo}" style="max-height:260px;max-width:100%;border-radius:8px;object-fit:contain;border:1px solid #fcd34d;" />
          </a>
        </div>`
      : '';

  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;margin:0 auto;border:1px solid #f3d9a4;border-radius:12px;overflow:hidden;background-color:#ffffff;">
    <div style="background:linear-gradient(135deg,#b45309 0%,#d97706 55%,#f59e0b 100%);padding:22px 24px;text-align:center;color:#ffffff;">
      <p style="margin:0;font-size:18px;font-weight:700;letter-spacing:-0.2px;">Gentle Reminder — Fit Feedback Pending</p>
      <p style="margin:6px 0 0;font-size:13px;font-weight:600;opacity:0.95;">Style: ${styleNo} | Round ${round}</p>
    </div>
    <div style="padding:24px;">
      <p style="font-size:15px;color:#1f2937;margin:0 0 12px 0;">Hello <strong>${modelName}</strong>,</p>
      <p style="font-size:14px;color:#374151;line-height:1.6;margin:0 0 18px 0;background-color:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:12px 14px;">
        ${message}
      </p>
      ${safePhoto}
      <table style="width:100%;border-collapse:collapse;font-size:13px;margin:16px 0;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">
        <thead>
          <tr style="background-color:#fef3c7;">
            <th style="text-align:left;padding:9px 12px;color:#92400e;font-weight:700;border-bottom:1px solid #fde68a;width:36%;">Field</th>
            <th style="text-align:left;padding:9px 12px;color:#92400e;font-weight:700;border-bottom:1px solid #fde68a;">Value</th>
          </tr>
        </thead>
        <tbody>
          <tr><td style="padding:8px 12px;color:#6b7280;border-bottom:1px solid #f3f4f6;font-weight:600;">Sample Type</td><td style="padding:8px 12px;color:#111827;border-bottom:1px solid #f3f4f6;font-weight:600;">${sampleType || '-'}</td></tr>
          <tr><td style="padding:8px 12px;color:#6b7280;border-bottom:1px solid #f3f4f6;font-weight:600;">Style No</td><td style="padding:8px 12px;color:#111827;border-bottom:1px solid #f3f4f6;font-weight:700;">${styleNo}</td></tr>
          <tr><td style="padding:8px 12px;color:#6b7280;border-bottom:1px solid #f3f4f6;font-weight:600;">Round</td><td style="padding:8px 12px;color:#b45309;border-bottom:1px solid #f3f4f6;font-weight:700;">Round ${round}</td></tr>
          <tr><td style="padding:8px 12px;color:#6b7280;border-bottom:1px solid #f3f4f6;font-weight:600;">Size</td><td style="padding:8px 12px;color:#111827;border-bottom:1px solid #f3f4f6;font-weight:600;">${size || '-'}</td></tr>
          <tr><td style="padding:8px 12px;color:#6b7280;border-bottom:1px solid #f3f4f6;font-weight:600;">Color</td><td style="padding:8px 12px;color:#111827;border-bottom:1px solid #f3f4f6;font-weight:600;">${color || '-'}</td></tr>
          <tr><td style="padding:8px 12px;color:#6b7280;font-weight:600;vertical-align:top;">Instructions</td><td style="padding:8px 12px;color:#374151;">${instructions || '-'}</td></tr>
        </tbody>
      </table>
      <div style="text-align:center;margin:26px 0 16px;">
        <a href="${feedbackLink}" style="background:linear-gradient(135deg,#b45309 0%,#d97706 100%);color:#ffffff;padding:13px 28px;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;display:inline-block;">
          Submit Round ${round} Feedback Now
        </a>
      </div>
      <div style="border-top:1px solid #f3f4f6;padding-top:14px;margin-top:16px;">
        <p style="margin:0 0 4px 0;font-size:11px;color:#6b7280;">Direct Round ${round} Feedback Link:</p>
        <p style="margin:0;font-size:11px;color:#b45309;word-break:break-all;">${feedbackLink}</p>
      </div>
    </div>
    <div style="background-color:#fffbeb;padding:12px;text-align:center;border-top:1px solid #fde68a;font-size:11px;color:#92400e;">
      SOIE Fit Management System · Gentle Reminder
    </div>
  </div>`;
}

export function ReminderMailModal({
  isOpen,
  onClose,
  submission,
  initialAssignmentId,
  initialRound = '1',
  onReminderSent,
}: ReminderMailModalProps) {
  const [round, setRound] = useState(initialRound);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [customMessage, setCustomMessage] = useState('');
  const [customSubject, setCustomSubject] = useState('');
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);

  const assignments = submission?.assignments || [];

  // Determine default message & subject whenever submission or round changes
  useEffect(() => {
    if (!submission) return;
    const style = (submission.style_number || '').trim();
    setCustomSubject(`Gentle Reminder: Pending Fit Comments for Style ${style} (Round ${round})`);
    setCustomMessage(
      `Just a gentle reminder — we are waiting for your Round ${round} fit comments on Style ${style}. Your quick feedback helps us stay on schedule for the next fitting stage. Thank you!`
    );
  }, [submission?.id, submission?.style_number, round]);

  const hasModelRoundFeedback = (a: any, r: string): boolean => {
    const rd = a?.[`round${r}`] || a?.[`round_${r}`];
    if (!rd) return false;
    return Boolean(
      (typeof rd.received_date === 'string' && rd.received_date.trim()) ||
        (typeof rd.fit_date === 'string' && rd.fit_date.trim()) ||
        (typeof rd.comments_date === 'string' && rd.comments_date.trim()) ||
        (typeof rd.comments_received_date === 'string' && rd.comments_received_date.trim()) ||
        (typeof rd.before_wash === 'string' && rd.before_wash.trim()) ||
        (typeof rd.after_wash === 'string' && rd.after_wash.trim()) ||
        (typeof rd.fabric_trims === 'string' && rd.fabric_trims.trim()) ||
        (typeof rd.feedback === 'string' && rd.feedback.trim()) ||
        (typeof rd.comments === 'string' && rd.comments.trim()) ||
        rd.submitted_at ||
        (Array.isArray(rd.attachments) && rd.attachments.length > 0)
    );
  };

  const isModelAssignedToRound = (a: any, r: string): boolean => {
    if (r === '1') return true;
    const rd = a?.[`round${r}`] || a?.[`round_${r}`];
    if (!rd) return false;
    return Boolean(
      rd.given_for_fit_date ||
        rd.color ||
        rd.link ||
        rd.sheet_synced ||
        rd.email_sent ||
        hasModelRoundFeedback(a, r)
    );
  };

  // Initialize selected models when modal opens
  useEffect(() => {
    if (!isOpen || !submission) return;
    const targetRound = initialRound || '1';
    setRound(targetRound);
    if (initialAssignmentId) {
      setSelectedIds([initialAssignmentId]);
      setPreviewId(initialAssignmentId);
    } else {
      // Pre-select ONLY models assigned to the chosen round who haven't submitted feedback yet
      const inRound = (submission.assignments || []).filter((a) =>
        isModelAssignedToRound(a, targetRound)
      );
      const pending = inRound.filter((a) => !hasModelRoundFeedback(a, targetRound));
      const defaultIds = (pending.length > 0 ? pending : inRound).map((a) => a.id);
      setSelectedIds(defaultIds);
      setPreviewId(defaultIds[0] || submission.assignments?.[0]?.id || null);
    }
  }, [isOpen, submission?.id, initialAssignmentId, initialRound]);

  const previewAssignment = useMemo(() => {
    if (!assignments.length) return null;
    return (
      assignments.find((a) => a.id === previewId) ||
      assignments.find((a) => selectedIds.includes(a.id)) ||
      assignments[0]
    );
  }, [assignments, previewId, selectedIds]);

  if (!submission) return null;

  const getModelRoundColor = (a: any, r: string) => {
    const rd = a?.[`round${r}`];
    if (rd?.color) return rd.color;
    if (r === '1') return a?.color || '-';
    return '-';
  };

  const getModelPhotoUrl = (a: any, r: string) => {
    const rd = a?.[`round${r}`];
    return rd?.sample_photo_url || submission.sample_photo_url || '';
  };

  const previewColor = previewAssignment ? getModelRoundColor(previewAssignment, round) : '-';
  const previewPhotoUrl = previewAssignment ? getModelPhotoUrl(previewAssignment, round) : '';
  const previewLink = previewAssignment ? buildFeedbackLink(submission, previewAssignment, round) : '';

  const toggleModel = (id: string) => {
    setSelectedIds((prev) => {
      const exists = prev.includes(id);
      const next = exists ? prev.filter((item) => item !== id) : [...prev, id];
      if (!exists) setPreviewId(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.length === assignments.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(assignments.map((a) => a.id));
    }
  };

  const buildPlainText = (a: any) => {
    const link = buildFeedbackLink(submission, a, round);
    const color = getModelRoundColor(a, round);
    return [
      `Gentle Reminder — Fit Feedback Pending — Style: ${submission.style_number} | Round ${round}`,
      '',
      `Hello ${a.model_name},`,
      '',
      customMessage,
      '',
      `Sample Type: ${submission.type_of_sample}`,
      `Style No: ${submission.style_number}`,
      `Round: Round ${round}`,
      `Size: ${a.size || '-'}`,
      `Color: ${color}`,
      `Instructions: ${submission.description || '-'}`,
      '',
      `Submit Round ${round} Feedback Now:`,
      link,
    ].join('\n');
  };

  const handleCopyFormatted = async () => {
    if (!previewAssignment) return;
    const html = buildReminderHtml({
      modelName: previewAssignment.model_name,
      styleNo: submission.style_number.trim(),
      round,
      sampleType: submission.type_of_sample,
      size: previewAssignment.size || '-',
      color: previewColor,
      instructions: submission.description || '-',
      message: customMessage,
      feedbackLink: previewLink,
      samplePhotoUrl: previewPhotoUrl,
    });
    const plain = buildPlainText(previewAssignment);

    try {
      if (navigator.clipboard && 'ClipboardItem' in window) {
        const item = new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        });
        await navigator.clipboard.write([item]);
      } else {
        await navigator.clipboard.writeText(plain);
      }
      setCopied(true);
      toast.success(`Copied formatted reminder email for ${previewAssignment.model_name}`);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      try {
        await navigator.clipboard.writeText(plain);
        setCopied(true);
        toast.success(`Copied reminder text for ${previewAssignment.model_name}`);
        setTimeout(() => setCopied(false), 2500);
      } catch {
        toast.error('Could not copy to clipboard');
      }
    }
  };

  const handleSendReminders = async () => {
    const targets = assignments.filter((a) => selectedIds.includes(a.id));
    if (targets.length === 0) {
      toast.error('Select at least one model to send a reminder.');
      return;
    }

    setSending(true);
    const toastId = toast.loading(
      `Sending Round ${round} reminder to ${targets.length} model${targets.length > 1 ? 's' : ''}...`
    );

    const sentIds: string[] = [];
    for (let i = 0; i < targets.length; i++) {
      const a = targets[i];
      if (targets.length > 1) {
        toast.loading(`Sending reminder ${i + 1}/${targets.length}: ${a.model_name}...`, {
          id: toastId,
        });
      }

      const feedbackLink = buildFeedbackLink(submission, a, round);
      const modelColor = getModelRoundColor(a, round);
      const photoUrl = getModelPhotoUrl(a, round);
      const htmlBody = buildReminderHtml({
        modelName: a.model_name,
        styleNo: submission.style_number.trim(),
        round,
        sampleType: submission.type_of_sample,
        size: a.size || '-',
        color: modelColor,
        instructions: submission.description || '-',
        message: customMessage,
        feedbackLink,
        samplePhotoUrl: photoUrl,
      });

      const payload = {
        type: 'SEND_REMINDER',
        isReminder: true,
        triggerEmail: true,
        assignmentId: a.id,
        submissionId: submission.id,
        modelName: a.model_name,
        modelEmail: a.model_email,
        email: a.model_email,
        recipientEmail: a.model_email,
        sampleType: submission.type_of_sample,
        styleNo: submission.style_number.trim(),
        description: submission.description,
        size: a.size || '-',
        color: modelColor,
        round,
        link: feedbackLink,
        responseUrl: feedbackLink,
        samplePhotoUrl: photoUrl,
        customSubject,
        customMessage,
        htmlBody,
        senderEmail: submission.submitted_by || 'Admin',
        senderName: 'SOIE Fit Comments',
      };

      const res = await saveToGoogleSheets(payload);
      if (res.success) {
        sentIds.push(a.id);
      }

      if (i < targets.length - 1) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }

    setSending(false);
    toast.dismiss(toastId);

    if (sentIds.length > 0) {
      // Record reminder timestamps locally
      try {
        const map = JSON.parse(localStorage.getItem('fit_reminder_sent_map') || '{}');
        const nowIso = new Date().toISOString();
        sentIds.forEach((id) => {
          map[`${id}_r${round}`] = nowIso;
        });
        localStorage.setItem('fit_reminder_sent_map', JSON.stringify(map));
      } catch {}

      onReminderSent?.(sentIds, round);
      toast.success(
        sentIds.length === targets.length
          ? `Reminder mail sent to ${sentIds.length} model${sentIds.length > 1 ? 's' : ''}!`
          : `Sent to ${sentIds.length}/${targets.length} models.`
      );
      onClose();
    } else {
      toast.error('Reminder webhook call failed. Use Copy Email or Open in Gmail below.');
    }
  };

  const gmailComposeUrl = previewAssignment
    ? `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
        previewAssignment.model_email
      )}&su=${encodeURIComponent(customSubject)}&body=${encodeURIComponent(
        buildPlainText(previewAssignment)
      )}`
    : '#';

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-5xl w-[95vw] max-h-[90vh] p-0 overflow-hidden flex flex-col gap-0 border border-[#e6cfd4]">
        {/* Modal Header */}
        <DialogHeader className="px-6 py-4 bg-gradient-to-r from-[#b45309] via-[#d97706] to-[#f59e0b] text-white shrink-0">
          <div className="flex items-center justify-between pr-8 gap-4">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg bg-white/20 flex items-center justify-center shrink-0">
                <Bell className="w-4 h-4 text-white" />
              </div>
              <div>
                <DialogTitle className="text-base font-semibold text-white font-sans">
                  Send Gentle Reminder Email
                </DialogTitle>
                <DialogDescription className="text-xs text-amber-50/95 mt-0.5">
                  Style <span className="font-mono font-semibold">{submission.style_number}</span> · {submission.type_of_sample}
                </DialogDescription>
              </div>
            </div>

            {/* Round Selector */}
            <div className="flex items-center gap-1 bg-black/15 p-1 rounded-lg">
              {['1', '2', '3', '4', '5'].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRound(r)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                    round === r
                      ? 'bg-white text-amber-800 shadow-xs'
                      : 'text-white/90 hover:bg-white/15'
                  }`}
                >
                  R{r}
                </button>
              ))}
            </div>
          </div>
        </DialogHeader>

        {/* Two-column body: Left = Composer & Recipients, Right = Exact Live Email Preview */}
        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 min-h-0 overflow-hidden">
          {/* Left Panel: Recipients & Message */}
          <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[#ece3e6] p-5 space-y-4 overflow-y-auto bg-[#fcfafb]">
            {/* Recipients */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-[#3a262c]">
                  Select Models ({selectedIds.length}/{assignments.length})
                </Label>
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="text-xs font-semibold text-[#8a3546] hover:underline cursor-pointer"
                >
                  {selectedIds.length === assignments.length ? 'Clear all' : 'Select all'}
                </button>
              </div>

              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {assignments.map((a) => {
                  const isChecked = selectedIds.includes(a.id);
                  const isPreviewing = previewAssignment?.id === a.id;
                  const hasFeedback = hasModelRoundFeedback(a, round);
                  return (
                    <div
                      key={a.id}
                      onClick={() => setPreviewId(a.id)}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-all ${
                        isPreviewing
                          ? 'bg-amber-50/80 border-amber-300'
                          : 'bg-white border-[#e8dfe2] hover:bg-[#faf6f7]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleModel(a.id)}
                          onClick={(e) => e.stopPropagation()}
                          className="h-3.5 w-3.5 rounded accent-amber-600 cursor-pointer shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-[#231b1e] truncate">{a.model_name}</p>
                          <p className="text-[11px] text-[#7c6d72] truncate">{a.model_email}</p>
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-semibold whitespace-nowrap shrink-0 ${
                          hasFeedback ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {hasFeedback ? 'Submitted' : 'Pending'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Subject */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-[#3a262c]">Email Subject</Label>
              <Input
                value={customSubject}
                onChange={(e) => setCustomSubject(e.target.value)}
                className="h-9 text-xs bg-white border-[#dfd4d8] focus-visible:border-amber-600 shadow-none"
              />
            </div>

            {/* Reminder Note */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-[#3a262c]">Reminder Message</Label>
              <textarea
                rows={4}
                value={customMessage}
                onChange={(e) => setCustomMessage(e.target.value)}
                className="w-full rounded-lg border border-[#dfd4d8] bg-white px-3 py-2 text-xs text-[#231b1e] leading-relaxed focus-visible:outline-none focus-visible:border-amber-600 resize-none"
              />
            </div>

            {/* Secondary Utilities */}
            {previewAssignment && (
              <div className="pt-2 border-t border-[#ece3e6] flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCopyFormatted}
                  className="h-8 text-xs border-[#dfd4d8] text-[#3a262c] hover:bg-white flex items-center gap-1.5"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copied ? 'Copied' : 'Copy Formatted Email'}
                </Button>
                <a
                  href={gmailComposeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#dfd4d8] bg-white hover:bg-amber-50 text-xs font-medium text-[#3a262c] transition-colors"
                >
                  <Mail className="w-3.5 h-3.5 text-amber-700" />
                  Open in Gmail
                  <ExternalLink className="w-3 h-3 text-[#8f7e84]" />
                </a>
              </div>
            )}
          </div>

          {/* Right Panel: Live Amber/Gold Reminder Email Preview */}
          <div className="lg:col-span-7 p-5 bg-[#f4f1f2] overflow-y-auto">
            {previewAssignment ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs text-[#6b5c61]">
                  <span>
                    Preview for <strong className="text-[#231b1e]">{previewAssignment.model_name}</strong> ({previewAssignment.model_email})
                  </span>
                  <span className="font-mono text-[11px] text-amber-800">Round {round}</span>
                </div>

                {/* Email Card Preview */}
                <div className="bg-white rounded-xl border border-amber-200 overflow-hidden shadow-xs">
                  {/* Subject line bar */}
                  <div className="px-4 py-2 bg-amber-50/70 border-b border-amber-200/80 text-xs text-[#4c3e43]">
                    <span className="font-semibold text-amber-900 mr-1.5">Subject:</span>
                    {customSubject}
                  </div>

                  {/* Amber/Gold Header */}
                  <div className="bg-gradient-to-r from-[#b45309] via-[#d97706] to-[#f59e0b] px-5 py-4 text-center text-white">
                    <p className="text-sm font-bold tracking-tight">
                      Gentle Reminder — Fit Feedback Pending — Style: {submission.style_number} | Round {round}
                    </p>
                  </div>

                  {/* Email Body */}
                  <div className="p-5 space-y-4 text-xs text-[#231b1e]">
                    <p className="text-sm">
                      Hello <strong>{previewAssignment.model_name}</strong>,
                    </p>

                    <p className="leading-relaxed bg-amber-50/70 border border-amber-200/70 rounded-lg px-3.5 py-2.5 text-[#3f3126]">
                      "{customMessage}"
                    </p>

                    {/* Garment Sample Reference Photo if attached */}
                    {previewPhotoUrl && (
                      <div className="rounded-lg bg-amber-50/50 border border-amber-200 p-3 text-center space-y-1.5">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-800">
                          Garment Sample Reference Photo
                        </p>
                        <img
                          src={previewPhotoUrl}
                          alt={`Sample ${submission.style_number}`}
                          className="max-h-36 mx-auto rounded-md object-contain border border-amber-200"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    )}

                    {/* Field / Value Table */}
                    <div className="rounded-lg border border-[#e5e0e2] overflow-hidden">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="bg-amber-50 text-amber-900 border-b border-amber-200">
                            <th className="text-left font-semibold py-2 px-3 w-1/3">Field</th>
                            <th className="text-left font-semibold py-2 px-3">Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#f2eaed]">
                          <tr>
                            <td className="py-1.5 px-3 text-[#6b5c61] font-medium">Sample Type</td>
                            <td className="py-1.5 px-3 font-semibold text-[#231b1e]">{submission.type_of_sample || '-'}</td>
                          </tr>
                          <tr>
                            <td className="py-1.5 px-3 text-[#6b5c61] font-medium">Style No</td>
                            <td className="py-1.5 px-3 font-mono font-bold text-[#231b1e]">{submission.style_number}</td>
                          </tr>
                          <tr>
                            <td className="py-1.5 px-3 text-[#6b5c61] font-medium">Round</td>
                            <td className="py-1.5 px-3 font-semibold text-amber-800">Round {round}</td>
                          </tr>
                          <tr>
                            <td className="py-1.5 px-3 text-[#6b5c61] font-medium">Size</td>
                            <td className="py-1.5 px-3 font-semibold text-[#231b1e]">{previewAssignment.size || '-'}</td>
                          </tr>
                          <tr>
                            <td className="py-1.5 px-3 text-[#6b5c61] font-medium">Color</td>
                            <td className="py-1.5 px-3 font-semibold text-[#231b1e]">{previewColor}</td>
                          </tr>
                          <tr>
                            <td className="py-1.5 px-3 text-[#6b5c61] font-medium align-top">Instructions</td>
                            <td className="py-1.5 px-3 text-[#3a262c]">{submission.description || '-'}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {/* CTA Button + Same Round Feedback Link */}
                    <div className="pt-2 text-center space-y-2">
                      <span className="inline-block bg-gradient-to-r from-[#b45309] to-[#d97706] text-white font-semibold text-xs px-6 py-2.5 rounded-lg shadow-xs">
                        Submit Round {round} Feedback Now
                      </span>
                      <p className="text-[11px] text-amber-800 break-all font-mono px-2">
                        {previewLink}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#6b5c61]">
                No model selected for preview.
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-white border-t border-[#e8dfe2] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-[#6b5c61]">
            <CheckCircle2 className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>Sends the exact Round {round} feedback link without modifying Google Sheet data.</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              className="h-9 px-4 text-xs border-[#dfd4d8]"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={sending || selectedIds.length === 0}
              onClick={handleSendReminders}
              className="h-9 px-5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white flex items-center gap-1.5 cursor-pointer"
            >
              {sending ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Sending...
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  Send Reminder ({selectedIds.length})
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
