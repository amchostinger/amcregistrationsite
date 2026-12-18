/**
 * pages/admin/AdminGreetings.jsx
 * CRUD table for fraternal greetings — goodwill messages and words of
 * solidarity from Methodist leaders, partner churches and other organisations.
 */

import { useState, useEffect, useRef, useMemo } from 'react';
import { Upload, Trash2, Link as LinkIcon, Paperclip } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import api, { assetUrl } from '../../lib/api';
import FilterBar from '../../components/admin/FilterBar';
import RichTextEditor from '../../components/ui/RichTextEditor';
import { toPlainText } from '../../lib/richText';
import { inDateRange } from '../../lib/utils';
import { GREETING_CATEGORIES, greetingCategoryLabel, formatReceivedDate } from '../../lib/greetings';

const BLANK_FILTERS = { search: '', category: '', published: '', from: '', to: '' };

const EMPTY = {
  sender_name: '', sender_title: '', organization: '', country: '',
  category: 'methodist_leader', message: '', photo_url: '', attachment_url: '',
  received_on: '', published: true, display_order: 0,
};

const LETTER_ACCEPT = '.pdf,.doc,.docx,.jpg,.jpeg,.png,.webp';

export default function AdminGreetings() {
  const { token } = useAuth();
  const [greetings, setGreetings] = useState([]);
  const [filters, setFilters] = useState(BLANK_FILTERS);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null); // null | 'add' | 'edit'
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [uploading, setUploading] = useState(''); // '' | 'photo' | 'letter'
  const [showPhotoUrl, setShowPhotoUrl] = useState(false);
  const photoInputRef = useRef(null);
  const letterInputRef = useRef(null);

  const headers = { Authorization: `Bearer ${token}` };

  const load = () => {
    setLoading(true);
    setLoadError('');
    api.get('/admin/greetings', { headers })
      .then((r) => setGreetings(r.data))
      .catch(() => setLoadError('Unable to load greetings. Please ensure the API server is running.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const setFilter = (key, value) => setFilters((f) => ({ ...f, [key]: value }));
  const filtersActive = Object.values(filters).some(Boolean);

  const visible = useMemo(() => {
    const term = filters.search.trim().toLowerCase();
    return greetings.filter((g) => {
      if (term && ![g.sender_name, g.sender_title, g.organization, g.country, toPlainText(g.message)]
        .some((f) => (f || '').toLowerCase().includes(term))) return false;
      if (filters.category && g.category !== filters.category) return false;
      if (filters.published === 'live' && !g.published) return false;
      if (filters.published === 'draft' && g.published) return false;
      if (!inDateRange(g.received_on || g.created_at, filters.from, filters.to)) return false;
      return true;
    });
  }, [greetings, filters]);

  const openAdd = () => { setForm(EMPTY); setError(''); setShowPhotoUrl(false); setModal('add'); };
  const openEdit = (g) => {
    setForm({ ...EMPTY, ...g, received_on: g.received_on || '', published: !!g.published });
    setError('');
    setShowPhotoUrl(/^https?:/i.test(g.photo_url || ''));
    setModal('edit');
  };
  const closeModal = () => { setModal(null); setForm(EMPTY); setError(''); setShowPhotoUrl(false); };

  const upload = async (kind, file) => {
    setUploading(kind);
    setError('');
    try {
      const data = new FormData();
      data.append(kind === 'photo' ? 'photo' : 'file', file);
      const res = await api.post(kind === 'photo' ? '/uploads/speaker-photo' : '/uploads/resource-file', data, {
        headers: { ...headers, 'Content-Type': 'multipart/form-data' },
      });
      setForm((f) => ({ ...f, [kind === 'photo' ? 'photo_url' : 'attachment_url']: res.data.url }));
    } catch (err) {
      setError(err.response?.data?.error || 'Upload failed.');
    } finally {
      setUploading('');
    }
  };

  const handlePhotoSelect = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('Please choose an image file.'); return; }
    if (file.size > 5 * 1024 * 1024) { setError('Image is too large. Maximum size is 5 MB.'); return; }
    upload('photo', file);
  };

  const handleLetterSelect = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { setError('File is too large. Maximum size is 25 MB.'); return; }
    upload('letter', file);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.sender_name.trim()) { setError('Sender name is required'); return; }
    if (!toPlainText(form.message).trim()) { setError('Message is required'); return; }
    setSaving(true);
    setError('');
    try {
      if (modal === 'add') {
        await api.post('/admin/greetings', form, { headers });
      } else {
        await api.put(`/admin/greetings/${form.id}`, form, { headers });
      }
      closeModal();
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this greeting?')) return;
    try {
      await api.delete(`/admin/greetings/${id}`, { headers });
      load();
    } catch (err) {
      alert(err.response?.data?.error || 'Delete failed');
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 style={{ fontFamily: 'Cinzel, serif', color: 'var(--color-navy)' }} className="text-lg sm:text-xl font-bold uppercase tracking-wide">
          Fraternal Greetings
        </h2>
        <button className="btn-gold text-sm px-5 py-2" onClick={openAdd}>+ Add Greeting</button>
      </div>

      <p className="font-body text-sm text-gray-500 mb-4">
        Goodwill messages and words of solidarity from Methodist leaders, partner churches and other organisations.
      </p>

      <FilterBar
        search={filters.search}
        onSearchChange={(v) => setFilter('search', v)}
        searchPlaceholder="Search sender, organisation, country or message…"
        selects={[
          {
            label: 'Category',
            value: filters.category,
            onChange: (v) => setFilter('category', v),
            options: [
              { value: '', label: 'All categories' },
              ...GREETING_CATEGORIES.map((c) => ({ value: c.value, label: c.label })),
            ],
          },
          {
            label: 'Visibility',
            value: filters.published,
            onChange: (v) => setFilter('published', v),
            options: [
              { value: '', label: 'All visibility' },
              { value: 'live', label: 'Live on site' },
              { value: 'draft', label: 'Hidden' },
            ],
          },
        ]}
        dateRange={{
          label: 'Received',
          from: filters.from,
          to: filters.to,
          onFromChange: (v) => setFilter('from', v),
          onToChange: (v) => setFilter('to', v),
        }}
        active={filtersActive}
        onReset={() => setFilters(BLANK_FILTERS)}
        summary={filtersActive ? `Showing ${visible.length} of ${greetings.length} greetings` : `${greetings.length} greetings`}
      />

      {loadError && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 mb-4 text-sm text-red-700">{loadError}</div>
      )}

      {loading ? (
        <div className="flex justify-center py-20"><div className="w-6 h-6 rounded-full border-2 border-gold border-t-transparent animate-spin" /></div>
      ) : (
        <div className="bg-white rounded-xl border border-[#e8e0d0] overflow-x-auto">
          <table className="w-full text-sm font-body min-w-[32rem]">
            <thead>
              <tr style={{ background: 'var(--color-cream-dark)' }}>
                <th className="text-left px-4 py-3 font-semibold" style={{ color: 'var(--color-navy)' }}>From</th>
                <th className="text-left px-4 py-3 font-semibold hidden sm:table-cell" style={{ color: 'var(--color-navy)' }}>Category</th>
                <th className="text-left px-4 py-3 font-semibold hidden md:table-cell" style={{ color: 'var(--color-navy)' }}>Received</th>
                <th className="text-center px-4 py-3 font-semibold" style={{ color: 'var(--color-navy)' }}>Live</th>
                <th className="text-right px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visible.map((g, i) => (
                <tr key={g.id} className={i % 2 === 0 ? '' : 'bg-gray-50'}>
                  <td className="px-4 py-3">
                    <p className="font-medium" style={{ color: 'var(--color-charcoal)' }}>
                      {g.sender_name}
                      {g.attachment_url && <Paperclip size={11} className="inline ml-1.5 text-gray-300" />}
                    </p>
                    <p className="text-xs text-gray-400">
                      {[g.sender_title, g.organization, g.country].filter(Boolean).join(' · ') || '—'}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-gray-500 hidden sm:table-cell">{greetingCategoryLabel(g.category)}</td>
                  <td className="px-4 py-3 text-gray-500 hidden md:table-cell">{formatReceivedDate(g.received_on) || '—'}</td>
                  <td className="px-4 py-3 text-center">
                    {g.published ? <span className="badge-gold">Yes</span> : <span className="text-gray-300">—</span>}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button onClick={() => openEdit(g)} className="text-navy hover:text-gold transition-colors text-xs font-semibold mr-3">Edit</button>
                    <button onClick={() => handleDelete(g.id)} className="text-red-400 hover:text-red-600 transition-colors text-xs font-semibold">Delete</button>
                  </td>
                </tr>
              ))}
              {!visible.length && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-gray-400 font-body">
                    {greetings.length ? 'No greetings match these filters.' : 'No greetings yet. Add one above.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <div
            className="bg-white rounded-2xl max-w-2xl w-full p-7 relative overflow-y-auto scrollbar-thin"
            style={{ boxShadow: '0 20px 50px rgba(0,0,0,0.2)', maxHeight: 'calc(100vh - 2rem)' }}
          >
            <button onClick={closeModal} className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-400">✕</button>
            <h3 style={{ fontFamily: 'Cinzel, serif', color: 'var(--color-navy)' }} className="text-lg font-bold mb-5">
              {modal === 'add' ? 'Add Greeting' : 'Edit Greeting'}
            </h3>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="form-label">Sender name *</label>
                  <input
                    className="form-input"
                    value={form.sender_name}
                    onChange={e => setForm({ ...form, sender_name: e.target.value })}
                    placeholder="e.g. Bishop John Moyo"
                    required
                  />
                </div>
                <div>
                  <label className="form-label">Title / office</label>
                  <input
                    className="form-input"
                    value={form.sender_title}
                    onChange={e => setForm({ ...form, sender_title: e.target.value })}
                    placeholder="e.g. Presiding Bishop"
                  />
                </div>
                <div>
                  <label className="form-label">Church / organisation</label>
                  <input
                    className="form-input"
                    value={form.organization}
                    onChange={e => setForm({ ...form, organization: e.target.value })}
                  />
                </div>
                <div>
                  <label className="form-label">Country</label>
                  <input
                    className="form-input"
                    value={form.country}
                    onChange={e => setForm({ ...form, country: e.target.value })}
                  />
                </div>
                <div>
                  <label className="form-label">Category</label>
                  <select className="form-input" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
                    {GREETING_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="form-label">Date received</label>
                  <input
                    type="date"
                    className="form-input"
                    value={form.received_on || ''}
                    onChange={e => setForm({ ...form, received_on: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="form-label">Message *</label>
                <RichTextEditor
                  value={form.message || ''}
                  onChange={(message) => setForm((f) => ({ ...f, message }))}
                  placeholder="Paste or type the goodwill message…"
                  minHeight={220}
                />
              </div>

              <div>
                <label className="form-label">Photo or logo</label>
                <div className="flex items-start gap-4">
                  <div
                    className="w-20 h-20 rounded-full flex-shrink-0 flex items-center justify-center overflow-hidden bg-gray-50"
                    style={{ border: '1px dashed #d1d5db' }}
                  >
                    {form.photo_url ? (
                      <img src={assetUrl(form.photo_url)} alt="" className="w-full h-full object-cover object-top" />
                    ) : (
                      <span className="text-[10px] text-gray-400 font-body text-center px-1">Initials shown</span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <input ref={photoInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={handlePhotoSelect} />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="btn-outline text-xs px-4 py-2 inline-flex items-center gap-1.5"
                        onClick={() => photoInputRef.current?.click()}
                        disabled={!!uploading}
                      >
                        <Upload size={13} />
                        {uploading === 'photo' ? 'Uploading…' : form.photo_url ? 'Replace image' : 'Upload from computer'}
                      </button>
                      {form.photo_url && (
                        <button
                          type="button"
                          className="text-xs font-semibold text-red-400 hover:text-red-600 inline-flex items-center gap-1 px-2"
                          onClick={() => { setForm({ ...form, photo_url: '' }); setShowPhotoUrl(false); }}
                        >
                          <Trash2 size={12} /> Remove
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-gray-400 font-body mt-2">
                      Optional · JPG, PNG, WEBP or GIF · max 5 MB · square images look best.
                    </p>
                    <button
                      type="button"
                      className="text-[11px] font-body text-navy/60 hover:text-gold inline-flex items-center gap-1 mt-1"
                      onClick={() => setShowPhotoUrl((v) => !v)}
                    >
                      <LinkIcon size={11} /> {showPhotoUrl ? 'Hide web link field' : 'Or paste an image link instead'}
                    </button>
                    {showPhotoUrl && (
                      <input
                        className="form-input mt-2"
                        value={form.photo_url || ''}
                        onChange={(e) => setForm({ ...form, photo_url: e.target.value })}
                        placeholder="https://…"
                      />
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="form-label">Original letter</label>
                <input ref={letterInputRef} type="file" accept={LETTER_ACCEPT} className="hidden" onChange={handleLetterSelect} />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn-outline text-xs px-4 py-2 inline-flex items-center gap-1.5"
                    onClick={() => letterInputRef.current?.click()}
                    disabled={!!uploading}
                  >
                    <Paperclip size={13} />
                    {uploading === 'letter' ? 'Uploading…' : form.attachment_url ? 'Replace letter' : 'Attach scanned letter'}
                  </button>
                  {form.attachment_url && (
                    <>
                      <a href={assetUrl(form.attachment_url)} target="_blank" rel="noreferrer" className="text-xs font-semibold text-navy hover:text-gold px-1">
                        Preview
                      </a>
                      <button
                        type="button"
                        className="text-xs font-semibold text-red-400 hover:text-red-600 inline-flex items-center gap-1 px-2"
                        onClick={() => setForm({ ...form, attachment_url: '' })}
                      >
                        <Trash2 size={12} /> Remove
                      </button>
                    </>
                  )}
                </div>
                <p className="text-[11px] text-gray-400 font-body mt-2">
                  Optional · PDF, Word or an image · max 25 MB. Visitors see a "View original letter" link.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div>
                  <label className="form-label">Display order</label>
                  <input
                    type="number"
                    className="form-input"
                    value={form.display_order ?? 0}
                    onChange={e => setForm({ ...form, display_order: Number(e.target.value) })}
                  />
                </div>
                <div className="flex items-center gap-2 pb-2">
                  <input
                    type="checkbox"
                    id="greeting-published"
                    checked={!!form.published}
                    onChange={e => setForm({ ...form, published: e.target.checked })}
                    className="w-4 h-4"
                  />
                  <label htmlFor="greeting-published" className="font-body text-sm" style={{ color: 'var(--color-navy)' }}>
                    Visible on the public site
                  </label>
                </div>
              </div>

              {error && <p className="form-error">{error}</p>}
              <div className="flex gap-3 pt-2">
                <button type="submit" className="btn-gold flex-1" disabled={saving || !!uploading}>{saving ? 'Saving…' : 'Save Greeting'}</button>
                <button type="button" className="btn-outline flex-1" onClick={closeModal}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
