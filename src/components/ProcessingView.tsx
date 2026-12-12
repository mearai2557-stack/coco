import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Flame,
  PackageCheck,
  RefreshCw,
  Sun,
  Thermometer,
  Trash2,
} from 'lucide-react';
import type { DashboardSummary, ProcessingBatch, ProcessingBatchStatus } from '../types';
import { formatDateThai, formatKg, formatThb, todayIso } from '../lib/format';
import { exportProcessingListPdf, exportSingleBatchPdf } from '../lib/pdfReport';

interface ProcessingViewProps {
  batches: ProcessingBatch[];
  summary: DashboardSummary;
  onStartBatch: (data: {
    startedDate: string;
    freshUsedKg: number;
    wetPurchasedUsedKg: number;
    wetBeanKg: number;
    processingExpense: number;
    notes: string;
  }) => Promise<void>;
  onAddFermentationLog: (
    batchId: number,
    data: {
      logDate: string;
      logTime: string;
      temperatureC: number;
      turned: boolean;
      notes: string;
    }
  ) => Promise<void>;
  onDeleteFermentationLog: (batchId: number, logId: number) => Promise<void>;
  onStartDrying: (
    batchId: number,
    data: {
      dryingStartedDate: string;
      extraExpense: number;
      notes: string;
    }
  ) => Promise<void>;
  onCompleteBatch: (
    batchId: number,
    data: {
      dryingStartedDate?: string;
      completedDate: string;
      bulkLossKg: number;
      gradeAKg: number;
      gradeBKg: number;
      gradeCKg: number;
      extraExpense: number;
      notes: string;
    }
  ) => Promise<void>;
}

function currentTimeHm(): string {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function diffDays(startIso: string | null | undefined, endIso: string | null | undefined): number | null {
  if (!startIso || !endIso) return null;
  const s = new Date(`${startIso.slice(0, 10)}T00:00:00Z`).getTime();
  const e = new Date(`${endIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  return Math.max(0, Math.round((e - s) / 86400000));
}

export function ProcessingView({
  batches,
  summary,
  onStartBatch,
  onAddFermentationLog,
  onDeleteFermentationLog,
  onStartDrying,
  onCompleteBatch,
}: ProcessingViewProps) {
  // Step 1: Start fermentation batch form
  const [startedDate, setStartedDate] = useState(todayIso());
  const [freshUsedKg, setFreshUsedKg] = useState('');
  const [wetPurchasedUsedKg, setWetPurchasedUsedKg] = useState('');
  const [wetBeanKg, setWetBeanKg] = useState('');
  const [wetBeanTouched, setWetBeanTouched] = useState(false);
  const [processingExpense, setProcessingExpense] = useState('0');
  const [startNotes, setStartNotes] = useState('');
  const [starting, setStarting] = useState(false);

  // Step 2: Fermentation monitoring panel state (expanded batch ID + quick-add form)
  const [openLogBatchId, setOpenLogBatchId] = useState<number | null>(null);
  const [logDate, setLogDate] = useState(todayIso());
  const [logTime, setLogTime] = useState(currentTimeHm());
  const [temperatureC, setTemperatureC] = useState('');
  const [turned, setTurned] = useState(true);
  const [logNotes, setLogNotes] = useState('');
  const [savingLog, setSavingLog] = useState(false);

  // Step 3: Start drying modal
  const [dryingBatch, setDryingBatch] = useState<ProcessingBatch | null>(null);
  const [dryingStartedDate, setDryingStartedDate] = useState(todayIso());
  const [dryingExtraExpense, setDryingExtraExpense] = useState('0');
  const [dryingNotes, setDryingNotes] = useState('');
  const [savingDrying, setSavingDrying] = useState(false);

  // Step 4: Harvest / completion modal
  const [completingBatch, setCompletingBatch] = useState<ProcessingBatch | null>(null);
  const [completeDryingDate, setCompleteDryingDate] = useState('');
  const [completedDate, setCompletedDate] = useState(todayIso());
  const [bulkLossKg, setBulkLossKg] = useState('0');
  const [gradeAKg, setGradeAKg] = useState('');
  const [gradeBKg, setGradeBKg] = useState('');
  const [gradeCKg, setGradeCKg] = useState('');
  const [extraExpense, setExtraExpense] = useState('0');
  const [completeNotes, setCompleteNotes] = useState('');
  const [exportingPdfId, setExportingPdfId] = useState<'list' | number | null>(null);
  const [completing, setCompleting] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'all' | ProcessingBatchStatus>('all');

  const freshInputNum = Number(freshUsedKg) || 0;
  const wetInputNum = Number(wetPurchasedUsedKg) || 0;
  const freshAvailable = summary.fresh_stock_kg;
  const wetAvailable = summary.wet_stock_kg;

  const freshInsufficient = freshInputNum > freshAvailable + 0.001;
  const wetInsufficient = wetInputNum > wetAvailable + 0.001;

  const estRawCostAllocated =
    freshInputNum * summary.avg_fresh_cost_per_kg + wetInputNum * summary.avg_wet_cost_per_kg;

  const fermentingBatches = batches.filter((b) => b.status === 'fermenting');
  const dryingBatches = batches.filter((b) => b.status === 'drying');
  const completedBatches = batches.filter((b) => b.status === 'completed');

  const visibleBatches = batches.filter((b) => {
    if (statusFilter === 'all') return true;
    return b.status === statusFilter;
  });

  const handleWetPurchasedChange = (val: string) => {
    setWetPurchasedUsedKg(val);
    if (!wetBeanTouched && (Number(freshUsedKg) || 0) === 0) {
      setWetBeanKg(val);
    }
  };

  const handleStartSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (freshInsufficient || wetInsufficient) return;
    if (freshInputNum <= 0 && wetInputNum <= 0) return;
    setStarting(true);
    try {
      await onStartBatch({
        startedDate,
        freshUsedKg: freshInputNum,
        wetPurchasedUsedKg: wetInputNum,
        wetBeanKg: Number(wetBeanKg),
        processingExpense: Number(processingExpense) || 0,
        notes: startNotes,
      });
      setFreshUsedKg('');
      setWetPurchasedUsedKg('');
      setWetBeanKg('');
      setWetBeanTouched(false);
      setProcessingExpense('0');
      setStartNotes('');
    } finally {
      setStarting(false);
    }
  };

  const toggleLogPanel = (batch: ProcessingBatch) => {
    if (openLogBatchId === batch.id) {
      setOpenLogBatchId(null);
      return;
    }
    setOpenLogBatchId(batch.id);
    setLogDate(todayIso() >= batch.started_date ? todayIso() : batch.started_date);
    setLogTime(currentTimeHm());
    setTemperatureC('');
    setTurned(true);
    setLogNotes('');
  };

  const handleAddLogSubmit = async (e: React.FormEvent, batchId: number) => {
    e.preventDefault();
    if (!temperatureC.trim()) return;
    setSavingLog(true);
    try {
      await onAddFermentationLog(batchId, {
        logDate,
        logTime,
        temperatureC: Number(temperatureC),
        turned,
        notes: logNotes,
      });
      setTemperatureC('');
      setLogNotes('');
      setLogTime(currentTimeHm());
    } finally {
      setSavingLog(false);
    }
  };

  const openDryingModal = (batch: ProcessingBatch) => {
    setDryingBatch(batch);
    const today = todayIso();
    setDryingStartedDate(today >= batch.started_date ? today : batch.started_date);
    setDryingExtraExpense('0');
    setDryingNotes('');
  };

  const handleDryingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dryingBatch) return;
    setSavingDrying(true);
    try {
      await onStartDrying(dryingBatch.id, {
        dryingStartedDate,
        extraExpense: Number(dryingExtraExpense) || 0,
        notes: dryingNotes,
      });
      setDryingBatch(null);
    } finally {
      setSavingDrying(false);
    }
  };

  const openCompletePanel = (batch: ProcessingBatch) => {
    setCompletingBatch(batch);
    const today = todayIso();
    const minDate = batch.drying_started_date || batch.started_date;
    setCompleteDryingDate(batch.drying_started_date ?? '');
    setCompletedDate(today >= minDate ? today : minDate);
    setBulkLossKg('0');
    setGradeAKg('');
    setGradeBKg('');
    setGradeCKg('');
    setExtraExpense('0');
    setCompleteNotes('');
  };

  const handleCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completingBatch) return;
    setCompleting(true);
    try {
      await onCompleteBatch(completingBatch.id, {
        dryingStartedDate: completeDryingDate.trim() || undefined,
        completedDate,
        bulkLossKg: Number(bulkLossKg) || 0,
        gradeAKg: Number(gradeAKg) || 0,
        gradeBKg: Number(gradeBKg) || 0,
        gradeCKg: Number(gradeCKg) || 0,
        extraExpense: Number(extraExpense) || 0,
        notes: completeNotes,
      });
      setCompletingBatch(null);
    } finally {
      setCompleting(false);
    }
  };

  const previewA = Number(gradeAKg) || 0;
  const previewB = Number(gradeBKg) || 0;
  const previewC = Number(gradeCKg) || 0;
  const previewBulk = Number(bulkLossKg) || 0;
  const previewDriedTotal = previewA + previewB + previewC + previewBulk;
  const previewTotalCost = completingBatch
    ? completingBatch.fresh_cost_allocated +
      (completingBatch.wet_cost_allocated ?? 0) +
      completingBatch.processing_expense +
      (Number(extraExpense) || 0)
    : 0;

  const previewCostPerKg = previewDriedTotal > 0 ? previewTotalCost / previewDriedTotal : 0;
  const previewBulkCost = previewBulk * previewCostPerKg;

  return (
    <div className="space-y-6">
      {/* Start Drying Modal / Sheet */}
      {dryingBatch && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="start-drying-title"
        >
          <form
            onSubmit={handleDryingSubmit}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-[#E5E5E0] max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4"
          >
            <div className="w-10 h-1.5 bg-[#D6D3D1] rounded-full mx-auto sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="start-drying-title" className="text-base font-bold text-[#1C1917]">
                  บันทึกวันเริ่มตากแห้ง · {dryingBatch.batch_code}
                </h2>
                <p className="text-xs text-[#57534E] mt-0.5 tabular-nums">
                  เริ่มหมัก {formatDateThai(dryingBatch.started_date)} · เมล็ดหมัก {formatKg(dryingBatch.wet_bean_kg)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDryingBatch(null)}
                className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-[#57534E] hover:bg-[#F3F3EE]"
              >
                ยกเลิก
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57534E] mb-1">
                วันเริ่มตากแห้ง *
              </label>
              <input
                type="date"
                required
                min={dryingBatch.started_date}
                value={dryingStartedDate}
                onChange={(e) => setDryingStartedDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono"
              />
              {diffDays(dryingBatch.started_date, dryingStartedDate) !== null && (
                <p className="text-[11px] text-[#9A4A18] mt-1 font-mono tabular-nums">
                  ระยะเวลาหมักรวม {diffDays(dryingBatch.started_date, dryingStartedDate)} วัน
                  {dryingBatch.fermentation_logs && dryingBatch.fermentation_logs.length > 0
                    ? ` · บันทึกตรวจหมัก ${dryingBatch.fermentation_logs.length} ครั้ง`
                    : ''}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57534E] mb-1">
                ค่าแรงย้ายลงลานตาก / ค่าเตรียมตากเพิ่มเติม (บาท)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                value={dryingExtraExpense}
                onChange={(e) => setDryingExtraExpense(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57534E] mb-1">
                หมายเหตุการตากแห้ง
              </label>
              <input
                type="text"
                value={dryingNotes}
                onChange={(e) => setDryingNotes(e.target.value)}
                placeholder="เช่น นำขึ้นแคร่ตากแดดโรงเรือน 1"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={savingDrying}
              className="w-full min-h-[48px] rounded-lg bg-[#9A4A18] hover:bg-[#7C360D] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Sun className="w-4 h-4" />
              <span>{savingDrying ? 'กำลังบันทึก...' : 'ยืนยันวันเริ่มตากแห้ง'}</span>
            </button>
          </form>
        </div>
      )}

      {/* Harvest / Completion Modal / Sheet */}
      {completingBatch && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="complete-batch-title"
        >
          <form
            onSubmit={handleCompleteSubmit}
            className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl border border-[#E5E5E0] max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-5"
          >
            <div className="w-10 h-1.5 bg-[#D6D3D1] rounded-full mx-auto sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="complete-batch-title" className="text-base font-bold text-[#1C1917]">
                  บันทึกวันเก็บ & คัดเกรดเข้าคลัง · {completingBatch.batch_code}
                </h2>
                <p className="text-xs text-[#57534E] mt-0.5 font-mono tabular-nums">
                  เริ่มหมัก {formatDateThai(completingBatch.started_date)} · เมล็ดหมักรวม{' '}
                  {formatKg(completingBatch.wet_bean_kg)} · ทุนสะสม{' '}
                  {formatThb(
                    completingBatch.fresh_cost_allocated +
                      (completingBatch.wet_cost_allocated ?? 0) +
                      completingBatch.processing_expense
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCompletingBatch(null)}
                className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-[#57534E] hover:bg-[#F3F3EE]"
              >
                ยกเลิก
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#57534E] mb-1">
                  วันเริ่มตากแห้ง
                </label>
                <input
                  type="date"
                  min={completingBatch.started_date}
                  value={completeDryingDate}
                  onChange={(e) => setCompleteDryingDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#57534E] mb-1">
                  วันเก็บผลผลิต (ตากแห้งเสร็จ) *
                </label>
                <input
                  type="date"
                  required
                  min={completeDryingDate || completingBatch.started_date}
                  value={completedDate}
                  onChange={(e) => setCompletedDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#57534E] mb-1">
                  ค่าเก็บ / คัดเกรดเพิ่มเติม (บาท)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  value={extraExpense}
                  onChange={(e) => setExtraExpense(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            {/* Grade A, B, C, and BULK Dried Beans entering stock */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1C1917]">
                  ผลผลิตโกโก้แห้งคัดเกรดนำเข้าสต๊อก (กก.)
                </span>
                <span className="text-xs font-mono tabular-nums text-[#15803D] font-medium">
                  รวมทั้งหมด {formatKg(previewDriedTotal)}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-[#15803D] mb-1">เกรด A (กก.)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    value={gradeAKg}
                    onChange={(e) => setGradeAKg(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#B45309] mb-1">เกรด B (กก.)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    value={gradeBKg}
                    onChange={(e) => setGradeBKg(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">เกรด C (กก.)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    value={gradeCKg}
                    onChange={(e) => setGradeCKg(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#DC2626] mb-1">
                    เกรด Bulk (กก.)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    value={bulkLossKg}
                    onChange={(e) => setBulkLossKg(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2]/60 text-sm font-mono tabular-nums text-[#991B1B]"
                  />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#FEF2F2]/50 border border-[#FECACA] text-[11px] text-[#991B1B] flex items-center justify-between gap-2">
                <span>
                  เมล็ดที่หมักแล้วปัดเป็น <strong>เกรด Bulk</strong> จะถูกนำเข้าสต๊อกเป็นเกรด Bulk หลังตากแห้ง
                </span>
                <span className="font-mono font-semibold whitespace-nowrap">
                  {formatThb(previewBulkCost)}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57534E] mb-1">
                บันทึกเพิ่มเติมวันเก็บผลผลิต
              </label>
              <input
                type="text"
                value={completeNotes}
                onChange={(e) => setCompleteNotes(e.target.value)}
                placeholder="เช่น ความชื้น 7% เก็บเข้ากระสอบคัดเกรด A/B/C และ Bulk"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm"
              />
            </div>

            <div className="p-3.5 rounded-lg bg-[#FAFAF8] border border-[#E5E5E0] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="text-[#57534E]">Yield เทียบวัตถุดิบ: </span>
                <span className="font-mono font-semibold text-[#1C1917]">
                  {(() => {
                    const base =
                      completingBatch.fresh_used_kg > 0
                        ? completingBatch.fresh_used_kg + (completingBatch.wet_purchased_used_kg ?? 0)
                        : completingBatch.wet_bean_kg;
                    return base > 0 ? ((previewDriedTotal / base) * 100).toFixed(1) : '0.0';
                  })()}
                  %
                </span>
              </div>
              <div>
                <span className="text-[#57534E]">ต้นทุนเฉลี่ยโกโก้แห้งรอบนี้: </span>
                <span className="font-mono font-semibold text-[#15803D]">
                  {formatThb(previewCostPerKg)}/กก.
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={completing || previewDriedTotal <= 0}
              className="w-full min-h-[48px] rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <PackageCheck className="w-4 h-4" />
              <span>{completing ? 'กำลังบันทึก...' : 'ยืนยันวันเก็บ & นำเข้าสต๊อก A / B / C / Bulk'}</span>
            </button>
          </form>
        </div>
      )}

      {/* Main Split: Step 1 Form + Batch List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleStartSubmit}
          className="lg:col-span-4 bg-white border border-[#E5E5E0] rounded-xl p-5 space-y-4"
        >
          <div>
            <h2 className="text-base font-semibold text-[#1C1917]">
              ขั้นที่ 1: เบิกวัตถุดิบ & ลงวันเริ่มหมัก
            </h2>
            <p className="text-xs text-[#57534E] mt-0.5">
              เบิกได้ทั้ง "ผลสด" และ/หรือ "เมล็ดสด" ที่รับซื้อไว้เพื่อส่งเข้าถังหมัก
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-lg bg-[#FAFAF8] border border-[#E5E5E0]">
              <div className="text-[11px] text-[#57534E]">ผลสดคงเหลือ</div>
              <div className="font-mono tabular-nums font-bold text-sm text-[#1C1917] mt-0.5">
                {formatKg(freshAvailable)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#FAFAF8] border border-[#E5E5E0]">
              <div className="text-[11px] text-[#57534E]">เมล็ดสดคงเหลือ</div>
              <div className="font-mono tabular-nums font-bold text-sm text-[#9A4A18] mt-0.5">
                {formatKg(wetAvailable)}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#57534E] mb-1">วันเริ่มหมัก *</label>
            <input
              type="date"
              required
              value={startedDate}
              onChange={(e) => setStartedDate(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#57534E] mb-1">
                เบิกผลสด (กก.)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                value={freshUsedKg}
                onChange={(e) => setFreshUsedKg(e.target.value)}
                placeholder="0.0"
                className={`w-full min-h-[44px] px-3 rounded-lg border text-sm font-mono tabular-nums bg-[#FAFAF8] ${
                  freshInsufficient ? 'border-[#DC2626] text-[#DC2626]' : 'border-[#E5E5E0]'
                }`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#57534E] mb-1">
                เบิกเมล็ดสดที่ซื้อไว้ (กก.)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                value={wetPurchasedUsedKg}
                onChange={(e) => handleWetPurchasedChange(e.target.value)}
                placeholder="0.0"
                className={`w-full min-h-[44px] px-3 rounded-lg border text-sm font-mono tabular-nums bg-[#FAFAF8] ${
                  wetInsufficient ? 'border-[#DC2626] text-[#DC2626]' : 'border-[#E5E5E0]'
                }`}
              />
            </div>
          </div>

          {(freshInsufficient || wetInsufficient) && (
            <p className="text-xs text-[#DC2626] font-medium">
              {freshInsufficient
                ? `น้ำหนักเบิกผลสดเกินสต๊อกคงเหลือ (${formatKg(freshAvailable)})`
                : `น้ำหนักเบิกเมล็ดสดเกินสต๊อกคงเหลือ (${formatKg(wetAvailable)})`}
            </p>
          )}

          <div>
            <label className="block text-xs font-medium text-[#57534E] mb-1">
              น้ำหนักเมล็ดสดรวมที่เข้าถังหมักจริง (กก.) *
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              inputMode="decimal"
              value={wetBeanKg}
              onChange={(e) => {
                setWetBeanKg(e.target.value);
                setWetBeanTouched(true);
              }}
              placeholder="เช่น เมล็ดที่ได้จากผลสด + เมล็ดสดที่เบิก"
              className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#57534E] mb-1">
              ค่าแรงแกะผลสด / ค่าดำเนินการรอบนี้ (บาท)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              inputMode="decimal"
              value={processingExpense}
              onChange={(e) => setProcessingExpense(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm font-mono tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#57534E] mb-1">
              หมายเหตุถังหมัก / สูตรหมัก
            </label>
            <input
              type="text"
              value={startNotes}
              onChange={(e) => setStartNotes(e.target.value)}
              placeholder="เช่น ถังไม้ 4 หมัก 6 วัน"
              className="w-full min-h-[44px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-sm"
            />
          </div>

          <div className="p-3 rounded-lg bg-[#FAFAF8] border border-[#E5E5E0] text-xs flex items-center justify-between">
            <span className="text-[#57534E]">ต้นทุนวัตถุดิบสดที่ตัดเข้าหมัก</span>
            <span className="font-mono tabular-nums font-semibold text-[#1C1917]">
              {formatThb(estRawCostAllocated)}
            </span>
          </div>

          <button
            type="submit"
            disabled={
              starting ||
              freshInsufficient ||
              wetInsufficient ||
              (freshInputNum <= 0 && wetInputNum <= 0)
            }
            className="w-full min-h-[48px] px-4 py-2.5 rounded-lg bg-[#9A4A18] hover:bg-[#7C360D] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Flame className="w-4 h-4" />
            <span>{starting ? 'กำลังตัดสต๊อก...' : 'เปิดรอบหมัก & ตัดสต๊อกวัตถุดิบ'}</span>
          </button>
        </form>

        {/* Right Column: Active Fermenting, Drying, and Completed Batches */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white border border-[#E5E5E0] rounded-xl overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[#E5E5E0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#1C1917]">รายการรอบหมัก · ตากแห้ง · เก็บผลผลิต</h2>
                <p className="text-xs text-[#57534E] mt-0.5 tabular-nums">
                  กำลังหมัก {fermentingBatches.length} รอบ · กำลังตาก {dryingBatches.length} รอบ · เก็บเข้าคลังแล้ว{' '}
                  {completedBatches.length} รอบ
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start">
                <div className="flex items-center gap-1 p-1 bg-[#F3F3EE] rounded-lg overflow-x-auto max-w-full">
                  {(
                    [
                      { id: 'all', label: 'ทั้งหมด' },
                      { id: 'fermenting', label: `กำลังหมัก (${fermentingBatches.length})` },
                      { id: 'drying', label: `กำลังตาก (${dryingBatches.length})` },
                      { id: 'completed', label: `เก็บแล้ว (${completedBatches.length})` },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setStatusFilter(t.id)}
                      className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        statusFilter === t.id ? 'bg-white text-[#1C1917] shadow-xs' : 'text-[#57534E]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={exportingPdfId !== null}
                  onClick={async () => {
                    setExportingPdfId('list');
                    try {
                      const label =
                        statusFilter === 'all'
                          ? 'ทุกรอบการผลิต'
                          : statusFilter === 'fermenting'
                          ? 'เฉพาะกำลังหมัก'
                          : statusFilter === 'drying'
                          ? 'เฉพาะกำลังตาก'
                          : 'เฉพาะเก็บเข้าคลังแล้ว';
                      await exportProcessingListPdf(visibleBatches, label);
                    } finally {
                      setExportingPdfId(null);
                    }
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#291D16] hover:bg-[#1C1917] text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{exportingPdfId === 'list' ? 'กำลังสร้าง PDF...' : 'เซฟ PDF'}</span>
                </button>
              </div>
            </div>

            <div className="divide-y divide-[#E5E5E0]">
              {visibleBatches.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#78716C]">
                  ยังไม่มีรอบการแปรรูปในหมวดหมู่นี้
                </div>
              ) : (
                visibleBatches.map((batch) => {
                  const totalCost =
                    batch.fresh_cost_allocated +
                    (batch.wet_cost_allocated ?? 0) +
                    batch.processing_expense;
                  const logs = batch.fermentation_logs ?? [];
                  const turnCount = logs.filter((l) => l.turned).length;
                  const latestLog = logs.length > 0 ? logs[logs.length - 1] : null;
                  const maxTemp = logs.length > 0 ? Math.max(...logs.map((l) => l.temperature_c)) : null;
                  const isLogOpen = openLogBatchId === batch.id;
                  const fermentDays = diffDays(batch.started_date, batch.drying_started_date);
                  const dryingDays = diffDays(batch.drying_started_date, batch.completed_date);

                  return (
                    <div key={batch.id} className="p-4 sm:p-5 space-y-3.5">
                      {/* Header & Actions */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-sm text-[#1C1917]">
                              {batch.batch_code}
                            </span>
                            <span className="text-[#D6D3D1]" aria-hidden="true">·</span>
                            {batch.status === 'fermenting' ? (
                              <span className="text-xs font-semibold text-[#B45309]">กำลังหมักในถัง</span>
                            ) : batch.status === 'drying' ? (
                              <span className="text-xs font-semibold text-[#9A4A18]">กำลังตากแห้ง</span>
                            ) : (
                              <span className="text-xs font-semibold text-[#15803D] inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                เก็บเข้าคลัง & คัดเกรดแล้ว
                              </span>
                            )}
                          </div>
                          {batch.notes && (
                            <p className="text-xs text-[#78716C] mt-1">{batch.notes}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={exportingPdfId !== null}
                            onClick={async () => {
                              setExportingPdfId(batch.id);
                              try {
                                await exportSingleBatchPdf(batch);
                              } finally {
                                setExportingPdfId(null);
                              }
                            }}
                            title={`เซฟใบบันทึกหมัก-ตาก ${batch.batch_code} เป็น PDF`}
                            className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-[#E5E5E0] bg-white hover:bg-[#F3F3EE] text-xs font-medium text-[#1C1917] whitespace-nowrap flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <FileText className="w-3.5 h-3.5 text-[#57534E]" />
                            <span>{exportingPdfId === batch.id ? 'สร้าง...' : 'เซฟ PDF'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleLogPanel(batch)}
                            className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap flex items-center gap-1.5 transition-colors ${
                              isLogOpen
                                ? 'bg-[#FFFBEB] border-[#F59E0B] text-[#92400E]'
                                : 'bg-white border-[#E5E5E0] text-[#1C1917] hover:bg-[#F3F3EE]'
                            }`}
                          >
                            <Thermometer className="w-3.5 h-3.5 text-[#9A4A18]" />
                            <span>
                              {batch.status === 'fermenting'
                                ? `ตรวจอุณหภูมิ/พลิกเมล็ด (${logs.length})`
                                : `บันทึกหมัก (${logs.length})`}
                            </span>
                            {isLogOpen ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {batch.status === 'fermenting' && (
                            <>
                              <button
                                type="button"
                                onClick={() => openDryingModal(batch)}
                                className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#9A4A18] hover:bg-[#7C360D] text-white text-xs font-medium whitespace-nowrap flex items-center gap-1.5"
                              >
                                <Sun className="w-3.5 h-3.5" />
                                <span>บันทึกเริ่มตาก</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openCompletePanel(batch)}
                                className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#291D16] hover:bg-[#1C1917] text-white text-xs font-medium whitespace-nowrap"
                              >
                                วันเก็บ & คัดเกรด
                              </button>
                            </>
                          )}

                          {batch.status === 'drying' && (
                            <button
                              type="button"
                              onClick={() => openCompletePanel(batch)}
                              className="min-h-[40px] px-4 py-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs sm:text-sm font-medium whitespace-nowrap flex items-center gap-1.5"
                            >
                              <PackageCheck className="w-4 h-4" />
                              <span>บันทึกวันเก็บ · คัดเกรด A/B/C/Bulk</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* 3 Milestone Dates Timeline */}
                      <div className="grid grid-cols-3 gap-2 sm:gap-3 p-3 rounded-lg bg-[#FAFAF8] border border-[#E5E5E0] text-xs">
                        <div>
                          <div className="text-[11px] text-[#78716C]">วันเริ่มหมัก</div>
                          <div className="font-mono tabular-nums font-semibold text-[#1C1917] mt-0.5">
                            {formatDateThai(batch.started_date)}
                          </div>
                          {logs.length > 0 && (
                            <div className="text-[11px] text-[#9A4A18] font-mono tabular-nums mt-0.5">
                              พลิก {turnCount} ครั้ง{maxTemp !== null ? ` · สูงสุด ${maxTemp}°C` : ''}
                            </div>
                          )}
                        </div>

                        <div className="border-l border-[#E5E5E0] pl-2.5 sm:pl-3">
                          <div className="text-[11px] text-[#78716C]">วันเริ่มตาก</div>
                          <div
                            className={`font-mono tabular-nums font-semibold mt-0.5 ${
                              batch.drying_started_date ? 'text-[#9A4A18]' : 'text-[#78716C]'
                            }`}
                          >
                            {batch.drying_started_date ? formatDateThai(batch.drying_started_date) : 'ยังไม่เริ่มตาก'}
                          </div>
                          {fermentDays !== null && (
                            <div className="text-[11px] text-[#78716C] font-mono tabular-nums mt-0.5">
                              หมัก {fermentDays} วัน
                            </div>
                          )}
                        </div>

                        <div className="border-l border-[#E5E5E0] pl-2.5 sm:pl-3">
                          <div className="text-[11px] text-[#78716C]">วันเก็บ</div>
                          <div
                            className={`font-mono tabular-nums font-semibold mt-0.5 ${
                              batch.completed_date ? 'text-[#15803D]' : 'text-[#78716C]'
                            }`}
                          >
                            {batch.completed_date ? formatDateThai(batch.completed_date) : 'รอเก็บผลผลิต'}
                          </div>
                          {dryingDays !== null && (
                            <div className="text-[11px] text-[#78716C] font-mono tabular-nums mt-0.5">
                              ตาก {dryingDays} วัน
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Batch Quantities & Cost Summary */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div className="p-2.5 rounded-lg bg-[#FAFAF8] border border-[#E5E5E0]">
                          <div className="text-[#78716C]">วัตถุดิบ → เมล็ดเข้าหมัก</div>
                          <div className="font-mono tabular-nums font-semibold text-[#1C1917] mt-0.5">
                            {batch.fresh_used_kg > 0 ? `ผล ${batch.fresh_used_kg}` : ''}
                            {batch.fresh_used_kg > 0 && (batch.wet_purchased_used_kg ?? 0) > 0 ? ' + ' : ''}
                            {(batch.wet_purchased_used_kg ?? 0) > 0
                              ? `เมล็ด ${batch.wet_purchased_used_kg}`
                              : ''}{' '}
                            → {batch.wet_bean_kg} กก.
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#FAFAF8] border border-[#E5E5E0]">
                          <div className="text-[#78716C]">ต้นทุนรวมรอบผลิต</div>
                          <div className="font-mono tabular-nums font-semibold text-[#1C1917] mt-0.5">
                            {formatThb(totalCost)}
                          </div>
                        </div>

                        {batch.status === 'completed' ? (
                          <>
                            <div className="p-2.5 rounded-lg bg-[#FAFAF8] border border-[#E5E5E0]">
                              <div className="text-[#78716C]">คัดเกรดเข้าสต๊อก (A / B / C)</div>
                              <div className="font-mono tabular-nums font-semibold text-[#15803D] mt-0.5">
                                {batch.grade_a_kg} / {batch.grade_b_kg} / {batch.grade_c_kg} กก.
                              </div>
                            </div>

                            <div
                              className={`p-2.5 rounded-lg border ${
                                batch.bulk_loss_kg > 0
                                  ? 'bg-[#FEF2F2]/60 border-[#FECACA]'
                                  : 'bg-[#FAFAF8] border-[#E5E5E0]'
                              }`}
                            >
                              <div className={batch.bulk_loss_kg > 0 ? 'text-[#991B1B]' : 'text-[#78716C]'}>
                                เกรด Bulk เข้าสต๊อก
                              </div>
                              <div
                                className={`font-mono tabular-nums font-semibold mt-0.5 ${
                                  batch.bulk_loss_kg > 0 ? 'text-[#DC2626]' : 'text-[#1C1917]'
                                }`}
                              >
                                {formatKg(batch.bulk_loss_kg)} ({formatThb(batch.bulk_loss_value)})
                              </div>
                            </div>
                          </>
                        ) : (
                          <div className="col-span-2 p-2.5 rounded-lg bg-[#FFFBEB]/60 border border-[#FDE68A] flex items-center justify-between gap-2 text-[#92400E]">
                            <span>
                              {batch.status === 'fermenting'
                                ? latestLog
                                  ? `วัดล่าสุด ${formatDateThai(latestLog.log_date)} (${latestLog.temperature_c}°C · ${
                                      latestLog.turned ? 'พลิกเมล็ดแล้ว' : 'ยังไม่พลิก'
                                    })`
                                  : 'อยู่ระหว่างหมัก — กดปุ่ม "ตรวจอุณหภูมิ/พลิกเมล็ด" เพื่อลงบันทึกประจำวัน'
                                : `กำลังตากแห้งตั้งแต่ ${formatDateThai(batch.drying_started_date)} — รอบันทึกวันเก็บ`}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Expandable Fermentation Monitoring Panel (Temperature + Turning) */}
                      {isLogOpen && (
                        <div className="pt-3 border-t border-[#E5E5E0] space-y-4">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                            <h3 className="text-xs font-semibold text-[#1C1917]">
                              บันทึกการตรวจวัดอุณหภูมิและการพลิกเมล็ดระหว่างหมัก
                            </h3>
                            <span className="text-[11px] text-[#78716C] font-mono tabular-nums">
                              บันทึกแล้ว {logs.length} ครั้ง · พลิกเมล็ด {turnCount} ครั้ง
                            </span>
                          </div>

                          {/* Add Temperature & Turning Form */}
                          <form
                            onSubmit={(e) => handleAddLogSubmit(e, batch.id)}
                            className="p-3.5 rounded-xl bg-[#FAFAF8] border border-[#E5E5E0] space-y-3"
                          >
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                                  วันที่ตรวจวัด *
                                </label>
                                <input
                                  type="date"
                                  required
                                  min={batch.started_date}
                                  value={logDate}
                                  onChange={(e) => setLogDate(e.target.value)}
                                  className="w-full min-h-[42px] px-2.5 rounded-lg border border-[#E5E5E0] bg-white text-xs sm:text-sm font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                                  เวลา (ถ้ามี)
                                </label>
                                <input
                                  type="time"
                                  value={logTime}
                                  onChange={(e) => setLogTime(e.target.value)}
                                  className="w-full min-h-[42px] px-2.5 rounded-lg border border-[#E5E5E0] bg-white text-xs sm:text-sm font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                                  อุณหภูมิที่วัดได้ (°C) *
                                </label>
                                <input
                                  type="number"
                                  step="0.1"
                                  min="0"
                                  max="100"
                                  required
                                  inputMode="decimal"
                                  value={temperatureC}
                                  onChange={(e) => setTemperatureC(e.target.value)}
                                  placeholder="เช่น 46.5"
                                  className="w-full min-h-[42px] px-2.5 rounded-lg border border-[#E5E5E0] bg-white text-sm font-mono tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                                  การพลิกเมล็ด
                                </label>
                                <div className="grid grid-cols-2 gap-1 p-1 bg-[#EAEAE4] rounded-lg min-h-[42px]">
                                  <button
                                    type="button"
                                    onClick={() => setTurned(true)}
                                    className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                                      turned ? 'bg-[#9A4A18] text-white' : 'text-[#57534E]'
                                    }`}
                                  >
                                    พลิกเมล็ด
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setTurned(false)}
                                    className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                                      !turned ? 'bg-white text-[#1C1917] shadow-xs' : 'text-[#57534E]'
                                    }`}
                                  >
                                    วัดอย่างเดียว
                                  </button>
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-col sm:flex-row gap-2.5">
                              <input
                                type="text"
                                value={logNotes}
                                onChange={(e) => setLogNotes(e.target.value)}
                                placeholder="หมายเหตุ เช่น กลิ่นหมักดี สีเมล็ดเริ่มเปลี่ยนเป็นน้ำตาล (ถ้ามี)"
                                className="flex-1 min-h-[42px] px-3 rounded-lg border border-[#E5E5E0] bg-white text-xs sm:text-sm"
                              />
                              <button
                                type="submit"
                                disabled={savingLog || !temperatureC.trim()}
                                className="min-h-[42px] px-4 py-2 rounded-lg bg-[#291D16] hover:bg-[#1C1917] text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5 disabled:opacity-50"
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${savingLog ? 'animate-spin' : ''}`} />
                                <span>{savingLog ? 'กำลังบันทึก...' : 'บันทึกผลตรวจหมัก'}</span>
                              </button>
                            </div>
                          </form>

                          {/* Fermentation Log History List */}
                          {logs.length === 0 ? (
                            <div className="py-5 text-center text-xs text-[#78716C] border border-dashed border-[#E5E5E0] rounded-lg">
                              ยังไม่มีการบันทึกอุณหภูมิและรอบพลิกเมล็ดสำหรับรอบนี้
                            </div>
                          ) : (
                            <div className="border border-[#E5E5E0] rounded-lg overflow-hidden">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead>
                                  <tr className="bg-[#F3F3EE] border-b border-[#E5E5E0] text-[#57534E] font-semibold">
                                    <th className="py-2.5 px-3">วันหมัก / เวลา</th>
                                    <th className="py-2.5 px-3 text-right">อุณหภูมิ</th>
                                    <th className="py-2.5 px-3">การพลิกเมล็ด</th>
                                    <th className="py-2.5 px-3 hidden sm:table-cell">หมายเหตุ</th>
                                    <th className="py-2.5 px-3 text-right">จัดการ</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#E5E5E0] bg-white">
                                  {logs.map((log) => {
                                    const dayNum = (diffDays(batch.started_date, log.log_date) ?? 0) + 1;
                                    const tempHigh = log.temperature_c >= 50;
                                    const tempOptimal = log.temperature_c >= 42 && log.temperature_c < 50;
                                    return (
                                      <tr key={log.id} className="hover:bg-[#FAFAF8]">
                                        <td className="py-2.5 px-3 font-mono tabular-nums">
                                          <div className="font-semibold text-[#1C1917]">
                                            วันที่ {dayNum} · {formatDateThai(log.log_date)}
                                          </div>
                                          {log.log_time && (
                                            <div className="text-[11px] text-[#78716C]">{log.log_time} น.</div>
                                          )}
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                          <span
                                            className={`font-semibold ${
                                              tempHigh
                                                ? 'text-[#DC2626]'
                                                : tempOptimal
                                                ? 'text-[#15803D]'
                                                : 'text-[#B45309]'
                                            }`}
                                          >
                                            {log.temperature_c.toFixed(1)} °C
                                          </span>
                                          <div className="text-[11px] text-[#78716C]">
                                            {tempHigh ? 'ร้อนจัด' : tempOptimal ? 'ช่วงหมักดี' : 'อุณหภูมิต่ำ'}
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-3">
                                          <span
                                            className={`font-medium ${
                                              log.turned ? 'text-[#9A4A18]' : 'text-[#57534E]'
                                            }`}
                                          >
                                            {log.turned ? 'พลิกเมล็ดแล้ว' : 'ตรวจวัดอย่างเดียว'}
                                          </span>
                                          {log.notes && (
                                            <div className="text-[11px] text-[#78716C] sm:hidden mt-0.5">
                                              {log.notes}
                                            </div>
                                          )}
                                        </td>
                                        <td className="py-2.5 px-3 text-[#57534E] hidden sm:table-cell">
                                          {log.notes || '-'}
                                        </td>
                                        <td className="py-2.5 px-3 text-right">
                                          <button
                                            type="button"
                                            onClick={() => onDeleteFermentationLog(batch.id, log.id)}
                                            title="ลบบันทึกนี้"
                                            aria-label="ลบบันทึกนี้"
                                            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-md text-[#78716C] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
