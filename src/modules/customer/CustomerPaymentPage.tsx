import React, { useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { dbAdapter } from '../../services/databaseAdapter';
import { QRService } from '../../services/qrService';
import { isFirebaseConfigured } from '../../lib/firebase';
import { OrderRepository } from '../../services/firebase/orderRepository';
import { Order, Payment, Invoice, PaymentSettings, PaymentVerificationRequest } from '../../types';
import { formatCurrency } from '../../utils/currency';
import { Button } from '../../components/ui/Button';
import { PrintableInvoice } from '../../components/common/PrintableInvoice';
import { PostOrderStampAndReviewCard } from '../../components/common/PostOrderStampAndReviewCard';
import {
  Banknote,
  QrCode,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  ArrowLeft,
  Clock,
  Copy,
  Check,
  ExternalLink,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

export const CustomerPaymentPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings>(dbAdapter.getPaymentSettings());
  const [verificationReq, setVerificationReq] = useState<PaymentVerificationRequest | null>(null);

  const [selectedMethod, setSelectedMethod] = useState<'UPI' | 'CASH'>('UPI');
  const [transactionRef, setTransactionRef] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [dynamicQrUrl, setDynamicQrUrl] = useState<string>('');
  const [upiQrStatus, setUpiQrStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [upiQrError, setUpiQrError] = useState<string>('');
  const [upiQrRetryNonce, setUpiQrRetryNonce] = useState(0);
  const [stampWon, setStampWon] = useState(false);

  const [restaurant, setRestaurant] = useState(() => dbAdapter.getRestaurant());
  const [activeMethods, setActiveMethods] = useState(() =>
    dbAdapter.getActivePaymentMethodsForCustomer()
  );
  const receiptSectionRef = useRef<HTMLDivElement | null>(null);
  const wasPaidRef = useRef(false);

  useEffect(() => {
    const updateData = () => {
      setRestaurant(dbAdapter.getRestaurant());
      setPaymentSettings(dbAdapter.getPaymentSettings());
      const methods = dbAdapter.getActivePaymentMethodsForCustomer();
      setActiveMethods(methods);
      if (!methods.upiAtCounter && !methods.onlinePrepaid && methods.cash) {
        setSelectedMethod('CASH');
      }
      const ord = dbAdapter.getOrders().find(o => o.id === id);
      if (ord) {
        setOrder({ ...ord });

        const existingPay = dbAdapter.getPayments().find(
          p => p.table_session_id === ord.table_session_id || p.order_id === ord.id
        );
        if (existingPay) {
          setPayment({ ...existingPay });
        }
        const inv = dbAdapter.getInvoices().find(
          i =>
            (existingPay && i.payment_id === existingPay.id) ||
            i.table_session_id === ord.table_session_id
        );
        if (inv) {
          setInvoice({ ...inv });
          if (ord.total_amount >= dbAdapter.getSettings().loyalty_min_order_amount) {
            setStampWon(true);
          }
        }

        const req = dbAdapter.getPaymentVerificationRequests().find(
          r => r.order_id === ord.id || (existingPay && r.payment_id === existingPay.id)
        );
        if (req) {
          setVerificationReq({ ...req });
        }
      }
    };

    updateData();
    const unsubLocal = dbAdapter.subscribe(updateData);

    let unsubOrder = () => {};
    let unsubSessionSync = false;
    if (isFirebaseConfigured() && id) {
      unsubOrder = OrderRepository.subscribeToOrderById(id, (fo) => {
        if (!fo) return;
        const tableRef = dbAdapter.getTables().find((t) => t.id === fo.tableId || t.table_number === fo.tableNumber);
        const mappedOrder: Order = {
          id: fo.orderId,
          restaurant_id: fo.restaurantId,
          order_number: fo.orderNumber || fo.orderId,
          table_id: fo.tableId,
          table: tableRef || ({ table_number: fo.tableNumber } as any),
          table_session_id: fo.tableSessionId,
          customer_name: fo.customerName || undefined,
          customer_phone: fo.customerPhone || undefined,
          subtotal_amount: fo.subtotalAmount ?? 0,
          cgst_amount: fo.cgstAmount ?? 0,
          sgst_amount: fo.sgstAmount ?? 0,
          service_charge_amount: 0,
          discount_amount: fo.discountAmount ?? 0,
          total_amount: fo.totalAmount ?? 0,
          status: ((fo.status as string) === 'READY_FOR_HANDOVER' ? 'READY' : fo.status) as any,
          payment_status: fo.paymentStatus || 'UNPAID',
          special_notes: fo.specialNotes || undefined,
          items: (fo.items || []).map((it) => ({
            id: it.orderItemId,
            order_id: fo.orderId,
            menu_item_id: it.menuItemId,
            variant_id: it.variantId || undefined,
            item_name: it.itemName,
            unit_price: it.unitPrice,
            quantity: it.quantity,
            total_price: it.totalPrice,
            special_instructions: it.specialInstructions,
            status: 'NEW' as const,
            kitchen_station_id: it.kitchenStationId || 'stn-1',
            addons: (it.addons || []).map((a) => ({ addon_name: a.name, unit_price: a.price })),
          })),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        setOrder(mappedOrder);

        if (!unsubSessionSync && fo.restaurantId && fo.tableSessionId) {
          unsubSessionSync = true;
          dbAdapter.startFirestoreSyncForContext({
            role: 'customer',
            restaurantId: fo.restaurantId,
            tableSessionId: fo.tableSessionId,
          });
        }
      });
    }

    return () => {
      unsubLocal();
      unsubOrder();
    };
  }, [id]);

  const sessionBreakdown = order ? dbAdapter.getOrderPaymentBreakdown(order.table_session_id) : null;
  const effectiveTotal =
    sessionBreakdown && sessionBreakdown.totalBilled > 0
      ? sessionBreakdown.totalBilled
      : order?.total_amount || 0;
  const effectivePaid =
    sessionBreakdown && sessionBreakdown.totalBilled > 0
      ? sessionBreakdown.paidAmount
      : order?.paid_amount || 0;
  const remainingBalance = Math.max(0, Math.round((effectiveTotal - effectivePaid) * 100) / 100);
  const payableAmount = remainingBalance > 0 ? remainingBalance : order?.total_amount || 0;

  // Generate dynamic UPI URI and QR code with clean loading/error/retry states
  useEffect(() => {
    let cancelled = false;
    if (!order) return;

    const vpa = (paymentSettings.upi_id || '').trim();
    if (!vpa || !vpa.includes('@')) {
      setDynamicQrUrl('');
      setUpiQrError('Merchant UPI ID is not configured.');
      setUpiQrStatus('error');
      return;
    }

    const amountStr = payableAmount.toFixed(2);
    const upiUri = `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(
      (paymentSettings.merchant_name || restaurant.name || 'Merchant').trim()
    )}&am=${amountStr}&cu=INR&tn=${encodeURIComponent(`Order ${order.order_number}`)}`;

    setUpiQrStatus('loading');
    setUpiQrError('');

    QRService.generateQRAssets(upiUri, { bypassCache: upiQrRetryNonce > 0 }).then((res) => {
      if (cancelled) return;
      if (res.ok && res.pngDataUrl) {
        setDynamicQrUrl(res.pngDataUrl);
        setUpiQrStatus('ready');
      } else {
        setDynamicQrUrl('');
        setUpiQrError(res.error || 'Could not generate UPI QR code.');
        setUpiQrStatus('error');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [order, payableAmount, paymentSettings.upi_id, paymentSettings.merchant_name, restaurant.name, upiQrRetryNonce]);

  const isPaidConfirmed = Boolean(
    order &&
      (order.payment_status === 'PAID' ||
        payment?.payment_status === 'PAID' ||
        (invoice && remainingBalance <= 0.01))
  );

  const resolvedPaidInvoice: Invoice | null =
    isPaidConfirmed && order
      ? invoice || {
          id: `inv-${order.id}`,
          restaurant_id: order.restaurant_id,
          invoice_number: `INV-${order.order_number.replace(/[^A-Z0-9]/gi, '').slice(-6) || order.id.slice(-6)}`,
          payment_id: payment?.id || `pay-${order.id}`,
          table_session_id: order.table_session_id,
          table_id: order.table_id,
          order_id: order.id,
          customer_name: order.customer_name,
          customer_phone: order.customer_phone,
          subtotal_amount: order.subtotal_amount,
          cgst_rate: dbAdapter.getSettings().cgst_rate ?? 2.5,
          cgst_amount: order.cgst_amount,
          sgst_rate: dbAdapter.getSettings().sgst_rate ?? 2.5,
          sgst_amount: order.sgst_amount,
          service_charge_amount: order.service_charge_amount ?? 0,
          discount_amount: order.discount_amount || 0,
          total_amount: effectiveTotal > 0 ? effectiveTotal : order.total_amount,
          payment_method: payment?.payment_method || (selectedMethod === 'CASH' ? 'CASH' : 'UPI'),
          transaction_ref: payment?.transaction_ref,
          issued_at:
            payment?.confirmed_at || payment?.updated_at || payment?.created_at || order.updated_at || order.created_at,
        }
      : null;

  useEffect(() => {
    if (resolvedPaidInvoice && !wasPaidRef.current) {
      wasPaidRef.current = true;
      receiptSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [resolvedPaidInvoice]);

  if (!order) {
    return (
      <div className="text-center py-12 bg-white rounded-3xl p-8 border border-slate-100">
        <h3 className="font-bold text-slate-900 text-base">Order Not Found</h3>
        <Link to="/order">
          <Button variant="orange" size="sm" className="mt-4">
            Return to Menu
          </Button>
        </Link>
      </div>
    );
  }

  const upiUri = `upi://pay?pa=${encodeURIComponent(paymentSettings.upi_id.trim())}&pn=${encodeURIComponent(
    paymentSettings.merchant_name.trim()
  )}&am=${payableAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Order ${order.order_number}`)}`;

  const handleCopyUpiId = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(paymentSettings.upi_id);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 2000);
    }
  };

  // Submit UPI Payment for Counter Verification (Manual QR Workflow — never auto-marks PAID)
  const handleSubmitUpiVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const cleanRef = transactionRef.trim().toUpperCase();
    if (!cleanRef || cleanRef.length < 6) {
      setErrorMessage('Please enter a valid UPI transaction reference / UTR (at least 6 characters).');
      return;
    }

    setIsSubmitting(true);
    try {
      let customerId: string | undefined;
      if (typeof window !== 'undefined') {
        const storedCustomer = localStorage.getItem('resto_customer_auth');
        if (storedCustomer) {
          try {
            const parsed = JSON.parse(storedCustomer);
            customerId = parsed.id;
          } catch {
            // Ignored
          }
        }
      }

      const result = await dbAdapter.submitUpiPaymentVerificationAsync({
        tableSessionId: order.table_session_id,
        transactionReference: cleanRef,
        submittedAmount: payableAmount,
        customerId,
      });

      setVerificationReq(result.request);
      setPayment(result.payment);
    } catch (err: unknown) {
      setErrorMessage((err as Error).message || 'Failed to submit payment verification request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle Pay at Cash Counter
  const handlePayAtCounter = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const pay = await dbAdapter.initiateCustomerPaymentAsync({
        tableSessionId: order.table_session_id,
        method: 'CASH',
        customerName: order.customer_name,
        customerPhone: order.customer_phone,
      });
      setPayment(pay);
    } catch (err: unknown) {
      setErrorMessage((err as Error).message || 'Unable to initiate cash settlement.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Link
        to={`/order/track/${order.id}`}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Back to Order Tracking</span>
      </Link>

      {/* ============================================================== */}
      {/* 1. PAYMENT CONFIRMED / TAX INVOICE STATE                       */}
      {/* ============================================================== */}
      {resolvedPaidInvoice ? (
        <div ref={receiptSectionRef} className="space-y-4 scroll-mt-20">
          <div className="p-4 sm:p-6 bg-green-50 border border-green-200 rounded-3xl text-center">
            <CheckCircle2 className="w-11 h-11 sm:w-12 sm:h-12 text-green-600 mx-auto mb-2 animate-bounce" />
            <h3 className="text-base sm:text-lg font-extrabold text-green-950">Payment Confirmed &amp; Verified!</h3>
            <p className="text-xs text-green-800 mt-0.5">
              Thank you for dining at {restaurant.name}. Printing your verified tax invoice below.
            </p>

            {stampWon && (
              <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-100 border border-amber-300 rounded-full text-xs font-bold text-amber-900 shadow-sm animate-pulse">
                <Sparkles className="w-4 h-4 text-brand-orange" />
                <span>+1 Digital Loyalty Stamp Earned!</span>
              </div>
            )}
          </div>

          <PrintableInvoice invoice={resolvedPaidInvoice} restaurant={restaurant} order={order} />

          <PostOrderStampAndReviewCard
            orderId={order.id}
            orderNumber={order.order_number}
            restaurantId={order.restaurant_id || restaurant.id}
            totalAmount={order.total_amount}
            initialPhone={order.customer_phone}
            initialName={order.customer_name}
            tableId={order.table_id}
            tableNumber={order.table?.table_number}
          />

          <div className="text-center pt-2">
            <Link to="/my-rewards">
              <Button variant="orange" className="w-full">
                View My Loyalty Stamps &amp; Rewards
              </Button>
            </Link>
          </div>
        </div>
      ) : verificationReq && verificationReq.status === 'PENDING' ? (
        /* ============================================================== */
        /* 2. UPI VERIFICATION PENDING AT CASH COUNTER                   */
        /* ============================================================== */
        <div className="bg-white rounded-3xl border border-amber-200 shadow-card p-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto shadow-inner">
            <Clock className="w-7 h-7 animate-pulse text-amber-600" />
          </div>

          <div>
            <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-bold uppercase tracking-wider">
              UPI Verification in Progress
            </span>
            <h2 className="text-xl font-extrabold text-slate-900 mt-2">
              Waiting for Counter Approval
            </h2>
            <p className="text-xs text-slate-600 mt-1 max-w-sm mx-auto">
              We received your payment reference. Our cash counter staff is verifying the credit in our merchant bank records.
            </p>
          </div>

          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 text-left text-xs space-y-2">
            <div className="flex justify-between items-center text-slate-600">
              <span>Submitted UTR / Ref:</span>
              <span className="font-mono font-extrabold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-300">
                {verificationReq.transaction_reference}
              </span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Amount Submitted:</span>
              <strong className="text-sm text-slate-900 font-extrabold">
                {formatCurrency(verificationReq.submitted_amount)}
              </strong>
            </div>
            <div className="flex justify-between text-slate-500">
              <span>Table & Order:</span>
              <span>Table {order.table?.table_number} • {order.order_number}</span>
            </div>
          </div>

          <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-[11px] text-blue-900 text-left flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>
              <strong>Zero Fraud Protection:</strong> Static UPI payments require manual verification by our cashier. Once approved, your bill will update here instantly.
            </span>
          </div>

          <div className="pt-2">
            <Button
              variant="outline"
              size="sm"
              className="text-xs text-slate-600 border-slate-300 hover:bg-slate-100"
              onClick={() => {
                setVerificationReq(null);
                setTransactionRef('');
              }}
            >
              Re-enter Transaction Reference
            </Button>
          </div>
        </div>
      ) : verificationReq && verificationReq.status === 'REJECTED' ? (
        /* ============================================================== */
        /* 3. UPI VERIFICATION REJECTED REASON                           */
        /* ============================================================== */
        <div className="bg-white rounded-3xl border border-red-200 shadow-card p-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center mx-auto shadow-inner">
            <XCircle className="w-7 h-7" />
          </div>

          <div>
            <span className="px-3 py-1 rounded-full bg-red-100 text-red-800 text-xs font-bold uppercase tracking-wider">
              Verification Unsuccessful
            </span>
            <h2 className="text-xl font-extrabold text-slate-900 mt-2">
              Payment Not Verified
            </h2>
            <p className="text-xs text-red-700 mt-2 font-medium bg-red-50 p-3 rounded-xl border border-red-200">
              Reason from Cashier: {verificationReq.rejection_reason || 'UTR could not be matched with merchant bank account.'}
            </p>
          </div>

          <p className="text-xs text-slate-600">
            Please double-check your bank reference or choose to pay at the cash counter directly.
          </p>

          <div className="flex flex-col gap-2 pt-2">
            <Button
              variant="orange"
              onClick={() => {
                setVerificationReq(null);
                setTransactionRef('');
              }}
            >
              Enter Correct UTR & Retry
            </Button>
            <Button
              variant="secondary"
              onClick={handlePayAtCounter}
            >
              Pay Cash at Register
            </Button>
          </div>
        </div>
      ) : payment?.payment_method === 'CASH' && payment.payment_status === 'PENDING' ? (
        /* ============================================================== */
        /* 4. CASH PAYMENT PENDING AT REGISTER                           */
        /* ============================================================== */
        <div className="bg-white rounded-3xl border border-amber-200 shadow-card p-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto shadow-inner">
            <Banknote className="w-7 h-7 animate-pulse text-amber-600" />
          </div>

          <div>
            <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-bold uppercase tracking-wider">
              Payment Pending at Cash Counter
            </span>
            <h2 className="text-xl font-extrabold text-slate-900 mt-2">
              Please Pay at the Front Desk
            </h2>
            <p className="text-xs text-slate-600 mt-1 max-w-xs mx-auto">
              Please present your table number (<strong>Table {order.table?.table_number}</strong>) at the cash counter. Our cashier will collect the cash and confirm your payment.
            </p>
          </div>

          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100 text-left text-xs space-y-1">
            <div className="flex justify-between text-slate-600">
              <span>Amount Due:</span>
              <strong className="text-base text-slate-900 font-extrabold">{formatCurrency(payment.amount)}</strong>
            </div>
            <div className="flex justify-between text-slate-500">
              <span>Table:</span>
              <span>Table {order.table?.table_number}</span>
            </div>
            <div className="flex justify-between text-slate-500">
              <span>Order Reference:</span>
              <span className="font-mono">{order.order_number}</span>
            </div>
          </div>

          <p className="text-[11px] text-amber-800 bg-amber-50 p-3 rounded-xl border border-amber-200">
            <strong>Security Notice:</strong> Selecting cash does not automatically close your table bill. Authorized counter staff verification is required.
          </p>

          <Button
            variant="outline"
            size="sm"
            className="w-full text-xs text-slate-600 border-slate-300"
            onClick={() => setSelectedMethod('UPI')}
          >
            Switch to UPI Payment Instead
          </Button>
        </div>
      ) : (
        /* ============================================================== */
        /* 5. PAYMENT METHOD SELECTION & UPI DETAILS                     */
        /* ============================================================== */
        <div className="space-y-4">
          <div className="bg-white rounded-3xl border border-slate-100 shadow-card p-6">
            <h2 className="text-lg font-extrabold text-slate-900 tracking-tight mb-1">
              Final Bill Settlement
            </h2>
            <p className="text-xs text-slate-500">
              {restaurant.name} • Table {order.table?.table_number} • Order #{order.order_number}
            </p>

            {/* Bill Breakdown */}
            <div className="my-4 py-3 border-y border-slate-100 space-y-2 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Taxable Subtotal:</span>
                <span>{formatCurrency(order.subtotal_amount)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>CGST ({dbAdapter.getSettings().cgst_rate}%):</span>
                <span>{formatCurrency(order.cgst_amount)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>SGST ({dbAdapter.getSettings().sgst_rate}%):</span>
                <span>{formatCurrency(order.sgst_amount)}</span>
              </div>
              {effectivePaid > 0 && (
                <div className="flex justify-between text-green-700 font-bold">
                  <span>Already Paid:</span>
                  <span>-{formatCurrency(effectivePaid)}</span>
                </div>
              )}
              <div className="flex justify-between text-lg font-extrabold text-slate-900 pt-2 border-t border-slate-200">
                <span>{effectivePaid > 0 ? 'Balance Due:' : 'Total Payable:'}</span>
                <span className="text-brand-orange">{formatCurrency(payableAmount)}</span>
              </div>
            </div>

            {!activeMethods.requireAdvancePayment && (
              <div className="mb-4 p-3 rounded-2xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                <strong>Pay Later Supported:</strong> You can enjoy your meal now and settle this bill later with our Cashier or via UPI below. Selecting a payment option does not mark your order paid until confirmed at the counter.
              </div>
            )}

            {/* Channel Selection */}
            <div className="space-y-3">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                Select Payment Option
              </label>

              {/* Option A: Direct UPI */}
              {paymentSettings.upi_enabled && (
                <button
                  type="button"
                  onClick={() => setSelectedMethod('UPI')}
                  className={`w-full p-4 rounded-2xl border flex items-center justify-between text-left transition-all ${
                    selectedMethod === 'UPI'
                      ? 'border-brand-orange bg-orange-50/50 ring-2 ring-brand-orange/20'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-purple-100 text-brand-purple flex items-center justify-center">
                      <QrCode className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-900 text-xs">
                        {paymentSettings.upi_display_name || 'Direct UPI (0% Fee)'}
                      </h4>
                      <p className="text-[11px] text-slate-500">Google Pay, PhonePe, Paytm, BHIM</p>
                    </div>
                  </div>
                  <span className="text-xs font-bold text-brand-orange">Scan & Pay</span>
                </button>
              )}

              {/* Option B: Pay at Cash Counter */}
              {paymentSettings.cash_enabled && (
                <button
                  type="button"
                  onClick={() => setSelectedMethod('CASH')}
                  className={`w-full p-4 rounded-2xl border flex items-center justify-between text-left transition-all ${
                    selectedMethod === 'CASH'
                      ? 'border-brand-orange bg-orange-50/50 ring-2 ring-brand-orange/20'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                      <Banknote className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-900 text-xs">Pay at Cash Counter</h4>
                      <p className="text-[11px] text-slate-500">Settle physical cash with front desk</p>
                    </div>
                  </div>
                </button>
              )}
            </div>

            {/* UPI Payment Flow */}
            {selectedMethod === 'UPI' && (
              <div className="mt-6 pt-5 border-t border-slate-100 space-y-4">
                {/* UPI VPA Display & Copy */}
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">
                      Merchant UPI ID (VPA)
                    </span>
                    <span className="font-mono font-bold text-xs text-slate-900">
                      {paymentSettings.upi_id}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="text-xs py-1"
                    leftIcon={copiedUpi ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
                    onClick={handleCopyUpiId}
                  >
                    {copiedUpi ? 'Copied!' : 'Copy UPI'}
                  </Button>
                </div>

                {/* QR Code Presentation */}
                <div className="p-4 sm:p-5 bg-gradient-to-b from-slate-50 to-orange-50/30 border border-orange-100 rounded-3xl text-center space-y-3">
                  <span className="text-xs font-extrabold text-slate-800 block">
                    Scan with any UPI Application
                  </span>

                  <div className="w-40 h-40 sm:w-48 sm:h-48 mx-auto bg-white p-2.5 sm:p-3 rounded-2xl shadow-sm border border-slate-200 flex items-center justify-center">
                    {upiQrStatus === 'ready' && dynamicQrUrl ? (
                      <img src={dynamicQrUrl} alt="UPI Payment QR" className="w-full h-full object-contain bg-white" />
                    ) : paymentSettings.qr_image_url ? (
                      <img src={paymentSettings.qr_image_url} alt="Merchant UPI QR" className="w-full h-full object-contain bg-white" />
                    ) : upiQrStatus === 'error' ? (
                      <div className="flex flex-col items-center justify-center gap-2 px-3 text-center">
                        <AlertTriangle className="w-6 h-6 text-red-500" />
                        <span className="text-[11px] font-semibold text-red-700 leading-snug">
                          {upiQrError || 'Unable to generate UPI QR.'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setUpiQrRetryNonce((n) => n + 1)}
                          className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold hover:bg-slate-800"
                        >
                          Retry QR
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-1.5 text-slate-400">
                        <QrCode className="w-12 h-12 animate-pulse" />
                        <span className="text-[11px] font-semibold">Generating UPI QR...</span>
                      </div>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-600 max-w-xs mx-auto">
                    Amount: <strong className="text-slate-900">{formatCurrency(payableAmount)}</strong> • Exact balance encoded
                  </p>

                  {/* Intent Link Button (for mobile phones with GPay/PhonePe installed) */}
                  <a
                    href={upiUri}
                    className="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 bg-brand-purple hover:bg-brand-purple-hover text-white rounded-xl text-xs font-bold transition-all shadow-sm"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Pay Using UPI App on This Phone</span>
                  </a>
                </div>

                {/* Instructions */}
                <p className="text-[11px] text-slate-500 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  {paymentSettings.payment_instructions ||
                    'Scan the QR code using any UPI app (GPay, PhonePe, Paytm, BHIM) and enter the 12-digit UTR/Ref number below.'}
                </p>

                {/* Error message */}
                {errorMessage && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-800 text-xs font-medium flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                {/* UTR Input Form */}
                <form onSubmit={handleSubmitUpiVerification} className="space-y-3 pt-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1">
                      UPI Transaction Reference / UTR Number <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 419283749201"
                      value={transactionRef}
                      onChange={(e) => setTransactionRef(e.target.value.toUpperCase())}
                      className="w-full p-3 bg-white border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900 focus:outline-none focus:border-brand-orange uppercase"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">
                      Find the 12-digit UPI Ref / UTR number in your UPI app payment receipt.
                    </span>
                  </div>

                  <Button
                    type="submit"
                    className="w-full"
                    variant="orange"
                    size="lg"
                    isLoading={isSubmitting}
                  >
                    Submit Payment for Verification
                  </Button>
                </form>
              </div>
            )}

            {/* Cash Payment Flow */}
            {selectedMethod === 'CASH' && (
              <div className="mt-6 pt-5 border-t border-slate-100 space-y-4">
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 space-y-1">
                  <p className="font-bold">Pay at Cash Register</p>
                  <p className="text-[11px] text-amber-800">
                    Your balance of <strong>{formatCurrency(payableAmount)}</strong> will be queued for the cash counter desk. Payment status remains UNPAID until collected by cashier.
                  </p>
                </div>

                <Button
                  className="w-full"
                  variant="secondary"
                  size="lg"
                  isLoading={isSubmitting}
                  onClick={handlePayAtCounter}
                >
                  Confirm Pay at Cash Counter
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
