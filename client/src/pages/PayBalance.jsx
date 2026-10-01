/**
 * pages/PayBalance.jsx
 * Self-service balance payment — /pay/:ref?t=<token>
 *
 * Where the "Pay your balance now" button in a reminder email lands. The page
 * shows what the delegate owes and takes payment for all or part of it through
 * Paynow; the gateway's callback credits the money on its own, so nothing here
 * has to be reconciled by hand afterwards.
 *
 * The ?t= token is what authorises the page. Registration references run in
 * sequence (AMC2027-00046, -00047, …), so without the token anyone could count
 * upwards and read every delegate's balance. A missing or wrong token gets the
 * same refusal as an unknown reference.
 */

import { useState, useEffect } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { paymentApi } from '../lib/api';
import { formatCurrency } from '../lib/utils';

const PAYMENT_METHODS = [
  { id: 'ecocash', label: 'EcoCash', description: 'Mobile money via Paynow' },
  { id: 'visa',    label: 'Visa / Mastercard', description: 'Secure card payment via Paynow' },
  { id: 'bank',    label: 'Bank Transfer', description: 'Pay into our account and upload your slip' },
];

/* ── Bank details, shown when the delegate chooses a transfer ─────────────── */
const BANK_DETAILS = {
  bank:        'ECOBANK',
  branch:      'Samora Machel',
  account:     '5718000012056',
  swift:       'ECOCZWHXXXX',
  accountName: 'THE METHODIST CHURCH IN ZIMBABWE',
};

function Row({ label, value, strong, tone }) {
  return (
    <div className="flex justify-between gap-4 py-2 border-b border-gray-100 last:border-0">
      <span className="text-sm text-gray-600">{label}</span>
      <span
        className={`text-sm ${strong ? 'font-bold' : 'font-medium'}`}
        style={{ color: tone || 'var(--color-navy)' }}
      >
        {value}
      </span>
    </div>
  );
}

export default function PayBalance() {
  const { ref } = useParams();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('t') || '';

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [record, setRecord] = useState(null);

  const [method, setMethod] = useState('ecocash');
  const [phone, setPhone] = useState('');
  const [payFull, setPayFull] = useState(true);
  const [partialAmount, setPartialAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [bankStarted, setBankStarted] = useState(null);

  useEffect(() => {
    let cancelled = false;

    // No token at all is a dead link; say so without calling the API.
    if (!token) {
      setLoadError('This payment link is incomplete. Please open the link directly from your email, or contact us for a new one.');
      setLoading(false);
      return undefined;
    }

    (async () => {
      try {
        const { data } = await paymentApi.balanceByLink(ref, token);
        if (!cancelled) setRecord(data);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err.response?.data?.error ||
            'We could not open your payment link. Please contact us so we can send you a new one.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [ref, token]);

  const balance = Number(record?.balanceDue || 0);

  /**
   * The figure to charge. A blank or unparseable box means the whole balance
   * rather than zero, so a delegate can never be sent to Paynow for nothing.
   * The server clamps this again — the browser's number is never trusted.
   */
  const chosenAmount = () => {
    if (payFull) return balance;
    const parsed = Number(partialAmount);
    if (!Number.isFinite(parsed) || parsed <= 0) return balance;
    return Math.min(parsed, balance);
  };

  const handlePay = async () => {
    const amount = chosenAmount();

    if (!payFull) {
      const parsed = Number(partialAmount);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        toast.error('Enter how much you would like to pay.');
        return;
      }
      if (parsed > balance) {
        toast.error(`That is more than you owe. Your balance is ${formatCurrency(balance)}.`);
        return;
      }
    }

    if (method === 'ecocash' && !phone.trim()) {
      toast.error('Enter the mobile number you will pay from.');
      return;
    }

    setSubmitting(true);
    try {
      const { data } = await paymentApi.payByLink(ref, {
        token,
        paymentMethod: method,
        amount,
        currency: record?.currency || 'USD',
        phone: phone.trim() || undefined,
      });

      // Card and EcoCash both finish on Paynow's hosted page, which posts the
      // result back to the server and returns the delegate to /payment-status.
      if (data.redirectUrl) {
        window.location.href = data.redirectUrl;
        return;
      }

      // A bank transfer has no gateway step — show the details and the slip
      // upload instead, and say plainly that nothing is credited yet.
      if (method === 'bank') {
        setBankStarted({ paymentId: data.paymentId, amount: data.amount });
        return;
      }

      toast.success('Payment started. Follow the prompt on your phone to approve it.');
      window.location.href = `/payment-status?paymentId=${data.paymentId}&ref=${encodeURIComponent(ref)}&method=${method}`;
    } catch (err) {
      toast.error(err.response?.data?.error || 'We could not start that payment. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  /* ── Loading ───────────────────────────────────────────────────────────── */
  if (loading) {
    return (
      <div className="max-w-xl mx-auto px-4 py-20 text-center">
        <div
          className="inline-block w-10 h-10 border-4 rounded-full animate-spin"
          style={{ borderColor: 'var(--color-gold)', borderTopColor: 'transparent' }}
        />
        <p className="mt-4 text-gray-600">Opening your registration…</p>
      </div>
    );
  }

  /* ── Dead or tampered link ─────────────────────────────────────────────── */
  if (loadError) {
    return (
      <div className="max-w-xl mx-auto px-4 py-20">
        <div className="bg-white rounded-lg shadow p-8 text-center">
          <h1 className="text-2xl font-bold mb-3" style={{ color: 'var(--color-navy)' }}>
            Payment link not valid
          </h1>
          <p className="text-gray-600 mb-6">{loadError}</p>
          <a
            href="mailto:communications@africamethodistcouncil.org"
            className="inline-block px-6 py-3 rounded-md font-semibold text-white"
            style={{ background: 'var(--color-navy)' }}
          >
            Contact the conference desk
          </a>
        </div>
      </div>
    );
  }

  /* ── Nothing left to pay ───────────────────────────────────────────────── */
  if (record.settled) {
    return (
      <div className="max-w-xl mx-auto px-4 py-20">
        <div className="bg-white rounded-lg shadow p-8 text-center">
          <div
            className="w-16 h-16 mx-auto rounded-full flex items-center justify-center text-3xl text-white mb-4"
            style={{ background: '#22c55e' }}
          >
            ✓
          </div>
          <h1 className="text-2xl font-bold mb-2" style={{ color: 'var(--color-navy)' }}>
            You are paid in full
          </h1>
          <p className="text-gray-600">
            Registration <strong>{record.ref}</strong> has no outstanding balance. Nothing further is due —
            we look forward to welcoming you to Harare.
          </p>
          <Link to="/" className="inline-block mt-6 underline" style={{ color: 'var(--color-navy)' }}>
            Back to the conference site
          </Link>
        </div>
      </div>
    );
  }

  /* ── Bank transfer started ─────────────────────────────────────────────── */
  if (bankStarted) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="bg-white rounded-lg shadow p-8">
          <h1 className="text-2xl font-bold mb-2" style={{ color: 'var(--color-navy)' }}>
            Bank transfer details
          </h1>
          <p className="text-gray-600 mb-6">
            Transfer <strong>{formatCurrency(bankStarted.amount)}</strong> using the details below and quote
            your reference <strong>{record.ref}</strong>.
          </p>

          <div className="rounded-md p-4 mb-6" style={{ background: 'var(--color-cream, #f8f6f0)' }}>
            <Row label="Bank" value={BANK_DETAILS.bank} />
            <Row label="Branch" value={BANK_DETAILS.branch} />
            <Row label="Account name" value={BANK_DETAILS.accountName} />
            <Row label="Account number" value={BANK_DETAILS.account} />
            <Row label="SWIFT" value={BANK_DETAILS.swift} />
            <Row label="Payment reference" value={record.ref} strong />
          </div>

          <div className="rounded-md p-4 border-l-4" style={{ background: '#fdf6e3', borderColor: 'var(--color-gold)' }}>
            <p className="text-sm text-gray-700 m-0">
              Your registration is <strong>not yet credited</strong>. Once you have made the transfer, email your
              bank slip to{' '}
              <a href="mailto:communications@africamethodistcouncil.org" className="underline" style={{ color: 'var(--color-navy)' }}>
                communications@africamethodistcouncil.org
              </a>{' '}
              quoting {record.ref}, and we will confirm it against the statement.
            </p>
          </div>
        </div>
      </div>
    );
  }

  /* ── The payment form ──────────────────────────────────────────────────── */
  return (
    <div className="max-w-xl mx-auto px-4 py-16">
      <div className="bg-white rounded-lg shadow overflow-hidden">
        <div className="px-8 py-6" style={{ background: 'var(--color-navy)' }}>
          <p className="text-xs uppercase tracking-widest m-0" style={{ color: 'var(--color-gold)' }}>
            Africa Methodist Council · 3rd General Conference 2027
          </p>
          <h1 className="text-xl font-bold text-white mt-1 mb-0">Pay your registration balance</h1>
        </div>

        <div className="px-8 py-6">
          <p className="text-gray-700">
            {record.firstName}, your registration <strong>{record.ref}</strong> ({record.category}) has an
            outstanding balance.
          </p>

          <div className="rounded-md p-4 my-6" style={{ background: 'var(--color-cream, #f8f6f0)' }}>
            <Row label="Total due" value={formatCurrency(record.grandTotal)} />
            <Row label="Already received" value={formatCurrency(record.amountPaid)} />
            <Row label="Outstanding balance" value={formatCurrency(balance)} strong tone="#b91c1c" />
          </div>

          {/* ── How much ───────────────────────────────────────────────── */}
          <h2 className="text-sm font-bold uppercase tracking-wide mb-3" style={{ color: 'var(--color-navy)' }}>
            How much would you like to pay?
          </h2>

          <label className="flex items-start gap-3 p-3 rounded-md border cursor-pointer mb-2"
                 style={{ borderColor: payFull ? 'var(--color-gold)' : '#e5e7eb' }}>
            <input
              type="radio" name="amountChoice" checked={payFull} onChange={() => setPayFull(true)}
              className="mt-1"
            />
            <span>
              <span className="block font-semibold" style={{ color: 'var(--color-navy)' }}>
                Pay the full balance — {formatCurrency(balance)}
              </span>
              <span className="block text-sm text-gray-500">
                Settles your registration and confirms your place.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-3 p-3 rounded-md border cursor-pointer"
                 style={{ borderColor: !payFull ? 'var(--color-gold)' : '#e5e7eb' }}>
            <input
              type="radio" name="amountChoice" checked={!payFull} onChange={() => setPayFull(false)}
              className="mt-1"
            />
            <span className="flex-1">
              <span className="block font-semibold" style={{ color: 'var(--color-navy)' }}>
                Pay part of it now
              </span>
              <span className="block text-sm text-gray-500 mb-2">
                Whatever you pay is credited straight away. You can come back to this same link
                for the rest.
              </span>
              {!payFull && (
                <input
                  type="number" min="1" max={balance} step="0.01"
                  value={partialAmount}
                  onChange={(e) => setPartialAmount(e.target.value)}
                  placeholder={`Amount in USD (up to ${balance.toFixed(2)})`}
                  className="w-full px-3 py-2 border rounded-md"
                />
              )}
            </span>
          </label>

          {/* ── How ────────────────────────────────────────────────────── */}
          <h2 className="text-sm font-bold uppercase tracking-wide mt-8 mb-3" style={{ color: 'var(--color-navy)' }}>
            How would you like to pay?
          </h2>

          <div className="space-y-2">
            {PAYMENT_METHODS.map((option) => (
              <label
                key={option.id}
                className="flex items-start gap-3 p-3 rounded-md border cursor-pointer"
                style={{ borderColor: method === option.id ? 'var(--color-gold)' : '#e5e7eb' }}
              >
                <input
                  type="radio" name="method" checked={method === option.id}
                  onChange={() => {
                    setMethod(option.id);
                    if (option.id !== 'ecocash') setPhone('');
                  }}
                  className="mt-1"
                />
                <span>
                  <span className="block font-semibold" style={{ color: 'var(--color-navy)' }}>{option.label}</span>
                  <span className="block text-sm text-gray-500">{option.description}</span>
                </span>
              </label>
            ))}
          </div>

          {method === 'ecocash' && (
            <div className="mt-4">
              <label className="block text-sm font-medium mb-1" style={{ color: 'var(--color-navy)' }}>
                Mobile number you will pay from
              </label>
              <input
                type="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
                placeholder="0771 234 567"
                className="w-full px-3 py-2 border rounded-md"
              />
            </div>
          )}

          <button
            type="button"
            onClick={handlePay}
            disabled={submitting}
            className="w-full mt-8 py-3 rounded-md font-semibold text-white disabled:opacity-60"
            style={{ background: 'var(--color-navy)' }}
          >
            {submitting
              ? 'Starting your payment…'
              : method === 'bank'
                ? `Get bank details for ${formatCurrency(chosenAmount())}`
                : `Pay ${formatCurrency(chosenAmount())} now`}
          </button>

          <p className="text-xs text-gray-500 mt-4 mb-0">
            Payments are processed by Paynow. Your payment is matched to your registration automatically —
            you do not need to email us a receipt.
          </p>
        </div>
      </div>
    </div>
  );
}
