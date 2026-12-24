import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookUser,
  Loader2,
  Mail,
  Phone,
  Plus,
  Search,
  Smartphone,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n.tsx';

export type ContactSourceKind =
  | 'MANUAL'
  | 'IMPORTED_VCF'
  | 'IMPORTED_CSV'
  | 'PHONE_PICKER'
  | 'CUSTOMER'
  | 'STAFF'
  | 'RECEIPT_HISTORY';

export interface UnifiedContactItem {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: ContactSourceKind;
  notes: string | null;
  deletable: boolean;
}

export interface PickedContact {
  name: string;
  phone: string;
  email: string;
}

interface ParsedContactInput {
  name: string;
  phone: string | null;
  email: string | null;
  source: 'IMPORTED_VCF' | 'IMPORTED_CSV' | 'PHONE_PICKER' | 'MANUAL';
  notes?: string | null;
}

interface ContactPickerButtonProps {
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  onSelect?: (contact: PickedContact) => void;
  userRole: string;
  preferredChannel?: 'PHONE' | 'EMAIL' | 'ANY';
  variant?: 'picker' | 'manage';
  label?: string;
  className?: string;
  disabled?: boolean;
  onContactsChanged?: (totalSaved: number) => void;
}

interface NavigatorWithContacts extends Navigator {
  contacts?: {
    select: (
      properties: Array<'name' | 'tel' | 'email'>,
      options?: { multiple?: boolean }
    ) => Promise<Array<{ name?: string[]; tel?: string[]; email?: string[] }>>;
  };
}

function decodeQuotedPrintable(input: string): string {
  try {
    const cleaned = input.replace(/=\r?\n/g, '');
    const bytes: number[] = [];
    for (let i = 0; i < cleaned.length; i += 1) {
      if (cleaned[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
        bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        bytes.push(cleaned.charCodeAt(i));
      }
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
  } catch {
    return input;
  }
}

function unescapeVcardValue(raw: string): string {
  return raw
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseVcfText(rawText: string): ParsedContactInput[] {
  // Unfold RFC 2425/6350 folded lines
  const unfolded = rawText.replace(/\r?\n[ \t]/g, '');
  const cards = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const results: ParsedContactInput[] = [];

  for (const card of cards) {
    const body = card.split(/END:VCARD/i)[0] || '';
    const lines = body.split(/\r?\n/);
    let fullName = '';
    let fallbackName = '';
    const phones: string[] = [];
    const emails: string[] = [];

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0) continue;
      const keyPart = line.slice(0, colonIdx).trim();
      let valPart = line.slice(colonIdx + 1).trim();
      if (!valPart) continue;

      const keyUpper = keyPart.toUpperCase();
      // Strip group prefix like item1.TEL
      const baseKey = keyUpper.includes('.') ? keyUpper.split('.').pop() || keyUpper : keyUpper;
      const fieldName = baseKey.split(';')[0];

      if (keyUpper.includes('ENCODING=QUOTED-PRINTABLE')) {
        valPart = decodeQuotedPrintable(valPart);
      }
      valPart = unescapeVcardValue(valPart);

      if (fieldName === 'FN' && !fullName) {
        fullName = valPart;
      } else if (fieldName === 'N' && !fallbackName) {
        const parts = valPart.split(';').map((p) => p.trim()).filter(Boolean);
        // vCard N: Family;Given;Middle;Prefix;Suffix
        const ordered = [parts[1], parts[0]].filter(Boolean).join(' ').trim();
        fallbackName = ordered || parts.join(' ').trim();
      } else if (fieldName === 'TEL') {
        const cleanTel = valPart.replace(/^tel:/i, '').trim();
        if (cleanTel.replace(/\D/g, '').length >= 7) {
          phones.push(cleanTel);
        }
      } else if (fieldName === 'EMAIL') {
        const cleanEmail = valPart.replace(/^mailto:/i, '').trim().toLowerCase();
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          emails.push(cleanEmail);
        }
      }
    }

    const name = (fullName || fallbackName || phones[0] || emails[0] || '').slice(0, 100);
    if (phones.length === 0 && emails.length === 0) continue;

    if (phones.length > 0) {
      results.push({
        name,
        phone: phones[0].slice(0, 40),
        email: emails[0] ? emails[0].slice(0, 120) : null,
        source: 'IMPORTED_VCF',
      });
    } else if (emails.length > 0) {
      results.push({
        name,
        phone: null,
        email: emails[0].slice(0, 120),
        source: 'IMPORTED_VCF',
      });
    }
  }

  return results;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      cell = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function parseCsvText(rawText: string): ParsedContactInput[] {
  const cleaned = rawText.replace(/^\uFEFF/, '');
  const rows = parseCsvRows(cleaned);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const findCol = (matchers: Array<(h: string) => boolean>) => {
    for (const fn of matchers) {
      const idx = headers.findIndex(fn);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const nameIdx = findCol([
    (h) => h === 'name' || h === 'full name' || h === 'jina',
    (h) => h.includes('display name'),
  ]);
  const firstIdx = findCol([(h) => h === 'first name' || h === 'given name']);
  const lastIdx = findCol([(h) => h === 'last name' || h === 'family name']);
  const phoneIdx = findCol([
    (h) => h === 'phone 1 - value',
    (h) => h === 'phone' || h === 'mobile' || h === 'telephone' || h === 'simu',
    (h) => h.includes('phone') && h.includes('value'),
    (h) => h.includes('phone') || h.includes('tel'),
  ]);
  const emailIdx = findCol([
    (h) => h === 'e-mail 1 - value' || h === 'email 1 - value',
    (h) => h === 'email' || h === 'e-mail' || h === 'barua pepe',
    (h) => h.includes('mail') && h.includes('value'),
    (h) => h.includes('mail'),
  ]);

  const results: ParsedContactInput[] = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cols = rows[r];
    let rawPhone = phoneIdx >= 0 ? (cols[phoneIdx] || '') : '';
    if (rawPhone.includes(':::')) {
      rawPhone = rawPhone.split(':::')[0].trim();
    }
    let rawEmail = emailIdx >= 0 ? (cols[emailIdx] || '') : '';
    if (rawEmail.includes(':::')) {
      rawEmail = rawEmail.split(':::')[0].trim();
    }
    const validPhone = rawPhone.replace(/\D/g, '').length >= 7 ? rawPhone.trim().slice(0, 40) : '';
    const emailLower = rawEmail.trim().toLowerCase();
    const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower)
      ? emailLower.slice(0, 120)
      : '';
    if (!validPhone && !validEmail) continue;

    let name = nameIdx >= 0 ? (cols[nameIdx] || '').trim() : '';
    if (!name && (firstIdx >= 0 || lastIdx >= 0)) {
      name = [
        firstIdx >= 0 ? cols[firstIdx] || '' : '',
        lastIdx >= 0 ? cols[lastIdx] || '' : '',
      ]
        .join(' ')
        .trim();
    }
    name = (name || validPhone || validEmail).slice(0, 100);

    results.push({
      name,
      phone: validPhone || null,
      email: validEmail || null,
      source: 'IMPORTED_CSV',
    });
  }
  return results;
}

export const ContactPickerButton: React.FC<ContactPickerButtonProps> = ({
  authFetch,
  onSelect,
  userRole,
  preferredChannel = 'ANY',
  variant = 'picker',
  label,
  className,
  disabled = false,
  onContactsChanged,
}) => {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [contacts, setContacts] = useState<UnifiedContactItem[]>([]);
  const [totalSaved, setTotalSaved] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<'PHONE' | 'FILE' | 'ADD' | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [deletingBulk, setDeletingBulk] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const canImport = userRole !== 'AUDITOR';
  const canDelete = userRole === 'OWNER';

  const supportsPhonePicker = useMemo(() => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    const nav = navigator as NavigatorWithContacts;
    return Boolean(nav.contacts && typeof nav.contacts.select === 'function' && 'ContactsManager' in window);
  }, []);

  const fetchContacts = useCallback(
    async (searchText: string) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (searchText.trim()) params.set('q', searchText.trim());
        params.set('limit', '150');
        const res = await authFetch(`/api/messages/contacts?${params.toString()}`);
        if (!res.ok) {
          setNotice({
            type: 'err',
            text: t('Imeshindikana kupakia contacts kutoka server.', 'Failed to load contacts from server.'),
          });
          return;
        }
        const data = (await res.json()) as {
          contacts: UnifiedContactItem[];
          totalSaved: number;
        };
        setContacts(Array.isArray(data.contacts) ? data.contacts : []);
        const nextTotal = Number(data.totalSaved || 0);
        setTotalSaved(nextTotal);
        onContactsChanged?.(nextTotal);
      } catch {
        setNotice({
          type: 'err',
          text: t('Hakuna mawasiliano na server kwa sasa.', 'Cannot reach the server right now.'),
        });
      } finally {
        setLoading(false);
      }
    },
    [authFetch, onContactsChanged, t]
  );

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void fetchContacts(query);
    }, query ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [open, query, fetchContacts]);

  const uploadContactsBatches = useCallback(
    async (items: ParsedContactInput[]): Promise<{ ok: boolean; saved: number; error?: string }> => {
      if (items.length === 0) {
        return {
          ok: false,
          saved: 0,
          error: t('Hakuna namba au email sahihi iliyopatikana.', 'No valid phone numbers or emails were found.'),
        };
      }
      let totalImported = 0;
      const chunkSize = 400;
      for (let i = 0; i < items.length; i += chunkSize) {
        const chunk = items.slice(i, i + chunkSize);
        const res = await authFetch('/api/messages/contacts/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contacts: chunk }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          savedCount?: number;
          error?: string;
        };
        if (!res.ok) {
          return {
            ok: false,
            saved: totalImported,
            error: data.error || t('Imeshindikana kuhifadhi contacts.', 'Failed to save contacts.'),
          };
        }
        totalImported += Number(data.savedCount || 0);
      }
      return { ok: true, saved: totalImported };
    },
    [authFetch, t]
  );

  const handlePickFromPhone = async () => {
    const nav = navigator as NavigatorWithContacts;
    if (!nav.contacts || typeof nav.contacts.select !== 'function') return;
    setBusyAction('PHONE');
    setNotice(null);
    try {
      const picked = await nav.contacts.select(['name', 'tel', 'email'], { multiple: true });
      if (!picked || picked.length === 0) {
        return;
      }
      const parsed: ParsedContactInput[] = [];
      for (const p of picked) {
        const rawPhone = (p.tel && p.tel[0]) ? p.tel[0].trim() : '';
        const rawEmail = (p.email && p.email[0]) ? p.email[0].trim().toLowerCase() : '';
        const name = (p.name && p.name[0]) ? p.name[0].trim() : rawPhone || rawEmail;
        if (!rawPhone && !rawEmail) continue;
        parsed.push({
          name: name.slice(0, 100),
          phone: rawPhone ? rawPhone.slice(0, 40) : null,
          email: rawEmail ? rawEmail.slice(0, 120) : null,
          source: 'PHONE_PICKER',
        });
      }

      if (canImport && parsed.length > 0) {
        const res = await uploadContactsBatches(parsed);
        if (res.ok) {
          setNotice({
            type: 'ok',
            text: t(
              `Contacts ${res.saved} zimehifadhiwa kwenye server kutoka simu.`,
              `Saved ${res.saved} contacts to the server from your phone.`
            ),
          });
          await fetchContacts(query);
        } else if (res.error) {
          setNotice({ type: 'err', text: res.error });
        }
      }

      if (onSelect && parsed.length === 1) {
        onSelect({
          name: parsed[0].name,
          phone: parsed[0].phone || '',
          email: parsed[0].email || '',
        });
        setOpen(false);
      }
    } catch {
      // User dismissed or browser denied contact access
    } finally {
      setBusyAction(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setNotice({
        type: 'err',
        text: t('Faili ni kubwa mno (mwisho 5MB).', 'File is too large (max 5MB).'),
      });
      return;
    }
    setBusyAction('FILE');
    setNotice(null);
    try {
      const text = await file.text();
      const lowerName = file.name.toLowerCase();
      const isVcf =
        lowerName.endsWith('.vcf') ||
        lowerName.endsWith('.vcard') ||
        /BEGIN:VCARD/i.test(text);
      const parsed = isVcf ? parseVcfText(text) : parseCsvText(text);
      const res = await uploadContactsBatches(parsed);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.error || t('Imeshindikana kusoma faili.', 'Failed to parse file.') });
        return;
      }
      setNotice({
        type: 'ok',
        text: t(
          `Contacts ${res.saved} zimeingizwa kutoka ${file.name}. Sasa timu nzima inaweza kuzichagua.`,
          `Imported ${res.saved} contacts from ${file.name}. Your team can now pick them.`
        ),
      });
      await fetchContacts(query);
    } catch {
      setNotice({
        type: 'err',
        text: t('Imeshindikana kusoma faili hili.', 'Could not read this file.'),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = newPhone.trim();
    const cleanEmail = newEmail.trim().toLowerCase();
    const cleanName = newName.trim() || cleanPhone || cleanEmail;
    if (!cleanPhone && !cleanEmail) {
      setNotice({
        type: 'err',
        text: t('Weka namba ya simu au email.', 'Enter a phone number or email.'),
      });
      return;
    }
    setBusyAction('ADD');
    setNotice(null);
    try {
      const res = await uploadContactsBatches([
        {
          name: cleanName,
          phone: cleanPhone || null,
          email: cleanEmail || null,
          source: 'MANUAL',
        },
      ]);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.error || t('Imeshindikana kuhifadhi.', 'Failed to save.') });
        return;
      }
      setNewName('');
      setNewPhone('');
      setNewEmail('');
      setShowAddForm(false);
      setNotice({
        type: 'ok',
        text: t('Contact imehifadhiwa kwenye server.', 'Contact saved to server.'),
      });
      await fetchContacts(query);
      if (onSelect && variant === 'picker') {
        onSelect({
          name: cleanName,
          phone: cleanPhone,
          email: cleanEmail,
        });
        setOpen(false);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async (item: UnifiedContactItem) => {
    setNotice(null);
    try {
      const res = await authFetch(`/api/messages/contacts/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindikana kufuta contact.', 'Failed to delete contact.'),
        });
        return;
      }
      setContacts((prev) => prev.filter((c) => c.id !== item.id));
      setSelectedIds((prev) => prev.filter((id) => id !== item.id));
      setTotalSaved((prev) => Math.max(0, prev - 1));
    } catch {
      setNotice({
        type: 'err',
        text: t('Hitilafu ya mtandao wakati wa kufuta.', 'Network error while deleting.'),
      });
    }
  };

  const handleBulkDelete = async () => {
    if (!canDelete || selectedVisibleDeletableIds.length === 0) return;
    setDeletingBulk(true);
    setNotice(null);
    try {
      const res = await authFetch('/api/messages/contacts/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedVisibleDeletableIds }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        deletedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindikana kufuta contacts.', 'Failed to delete selected contacts.'),
        });
        return;
      }
      const deletedSet = new Set(selectedVisibleDeletableIds);
      setContacts((prev) => prev.filter((c) => !deletedSet.has(c.id)));
      setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      const removed = Number(data.deletedCount ?? selectedVisibleDeletableIds.length);
      setTotalSaved((prev) => {
        const next = Math.max(0, prev - removed);
        onContactsChanged?.(next);
        return next;
      });
      setConfirmBulkDelete(false);
      setNotice({
        type: 'ok',
        text: t(`Contacts ${removed} zimefutwa.`, `Deleted ${removed} contact(s).`),
      });
    } catch {
      setNotice({
        type: 'err',
        text: t('Hitilafu ya mtandao wakati wa kufuta.', 'Network error while deleting.'),
      });
    } finally {
      setDeletingBulk(false);
    }
  };

  const sourceBadge = (src: ContactSourceKind) => {
    switch (src) {
      case 'CUSTOMER':
        return { label: t('Mteja POS', 'POS Customer'), cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
      case 'STAFF':
        return { label: t('Staff', 'Staff'), cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' };
      case 'IMPORTED_VCF':
      case 'IMPORTED_CSV':
        return { label: t('Google / Faili', 'Google / File'), cls: 'bg-blue-50 text-blue-800 border-blue-200' };
      case 'PHONE_PICKER':
        return { label: t('Simu', 'Phone'), cls: 'bg-amber-50 text-amber-900 border-amber-200' };
      case 'RECEIPT_HISTORY':
        return { label: t('Risiti', 'Receipt'), cls: 'bg-slate-100 text-slate-700 border-slate-200' };
      default:
        return { label: t('Iliyohifadhiwa', 'Saved'), cls: 'bg-slate-50 text-slate-700 border-slate-200' };
    }
  };

  const visibleContacts = useMemo(() => {
    if (preferredChannel === 'PHONE') {
      return [...contacts].sort((a, b) => Number(Boolean(b.phone)) - Number(Boolean(a.phone)));
    }
    if (preferredChannel === 'EMAIL') {
      return [...contacts].sort((a, b) => Number(Boolean(b.email)) - Number(Boolean(a.email)));
    }
    return contacts;
  }, [contacts, preferredChannel]);

  const deletableVisibleIds = useMemo(
    () => (canDelete ? visibleContacts.filter((c) => c.deletable).map((c) => c.id) : []),
    [canDelete, visibleContacts]
  );
  const selectedVisibleDeletableIds = useMemo(() => {
    const allowed = new Set(deletableVisibleIds);
    return selectedIds.filter((id) => allowed.has(id));
  }, [deletableVisibleIds, selectedIds]);
  const allDeletableSelected =
    deletableVisibleIds.length > 0 && selectedVisibleDeletableIds.length === deletableVisibleIds.length;

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setNotice(null);
          setOpen(true);
        }}
        className={
          className ||
          'min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-royal-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0'
        }
      >
        <BookUser className="w-3.5 h-3.5 text-amber-600" />
        <span>{label || t('Chagua Contact', 'Pick Contact')}</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50">
              <div className="min-w-0">
                <h3 className="font-display text-sm sm:text-base font-bold text-royal-950 flex items-center gap-2">
                  <BookUser className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    {variant === 'manage'
                      ? t('Contacts za Mfumo & Google/Simu', 'System & Google/Phone Contacts')
                      : t('Chagua Namba / Email ya Mteja', 'Pick Customer Phone / Email')}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {t(
                    `Contacts ${totalSaved} zimehifadhiwa + wateja wa POS, staff na risiti za zamani.`,
                    `${totalSaved} saved contacts + POS customers, staff, and past receipts.`
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 inline-flex items-center justify-center text-slate-600 cursor-pointer shrink-0"
                aria-label={t('Funga', 'Close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Action bar: search + import buttons */}
            <div className="p-4 border-b border-slate-100 space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('Tafuta jina, namba ya simu au email...', 'Search name, phone, or email...')}
                  className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-royal-900/20"
                />
              </div>

              {canImport && (
                <div className="flex flex-wrap items-center gap-2">
                  {supportsPhonePicker && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handlePickFromPhone()}
                      className="min-h-[36px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-royal-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {busyAction === 'PHONE' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Smartphone className="w-3.5 h-3.5" />
                      )}
                      <span>{t('Chukua Kutoka Simu', 'Pick from Phone')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[36px] px-3 rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {busyAction === 'FILE' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    <span>{t('Ingiza .vcf / .csv (Google)', 'Import .vcf / .csv (Google)')}</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".vcf,.vcard,.csv,text/vcard,text/csv"
                    className="hidden"
                    onChange={(e) => void handleFileChange(e)}
                  />

                  <button
                    type="button"
                    onClick={() => setShowAddForm((prev) => !prev)}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-royal-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{t('Ongeza Mpya', 'Add New')}</span>
                  </button>
                </div>
              )}

              {canImport && (
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {t(
                    'Kidokezo: Ili kuleta contacts kutoka Google (melikisedeckmarco@gmail.com au avalonpossystem@gmail.com), fungua contacts.google.com → Export → chagua vCard (.vcf) au CSV kisha pakia hapa mara moja.',
                    'Tip: To import from Google (melikisedeckmarco@gmail.com or avalonpossystem@gmail.com), open contacts.google.com → Export → choose vCard (.vcf) or CSV, then upload once here.'
                  )}
                </p>
              )}

              {showAddForm && canImport && (
                <form
                  onSubmit={(e) => void handleQuickAdd(e)}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder={t('Jina la mteja', 'Customer name')}
                      className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <input
                      type="tel"
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                      placeholder="07XX / 06XX"
                      className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                    />
                    <input
                      type="email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder={t('Email (hiari)', 'Email (optional)')}
                      className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddForm(false)}
                      className="px-3 py-1.5 rounded-lg text-xs text-slate-600 hover:bg-slate-200/70 cursor-pointer"
                    >
                      {t('Ghairi', 'Cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={busyAction === 'ADD'}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t('Hifadhi Contact', 'Save Contact')}</span>
                    </button>
                  </div>
                </form>
              )}

              {notice && (
                <div
                  className={`px-3 py-2 rounded-lg text-xs font-medium border ${
                    notice.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {notice.text}
                </div>
              )}
              {canDelete && deletableVisibleIds.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 font-bold text-royal-950 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={allDeletableSelected}
                      onChange={() => {
                        setConfirmBulkDelete(false);
                        setSelectedIds(allDeletableSelected ? [] : deletableVisibleIds);
                      }}
                      className="w-4 h-4 accent-royal-900 rounded cursor-pointer"
                    />
                    <span>
                      {allDeletableSelected
                        ? t(`Ondoa Alama (${deletableVisibleIds.length})`, `Unmark (${deletableVisibleIds.length})`)
                        : t(`Mark Zilizohifadhiwa (${deletableVisibleIds.length})`, `Mark Saved (${deletableVisibleIds.length})`)}
                    </span>
                  </label>
                  {selectedVisibleDeletableIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {confirmBulkDelete ? (
                        <>
                          <button
                            type="button"
                            disabled={deletingBulk}
                            onClick={() => void handleBulkDelete()}
                            className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            {deletingBulk
                              ? t('Inafuta...', 'Deleting...')
                              : t(`Thibitisha Futa (${selectedVisibleDeletableIds.length})`, `Confirm Delete (${selectedVisibleDeletableIds.length})`)}
                          </button>
                          <button
                            type="button"
                            disabled={deletingBulk}
                            onClick={() => setConfirmBulkDelete(false)}
                            className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold cursor-pointer"
                          >
                            {t('Ghairi', 'Cancel')}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setSelectedIds([])}
                            className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold cursor-pointer"
                          >
                            {t('Ondoa', 'Clear')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmBulkDelete(true)}
                            className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>
                              {t(`Futa (${selectedVisibleDeletableIds.length})`, `Delete (${selectedVisibleDeletableIds.length})`)}
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Contact list */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {loading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{t('Inapakia contacts...', 'Loading contacts...')}</span>
                </div>
              ) : visibleContacts.length === 0 ? (
                <div className="py-10 px-6 text-center text-xs text-slate-500 space-y-1">
                  <p className="font-semibold text-slate-700">
                    {t('Hakuna contact iliyopatikana.', 'No contacts found.')}
                  </p>
                  <p>
                    {t(
                      'Pakia faili la .vcf/.csv kutoka Google Contacts au ongeza namba mpya juu.',
                      'Import a .vcf/.csv file from Google Contacts or add a new contact above.'
                    )}
                  </p>
                </div>
              ) : (
                visibleContacts.map((item) => {
                  const badge = sourceBadge(item.source);
                  const isContactSelected = selectedVisibleDeletableIds.includes(item.id);
                  const rowContent = (
                    <>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-xs text-royal-950 truncate">
                            {item.name}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                          {item.phone && (
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Phone className="w-3 h-3 text-slate-400" />
                              {item.phone}
                            </span>
                          )}
                          {item.email && (
                            <span className="inline-flex items-center gap-1 truncate">
                              <Mail className="w-3 h-3 text-slate-400" />
                              {item.email}
                            </span>
                          )}
                        </div>
                      </div>
                    </>
                  );

                  return (
                    <div
                      key={item.id}
                      className={`flex items-center gap-2 px-4 py-2.5 transition-colors ${
                        isContactSelected ? 'bg-amber-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      {item.deletable && canDelete && (
                        <input
                          type="checkbox"
                          aria-label={`Mark ${item.name}`}
                          checked={isContactSelected}
                          onChange={() =>
                            setSelectedIds((prev) =>
                              prev.includes(item.id)
                                ? prev.filter((x) => x !== item.id)
                                : [...prev, item.id]
                            )
                          }
                          className="w-4 h-4 accent-royal-900 rounded cursor-pointer shrink-0"
                        />
                      )}
                      {onSelect ? (
                        <button
                          type="button"
                          onClick={() => {
                            onSelect({
                              name: item.name,
                              phone: item.phone || '',
                              email: item.email || '',
                            });
                            setOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer"
                        >
                          {rowContent}
                        </button>
                      ) : (
                        <div className="flex-1 min-w-0 flex items-center gap-2">{rowContent}</div>
                      )}

                      {item.deletable && canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(item)}
                          title={t('Futa contact', 'Delete contact')}
                          className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 inline-flex items-center justify-center cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
