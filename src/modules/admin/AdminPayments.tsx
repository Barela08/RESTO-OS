import React, { useState, useEffect, useMemo } from 'react';
import { dbAdapter } from '../../services/databaseAdapter';
import { Payment, Invoice, PaymentVerificationRequest, NotificationEvent } from '../../types';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { formatCurrency } from '../../utils/currency';
import { formatDateTime, formatTime } from '../../utils/date';
import { PaymentStatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { PrintableInvoice } from '../../components/common/PrintableInvoice';
import { PDFInvoiceService } from '../../services/pdfService';
import {
  CreditCard,
  Download,
  Printer,
  FileText,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Clock,
  Volume2,
  AlertTriangle,
  QrCode,
  Pencil,
  Trash2,
  RotateCcw,
} from 'lucide-react';
import { PaymentMethod } from '../../types';
import { useAuthStore } from '../../store/authStore';

type EditablePaymentStatus = 'PAID' | 'PENDING' | 'PARTIALLY_PAID' | 'REFUNDED' | 'FAILED';

export const AdminPayments: React.FC = () => {
  const [payments, setPayments] = useState<Payment[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [verificationRequests, setVerificationRequests] = useState<PaymentVerificationRequest[]>([]);
  const [notificationEvents, setNotificationEvents] = useState<NotificationEvent[]>([]);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [activeTab, setActiveTab] = useState<'LEDGER' | 'VERIFICATIONS' | 'EVENTS'>('LEDGER');
  const [ledgerLimit, setLedgerLimit] = useState(30);
  const [eventsLimit, setEventsLimit] = useState(30);

  // Admin Transaction Fix / Delete state
  const [adminFeedback, setAdminFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [editingPayment, setEditingPayment] = useState<Payment | null>(null);
  const { currentProfile } = useAuthStore();
  const [editPayAmount, setEditPayAmount] = useState<number>(0);
  const [editPayMethod, setEditPayMethod] = useState<PaymentMethod>('CASH');
  const [editPayStatus, setEditPayStatus] = useState<EditablePaymentStatus>('PAID');
  const [editPayRef, setEditPayRef] = useState<string>('');
  const [editPayBusy, setEditPayBusy] = useState<boolean>(false);

  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'PAYMENT' | 'INVOICE' | 'UPI';
    id: string;
    label: string;
    detail?: string;
  } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState<boolean>(false);

  const restaurant = dbAdapter.getRestaurant();

  useEffect(() => {
    const update = () => {
      setPayments([...dbAdapter.getPayments()]);
      setInvoices([...dbAdapter.getInvoices()]);
      setVerificationRequests([...dbAdapter.getPaymentVerificationRequests()]);
      setNotificationEvents([...dbAdapter.getNotificationEvents()]);
    };
    update();
    return dbAdapter.subscribe(update);
  }, []);

  const pendingVerificationCount = useMemo(
    () => verificationRequests.filter((r) => r.status === 'PENDING').length,
    [verificationRequests]
  );

  const invoiceByPaymentId = useMemo(() => {
    const map = new Map<string, Invoice>();
    invoices.forEach((inv) => {
      if (inv.payment_id && !map.has(inv.payment_id)) {
        map.set(inv.payment_id, inv);
      }
    });
    return map;
  }, [invoices]);

  const openEditPayment = (p: Payment) => {
    setEditingPayment(p);
    setEditPayAmount(p.amount);
    setEditPayMethod(p.payment_method);
    const normalizedStatus: EditablePaymentStatus =
      p.payment_status === 'PENDING' ||
      p.payment_status === 'PARTIALLY_PAID' ||
      p.payment_status === 'REFUNDED' ||
      p.payment_status === 'FAILED'
        ? p.payment_status
        : 'PAID';
    setEditPayStatus(normalizedStatus);
    setEditPayRef(p.transaction_ref || p.notes || '');
  };

  const handleSaveEditPayment = async () => {
    if (!editingPayment) return;
    if (editPayAmount <= 0) {
      setAdminFeedback({ type: 'error', message: 'Amount must be greater than zero.' });
      return;
    }
    setEditPayBusy(true);
    setAdminFeedback(null);
    try {
      await dbAdapter.updatePaymentTransactionAsync(editingPayment.id, {
        amount: editPayAmount,
        payment_method: editPayMethod,
        payment_status: editPayStatus,
        transaction_ref: editPayRef.trim() || undefined,
      });
      setEditingPayment(null);
      setAdminFeedback({ type: 'success', message: 'Payment transaction updated and balances recalculated.' });
    } catch (err: unknown) {
      setAdminFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not update payment transaction.',
      });
    } finally {
      setEditPayBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setAdminFeedback(null);
    try {
      if (deleteTarget.kind === 'PAYMENT') {
        await dbAdapter.deletePaymentTransactionAsync(deleteTarget.id);
      } else if (deleteTarget.kind === 'INVOICE') {
        await dbAdapter.deleteInvoiceTransactionAsync(deleteTarget.id);
      } else if (deleteTarget.kind === 'UPI') {
        await dbAdapter.deleteUpiVerificationAsync(deleteTarget.id);
      }
      setAdminFeedback({ type: 'success', message: `${deleteTarget.label} deleted successfully.` });
      setDeleteTarget(null);
    } catch (err: unknown) {
      setAdminFeedback({
        type: 'error',
        message: (err as Error).message || `Could not delete ${deleteTarget.label}.`,
      });
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleRevertUpiStatus = async (reqId: string) => {
    setAdminFeedback(null);
    try {
      await dbAdapter.updateUpiVerificationStatusAsync({
        requestId: reqId,
        status: 'PENDING',
        staffId: currentProfile?.staff_id || currentProfile?.id || 'adm-1',
        staffName: currentProfile?.full_name || 'Admin',
      });
      setAdminFeedback({ type: 'success', message: 'UPI verification request reverted to PENDING for re-review.' });
    } catch (err: unknown) {
      setAdminFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not revert UPI verification status.',
      });
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
            Payments, Verification & Audit Logs
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Audited ledger, manual UPI verification monitoring, transaction corrections & voice event history
          </p>
        </div>

        {adminFeedback && (
          <div
            className={`px-4 py-3 rounded-2xl border text-xs font-semibold flex items-center justify-between ${
              adminFeedback.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
            }`}
          >
            <span>{adminFeedback.message}</span>
            <button
              type="button"
              onClick={() => setAdminFeedback(null)}
              className="text-[11px] underline ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Tab Controls */}
        <div className="flex items-center gap-2 border-b border-slate-200 pb-1">
          <button
            onClick={() => setActiveTab('LEDGER')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all ${
              activeTab === 'LEDGER'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>Tax Invoices & Payments ({payments.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('VERIFICATIONS')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all ${
              activeTab === 'VERIFICATIONS'
                ? 'bg-brand-orange text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>UPI Verification Monitoring</span>
            {pendingVerificationCount > 0 && (
              <span className="px-2 py-0.5 bg-white text-brand-orange rounded-full text-[10px] font-extrabold">
                {pendingVerificationCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('EVENTS')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all ${
              activeTab === 'EVENTS'
                ? 'bg-brand-purple text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Volume2 className="w-4 h-4" />
            <span>Voice Event History ({notificationEvents.length})</span>
          </button>
        </div>

        {/* ============================================================== */}
        {/* TAB 1: AUDITED PAYMENT & INVOICE LEDGER                        */}
        {/* ============================================================== */}
        {activeTab === 'LEDGER' && (
          <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Transaction Date</th>
                    <th className="py-2.5 px-3">Table Session</th>
                    <th className="py-2.5 px-3">Method</th>
                    <th className="py-2.5 px-3">UTR / Ref</th>
                    <th className="py-2.5 px-3">Amount</th>
                    <th className="py-2.5 px-3">Payment Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payments.slice(0, ledgerLimit).map((p) => {
                    const inv = invoiceByPaymentId.get(p.id);
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/50">
                        <td className="py-3 px-3 font-mono text-slate-600">
                          {formatDateTime(p.created_at)}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-500">
                          {p.table_session_id.substring(0, 10)}...
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-800">
                          {p.payment_method}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-600">
                          {inv?.transaction_ref || p.transaction_ref || p.notes?.replace('Submitted UPI UTR: ', '') || '—'}
                        </td>
                        <td className="py-3 px-3 font-extrabold text-slate-900 text-sm">
                          {formatCurrency(p.amount)}
                        </td>
                        <td className="py-3 px-3">
                          <PaymentStatusBadge status={p.payment_status} />
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {inv && (
                              <>
                                <Button
                                  size="sm"
                                  variant="primary"
                                  className="text-xs py-1 px-2"
                                  title="1-Click Print Bill"
                                  leftIcon={<Printer className="w-3.5 h-3.5" />}
                                  onClick={() => {
                                    const ord = dbAdapter
                                      .getOrders()
                                      .find((o) => (inv.order_id && o.id === inv.order_id) || o.table_session_id === inv.table_session_id);
                                    PDFInvoiceService.printInvoice(inv, restaurant, ord);
                                  }}
                                >
                                  Print
                                </Button>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="text-xs py-1 px-2"
                                  title="Download Single Invoice PDF"
                                  leftIcon={<Download className="w-3.5 h-3.5" />}
                                  onClick={() => {
                                    const ord = dbAdapter
                                      .getOrders()
                                      .find((o) => (inv.order_id && o.id === inv.order_id) || o.table_session_id === inv.table_session_id);
                                    void PDFInvoiceService.generateInvoicePDF(inv, restaurant, ord);
                                  }}
                                >
                                  PDF
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="text-xs py-1 px-2"
                                  title="Preview Tax Invoice"
                                  onClick={() => setSelectedInvoice(inv)}
                                >
                                  View
                                </Button>
                              </>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs py-1 px-2"
                              title="Edit / Fix Payment"
                              onClick={() => openEditPayment(p)}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              className="text-xs py-1 px-2"
                              title="Delete Transaction"
                              onClick={() =>
                                setDeleteTarget({
                                  kind: 'PAYMENT',
                                  id: p.id,
                                  label: `Payment ${formatCurrency(p.amount)} (${p.payment_method})`,
                                  detail: 'Deleting this payment will recalculate order & invoice balances automatically.',
                                })
                              }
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
            </div>
            {payments.length > ledgerLimit && (
              <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
                <span>Showing {ledgerLimit} of {payments.length} transactions</span>
                <Button size="sm" variant="outline" onClick={() => setLedgerLimit((prev) => prev + 30)}>
                  Show More
                </Button>
              </div>
            )}
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 2: UPI VERIFICATION MONITORING (MODULE 2.4 / 6.1)          */}
        {/* ============================================================== */}
        {activeTab === 'VERIFICATIONS' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6">
              <h3 className="font-extrabold text-slate-900 text-sm mb-1 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-brand-orange" />
                <span>UPI Payment Verification Requests</span>
              </h3>
              <p className="text-xs text-slate-500 mb-4">
                Customer-submitted transaction references (UTRs) requiring counter verification before order completion.
              </p>

              {verificationRequests.length === 0 ? (
                <div className="text-center py-8 text-slate-400 text-xs">
                  <CheckCircle2 className="w-8 h-8 mx-auto mb-1 opacity-30 text-green-500" />
                  <span>No UPI verification requests submitted yet.</span>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-400 font-semibold">
                        <th className="py-2.5 px-3">Submitted At</th>
                        <th className="py-2.5 px-3">Table</th>
                        <th className="py-2.5 px-3">Order #</th>
                        <th className="py-2.5 px-3">Customer</th>
                        <th className="py-2.5 px-3">Transaction Ref (UTR)</th>
                        <th className="py-2.5 px-3">Amount</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3">Verified By</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {verificationRequests.map((req) => (
                        <tr key={req.id} className="hover:bg-slate-50/50">
                          <td className="py-3 px-3 font-mono text-slate-500">
                            {formatTime(req.submitted_at)}
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-900">
                            Table {req.table_number}
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-600">
                            {req.order_number}
                          </td>
                          <td className="py-3 px-3 text-slate-700">
                            {req.customer_name || 'Guest'}
                          </td>
                          <td className="py-3 px-3 font-mono font-extrabold text-slate-900">
                            {req.transaction_reference}
                          </td>
                          <td className="py-3 px-3 font-extrabold text-slate-900">
                            {formatCurrency(req.submitted_amount)}
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1 ${
                                req.status === 'APPROVED'
                                  ? 'bg-green-100 text-green-800'
                                  : req.status === 'REJECTED'
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-amber-100 text-amber-800 animate-pulse'
                              }`}
                            >
                              {req.status === 'APPROVED' && <CheckCircle2 className="w-3 h-3" />}
                              {req.status === 'REJECTED' && <XCircle className="w-3 h-3" />}
                              {req.status === 'PENDING' && <Clock className="w-3 h-3" />}
                              {req.status}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-slate-600">
                            {req.verifier_name || (req.status === 'PENDING' ? 'Awaiting Counter' : '—')}
                            {req.rejection_reason && (
                              <p className="text-[10px] text-red-600 italic mt-0.5">
                                Reason: {req.rejection_reason}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {req.status !== 'PENDING' && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="text-xs py-1 px-2"
                                  title="Revert to Pending"
                                  onClick={() => handleRevertUpiStatus(req.id)}
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="danger"
                                className="text-xs py-1 px-2"
                                title="Delete UPI Verification Record"
                                onClick={() =>
                                  setDeleteTarget({
                                    kind: 'UPI',
                                    id: req.id,
                                    label: `UPI Request ${req.transaction_reference}`,
                                    detail: `Table ${req.table_number} • ${formatCurrency(req.submitted_amount)}`,
                                  })
                                }
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 3: VOICE EVENT HISTORY (MODULE 1.7 / 6.1)                  */}
        {/* ============================================================== */}
        {activeTab === 'EVENTS' && (
          <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6">
            <h3 className="font-extrabold text-slate-900 text-sm mb-1 flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-brand-purple" />
              <span>Voice Announcement Event Stream</span>
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Real-time audit log of spoken notifications dispatched across restaurant terminals.
            </p>

            {notificationEvents.length === 0 ? (
              <div className="text-center py-8 text-slate-400 text-xs">
                <span>No voice events logged in this session.</span>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-400 font-semibold">
                      <th className="py-2.5 px-3">Event Timestamp</th>
                      <th className="py-2.5 px-3">Event Type</th>
                      <th className="py-2.5 px-3">Reference ID</th>
                      <th className="py-2.5 px-3">Payload Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {notificationEvents.slice(0, eventsLimit).map((ev) => (
                      <tr key={ev.id} className="hover:bg-slate-50/50">
                        <td className="py-2.5 px-3 font-mono text-slate-500">
                          {formatDateTime(ev.created_at)}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded bg-purple-50 text-brand-purple font-bold text-[10px] font-mono">
                            {ev.event_type}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-500">
                          {ev.reference_id || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">
                          {ev.event_payload.table_number && `Table ${ev.event_payload.table_number} `}
                          {ev.event_payload.amount && `• ${formatCurrency(ev.event_payload.amount)} `}
                          {ev.event_payload.waiter_name && `• Waiter: ${ev.event_payload.waiter_name} `}
                          {ev.event_payload.reason && `• Note: ${ev.event_payload.reason}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {notificationEvents.length > eventsLimit && (
                  <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
                    <span>Showing {eventsLimit} of {notificationEvents.length} events</span>
                    <Button size="sm" variant="outline" onClick={() => setEventsLimit((prev) => prev + 30)}>
                      Show More
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Invoice Preview Modal */}
      <Modal isOpen={Boolean(selectedInvoice)} onClose={() => setSelectedInvoice(null)} maxWidth="lg">
        {selectedInvoice && (
          <PrintableInvoice
            invoice={selectedInvoice}
            restaurant={restaurant}
            order={dbAdapter.getOrders().find((o) => o.table_session_id === selectedInvoice.table_session_id)}
            onClose={() => setSelectedInvoice(null)}
          />
        )}
      </Modal>

      {/* Edit / Fix Payment Transaction Modal */}
      <Modal
        isOpen={Boolean(editingPayment)}
        onClose={() => setEditingPayment(null)}
        title="Edit / Fix Payment Transaction"
        description="Correct amount, method, status, or UTR reference. Session & order balances recalculate automatically."
      >
        {editingPayment && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Amount (₹)</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  value={editPayAmount}
                  onChange={(e) => setEditPayAmount(parseFloat(e.target.value) || 0)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Method</label>
                <select
                  value={editPayMethod}
                  onChange={(e) => setEditPayMethod(e.target.value as PaymentMethod)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white text-slate-900 font-semibold"
                >
                  <option value="CASH">CASH</option>
                  <option value="UPI">UPI</option>
                  <option value="CARD">CARD</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Payment Status</label>
                <select
                  value={editPayStatus}
                  onChange={(e) => setEditPayStatus(e.target.value as EditablePaymentStatus)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white text-slate-900 font-semibold"
                >
                  <option value="PAID">PAID</option>
                  <option value="PENDING">PENDING</option>
                  <option value="PARTIALLY_PAID">PARTIALLY PAID</option>
                  <option value="REFUNDED">REFUNDED</option>
                  <option value="FAILED">FAILED</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">UTR / Reference</label>
                <input
                  type="text"
                  value={editPayRef}
                  onChange={(e) => setEditPayRef(e.target.value)}
                  placeholder="Optional ref / note"
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button size="sm" variant="outline" onClick={() => setEditingPayment(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="orange"
                disabled={editPayBusy || editPayAmount <= 0}
                onClick={handleSaveEditPayment}
              >
                {editPayBusy ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => !deleteBusy && setDeleteTarget(null)}
        title="Delete Transaction Permanently"
        description="This action removes the record from Firestore and cannot be undone."
      >
        {deleteTarget && (
          <div className="space-y-4 text-xs">
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 space-y-1">
              <p className="font-extrabold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>Delete {deleteTarget.label}?</span>
              </p>
              {deleteTarget.detail && <p className="text-red-700/90">{deleteTarget.detail}</p>}
            </div>

            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={deleteBusy}
                onClick={handleConfirmDelete}
              >
                {deleteBusy ? 'Deleting...' : 'Confirm Permanent Delete'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </AdminLayout>
  );
};
