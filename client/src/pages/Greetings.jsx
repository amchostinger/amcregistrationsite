/**
 * pages/Greetings.jsx
 * Fraternal greetings — goodwill messages and words of solidarity received
 * from Methodist leaders, partner churches and other organisations.
 */

import { useState, useEffect, useMemo, useCallback } from "react";
import { Quote, Paperclip, X, ArrowRight } from "lucide-react";
import api, { assetUrl } from "../lib/api";
import RichText from "../components/ui/RichText";
import { toPlainText } from "../lib/richText";
import {
  GREETING_CATEGORIES, greetingCategoryLabel, formatReceivedDate, initials,
} from "../lib/greetings";

const GREETINGS_HEADER = "https://images.unsplash.com/photo-1438232992991-995b7058bbb3?w=1920&q=80";
const EXCERPT_LENGTH = 280;

function excerpt(message) {
  const text = toPlainText(message);
  if (text.length <= EXCERPT_LENGTH) return { text, truncated: false };
  const cut = text.slice(0, EXCERPT_LENGTH);
  return { text: `${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : EXCERPT_LENGTH)}…`, truncated: true };
}

function Avatar({ greeting, size = 56 }) {
  const style = {
    width: size, height: size,
    border: "2px solid rgba(201,168,76,0.45)",
  };
  if (greeting.photo_url) {
    return (
      <img
        src={assetUrl(greeting.photo_url)}
        alt=""
        className="rounded-full object-cover object-top flex-shrink-0 bg-white"
        style={style}
      />
    );
  }
  return (
    <div
      className="rounded-full flex-shrink-0 flex items-center justify-center"
      style={{ ...style, background: "var(--navy-gradient)" }}
      aria-hidden="true"
    >
      <span style={{ fontFamily: "Cinzel, serif", fontSize: size * 0.32 }} className="text-gold font-bold">
        {initials(greeting.sender_name)}
      </span>
    </div>
  );
}

function SenderLine({ greeting, light = false }) {
  const sub = [greeting.organization, greeting.country].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0">
      <p
        style={{ fontFamily: "Cinzel, serif", color: light ? "#fff" : "var(--color-navy)" }}
        className="text-sm font-bold leading-snug"
      >
        {greeting.sender_name}
      </p>
      {greeting.sender_title && (
        <p className="font-body text-xs font-semibold mt-0.5" style={{ color: "var(--color-gold)" }}>
          {greeting.sender_title}
        </p>
      )}
      {sub && (
        <p className={`font-body text-xs mt-0.5 ${light ? "text-white/60" : ""}`} style={light ? undefined : { color: "var(--color-muted)" }}>
          {sub}
        </p>
      )}
    </div>
  );
}

function GreetingCard({ greeting, onOpen }) {
  const { text, truncated } = useMemo(() => excerpt(greeting.message), [greeting.message]);
  const date = formatReceivedDate(greeting.received_on);

  return (
    <article
      className="flex flex-col bg-white rounded-2xl p-6 transition-all duration-300 hover:-translate-y-1"
      style={{ border: "1px solid rgba(232,224,208,0.8)", boxShadow: "var(--shadow-card)" }}
    >
      <div className="flex items-start justify-between gap-3 mb-4">
        <Quote size={26} style={{ color: "rgba(201,168,76,0.55)" }} className="flex-shrink-0" />
        <span
          className="text-[10px] font-body font-semibold uppercase tracking-widest px-2.5 py-1 rounded-full"
          style={{ background: "rgba(201,168,76,0.12)", color: "var(--color-gold)" }}
        >
          {greetingCategoryLabel(greeting.category)}
        </span>
      </div>

      <p className="font-body text-sm leading-relaxed italic flex-1 mb-5" style={{ color: "var(--color-charcoal)" }}>
        {text}
      </p>

      <div className="flex items-center gap-3 pt-4" style={{ borderTop: "1px solid rgba(201,168,76,0.25)" }}>
        <Avatar greeting={greeting} />
        <SenderLine greeting={greeting} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 mt-4">
        <button
          type="button"
          onClick={() => onOpen(greeting)}
          className="inline-flex items-center gap-1 text-xs font-body font-semibold hover:underline"
          style={{ color: "var(--color-gold)" }}
        >
          {truncated ? "Read full message" : "Open message"} <ArrowRight size={12} />
        </button>
        {date && <span className="font-body text-[11px]" style={{ color: "var(--color-muted)" }}>Received {date}</span>}
      </div>
    </article>
  );
}

function GreetingModal({ greeting, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const date = formatReceivedDate(greeting.received_on);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{ background: "rgba(15,30,51,0.7)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Message from ${greeting.sender_name}`}
    >
      <div
        className="bg-white rounded-2xl max-w-2xl w-full relative overflow-hidden flex flex-col"
        style={{ boxShadow: "0 25px 60px rgba(0,0,0,0.35)", maxHeight: "calc(100vh - 2rem)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative px-7 pt-7 pb-6" style={{ background: "var(--navy-gradient)" }}>
          <button
            onClick={onClose}
            className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full text-white/70 hover:text-white hover:bg-white/10"
            aria-label="Close"
          >
            <X size={18} />
          </button>
          <span className="text-[10px] font-body font-semibold uppercase tracking-widest text-gold">
            {greetingCategoryLabel(greeting.category)}
          </span>
          <div className="flex items-center gap-4 mt-3">
            <Avatar greeting={greeting} size={64} />
            <SenderLine greeting={greeting} light />
          </div>
        </div>
        <div style={{ height: "3px", background: "var(--gold-gradient)" }} />

        <div className="px-7 py-6 overflow-y-auto scrollbar-thin">
          <RichText value={greeting.message} className="font-body text-sm" style={{ color: "var(--color-charcoal)" }} />

          {(greeting.attachment_url || date) && (
            <div className="flex flex-wrap items-center justify-between gap-3 mt-6 pt-4" style={{ borderTop: "1px solid rgba(232,224,208,0.9)" }}>
              {greeting.attachment_url ? (
                <a
                  href={assetUrl(greeting.attachment_url)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-body font-semibold hover:underline"
                  style={{ color: "var(--color-gold)" }}
                >
                  <Paperclip size={13} /> View original letter
                </a>
              ) : <span />}
              {date && <span className="font-body text-xs" style={{ color: "var(--color-muted)" }}>Received {date}</span>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function Greetings() {
  const [greetings, setGreetings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState(null);
  const closeModal = useCallback(() => setOpen(null), []);

  useEffect(() => {
    setLoading(true);
    api.get("/greetings")
      .then((res) => setGreetings(res.data || []))
      .catch(() => setError("Unable to load greetings. Please check the server is running."))
      .finally(() => setLoading(false));
  }, []);

  // Only offer tabs for categories that actually have messages.
  const tabs = useMemo(
    () => GREETING_CATEGORIES.filter((c) => greetings.some((g) => g.category === c.value)),
    [greetings]
  );
  const visible = filter ? greetings.filter((g) => g.category === filter) : greetings;

  return (
    <div className="min-h-screen" style={{ background: "var(--color-cream)" }}>
      {/* Header */}
      <div className="relative overflow-hidden" style={{ background: "var(--navy-gradient)", paddingTop: "6rem", paddingBottom: "3.5rem", marginTop: "-80px" }}>
        <div className="absolute inset-0 bg-center bg-cover opacity-15" style={{ backgroundImage: `url("${GREETINGS_HEADER}")` }} />
        <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, rgba(15,30,51,0.6), rgba(15,30,51,0.9))" }} />
        <div className="section-container text-center relative z-10 pt-6">
          <span className="section-label">AMC 2027</span>
          <h1 style={{ fontFamily: "Cinzel, serif" }} className="page-title text-white mb-3">Fraternal Greetings</h1>
          <div style={{ height: "3px", width: "48px", background: "var(--gold-gradient)", margin: "0 auto" }} className="rounded-full" />
          <p className="font-body text-white/60 text-sm mt-3">Goodwill Messages &amp; Words of Solidarity</p>
        </div>
      </div>

      <div className="section-container py-14">
        <p className="text-center font-body leading-relaxed mb-10 max-w-2xl mx-auto" style={{ color: "var(--color-muted)" }}>
          Messages of goodwill and solidarity received from Methodist leaders, partner churches and
          other organisations across the world. Greetings are published as they are received.
        </p>

        {tabs.length > 1 && (
          <div className="flex flex-wrap justify-center gap-2 mb-10" role="tablist">
            {[{ value: "", plural: "All" }, ...tabs].map((t) => {
              const active = filter === t.value;
              return (
                <button
                  key={t.value || "all"}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(t.value)}
                  className="px-4 py-2 rounded-full text-xs font-body font-semibold uppercase tracking-wider transition-colors"
                  style={active
                    ? { background: "var(--color-navy)", color: "#fff", border: "1px solid var(--color-navy)" }
                    : { background: "#fff", color: "var(--color-navy)", border: "1px solid rgba(201,168,76,0.4)" }}
                >
                  {t.plural}
                </button>
              );
            })}
          </div>
        )}

        {error && (
          <div className="mb-8 rounded-2xl border border-red-200 bg-red-50 p-4">
            <p className="font-body text-sm font-semibold text-red-700">Unable to Load Greetings</p>
            <p className="font-body text-xs text-red-600 mt-1">{error}</p>
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center py-16 gap-3">
            <div className="w-5 h-5 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: "var(--color-gold)", borderTopColor: "transparent" }} />
            <span className="font-body text-sm text-gray-400">Loading greetings...</span>
          </div>
        )}

        {!loading && !greetings.length && !error && (
          <div className="text-center py-16 rounded-2xl bg-white" style={{ border: "1px solid rgba(232,224,208,0.8)" }}>
            <Quote size={28} className="mx-auto mb-3" style={{ color: "rgba(201,168,76,0.5)" }} />
            <p className="font-body text-gray-400 text-sm">
              Fraternal greetings will be published here as they are received. Please check back.
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {visible.map((g) => <GreetingCard key={g.id} greeting={g} onOpen={setOpen} />)}
        </div>
      </div>

      {open && <GreetingModal greeting={open} onClose={closeModal} />}
    </div>
  );
}
