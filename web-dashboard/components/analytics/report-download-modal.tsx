'use client';

import React, { useState, useEffect } from 'react';
import { apiRequest } from '@/lib/api';
import { ModalDialog } from '@/components/ui/modal-dialog';
import { Button } from '@/components/ui/button';
import { Calendar, Download, FileText, Loader2 } from 'lucide-react';

interface ReportDownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialFrom?: string;
  initialTo?: string;
}

function getIstDateOffset(daysAgo: number = 0): string {
  const istMs = Date.now() + 330 * 60 * 1000 - daysAgo * 86400000;
  return new Date(istMs).toISOString().slice(0, 10);
}

export function ReportDownloadModal({
  isOpen,
  onClose,
  initialFrom,
  initialTo,
}: ReportDownloadModalProps) {
  const todayStr = getIstDateOffset(0);
  const [fromDate, setFromDate] = useState(initialFrom || todayStr);
  const [toDate, setToDate] = useState(initialTo || initialFrom || todayStr);
  const [activeQuick, setActiveQuick] = useState<string>('1d');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const f = initialFrom || getIstDateOffset(0);
      const t = initialTo || f;
      setFromDate(f);
      setToDate(t);
      setActiveQuick(f === t && f === getIstDateOffset(0) ? '1d' : 'custom');
    }
  }, [isOpen, initialFrom, initialTo]);

  const applyQuickRange = (key: '1d' | 'yesterday' | '2d' | '3d' | '7d' | 'month') => {
    const today = getIstDateOffset(0);
    setActiveQuick(key);
    if (key === '1d') {
      setFromDate(today);
      setToDate(today);
    } else if (key === 'yesterday') {
      const y = getIstDateOffset(1);
      setFromDate(y);
      setToDate(y);
    } else if (key === '2d') {
      setFromDate(getIstDateOffset(1));
      setToDate(today);
    } else if (key === '3d') {
      setFromDate(getIstDateOffset(2));
      setToDate(today);
    } else if (key === '7d') {
      setFromDate(getIstDateOffset(6));
      setToDate(today);
    } else if (key === 'month') {
      setFromDate(`${today.slice(0, 7)}-01`);
      setToDate(today);
    }
  };

  const handleDownload = async () => {
    if (!fromDate || !toDate || downloading) return;
    setDownloading(true);
    try {
      const [normFrom, normTo] =
        fromDate <= toDate ? [fromDate, toDate] : [toDate, fromDate];
      const isSingle = normFrom === normTo;
      const query = isSingle
        ? `?date=${encodeURIComponent(normFrom)}`
        : `?from=${encodeURIComponent(normFrom)}&to=${encodeURIComponent(normTo)}`;
      const filename = isSingle
        ? `Daily-Report-${normFrom}.pdf`
        : `Sales-Report-${normFrom}-to-${normTo}.pdf`;

      const blob = await apiRequest<Blob>(`/analytics/daily-report-pdf${query}`);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      onClose();
    } catch (err: unknown) {
      alert((err as Error).message || 'Failed to download report PDF');
    } finally {
      setDownloading(false);
    }
  };

  const quickOptions: Array<{ key: '1d' | 'yesterday' | '2d' | '3d' | '7d' | 'month'; label: string }> = [
    { key: '1d', label: 'Today (1 Day)' },
    { key: 'yesterday', label: 'Yesterday (1 Day)' },
    { key: '2d', label: 'Last 2 Days' },
    { key: '3d', label: 'Last 3 Days' },
    { key: '7d', label: 'Last 7 Days' },
    { key: 'month', label: 'This Month' },
  ];

  const isSingleDay = fromDate === toDate;

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      title="Download Sales & Transactions Report"
      subtitle="Select 1 day, multiple days, or a custom date range for PDF export"
      maxWidth="md"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={downloading}>
            Cancel
          </Button>
          <Button type="button" onClick={handleDownload} disabled={downloading || !fromDate || !toDate}>
            {downloading ? (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            ) : (
              <Download className="h-4 w-4 mr-1.5" />
            )}
            {downloading ? 'Generating PDF...' : 'Download PDF Report'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground block mb-2">
            Quick Duration
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {quickOptions.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => applyQuickRange(opt.key)}
                className={`px-3 py-2 rounded-xl text-xs font-semibold border transition text-left ${
                  activeQuick === opt.key
                    ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                    : 'bg-muted/40 text-foreground border-border hover:bg-muted'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-3.5 rounded-2xl border border-border bg-muted/20 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <Calendar className="h-4 w-4 text-primary" />
            <span>Custom Date / Range</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                From Date
              </label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setActiveQuick('custom');
                }}
                className="w-full px-3 py-2 rounded-xl bg-background border border-input text-xs font-semibold text-foreground focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                To Date
              </label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setActiveQuick('custom');
                }}
                className="w-full px-3 py-2 rounded-xl bg-background border border-input text-xs font-semibold text-foreground focus:outline-none focus:border-primary"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 p-3 rounded-xl bg-primary/5 border border-primary/20 text-xs text-foreground">
          <FileText className="h-4 w-4 text-primary shrink-0" />
          <div>
            {isSingleDay ? (
              <span>
                Single-day report for <strong>{fromDate}</strong> (includes Opening & Closing Cash Till reconciliation).
              </span>
            ) : (
              <span>
                Multi-day range report from <strong>{fromDate <= toDate ? fromDate : toDate}</strong> to{' '}
                <strong>{fromDate <= toDate ? toDate : fromDate}</strong>.
              </span>
            )}
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
