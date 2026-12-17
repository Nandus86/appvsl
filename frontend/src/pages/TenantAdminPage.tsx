import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, setToken } from '../lib/api';
import { ic } from '../lib/icons';
import type {
  BookingRecord,
  CustomerFieldsConfig,
  CustomerProfile,
  FinancialTx,
  LoyaltyConfig,
  StaffAccount,
  Tenant,
  User,
} from '../lib/types';
import { fmtDate, fmtDur, money, waUrl } from '../lib/utils';

interface SummaryData {
  kpis: {
    total_bookings: number;
    today_count: number;
    confirmed_count: number;
    pending_count: number;
    done_count: number;
    canceled_count: number;
    paid_count: number;
    revenue_received: number;
    revenue_expected: number;
    ticket_avg: number;
    extra_inflows?: number;
    total_outflows?: number;
    net_profit?: number;
    commissions_pending?: number;
    commissions_paid?: number;
  };
  by_payment: Array<{ method: string; count: number; received: number; expected: number }>;
  by_pro: Array<{
    pro_id: string;
    pro_name: string;
    staff_id?: string | null;
    count: number;
    received: number;
    expected: number;
    commission_pending?: number;
    commission_paid?: number;
    commission_total?: number;
  }>;
  by_service: Array<{ name: string; count: number; revenue: number }>;
  customers: Array<{ name: string; phone: string; visits: number; total_spent: number; last_date: string; last_service: string }>;
}

const isoOffset = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const monthRange = () => {
  const d = new Date();
  const start = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const end = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
  return [start, end] as const;
};

const PM_LABELS: Record<string, string> = {
  local: 'No local',
  pix: 'Pix',
  card: 'Cartão',
  dinheiro: 'Dinheiro',
  whatsapp: 'WhatsApp',
};

const FIELD_LABELS: Array<{ key: keyof CustomerFieldsConfig['fields']; label: string }> = [
  { key: 'birth_date', label: 'Data de nascimento' },
  { key: 'cpf', label: 'CPF' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'address', label: 'Endereço' },
  { key: 'referral_source', label: 'Como conheceu' },
  { key: 'preferences', label: 'Preferências de atendimento' },
  { key: 'allergies', label: 'Alergias / restrições' },
];

const DEFAULT_CUST_FIELDS: CustomerFieldsConfig = {
  askInApp: false,
  fields: {
    birth_date: true,
    cpf: false,
    instagram: true,
    address: false,
    referral_source: true,
    preferences: true,
    allergies: true,
  },
  customQuestions: [],
};

function Ic({ name, size = 16 }: { name: string; size?: number }) {
  return <span style={{ display: 'inline-grid', placeItems: 'center' }} dangerouslySetInnerHTML={{ __html: ic(name, size) }} />;
}

export function TenantAdminPage({
  user,
  tenant,
  staff,
  onLogout,
}: {
  user: User;
  tenant: Tenant;
  staff?: StaffAccount | null;
  onLogout: () => void;
}) {
  const nav = useNavigate();
  const isStaff = user.role === 'staff';
  const cfg = tenant.draft_config || ({} as Tenant['draft_config']);
  const services = cfg.services || [];
  const team = cfg.team || [];
  const brandColor = cfg.color || '#6c5ce7';
  const liveUrl = `${window.location.origin}/${tenant.slug}`;

  const [tab, setTab] = useState<'entries' | 'finance' | 'team' | 'customers'>('entries');
  const [period, setPeriod] = useState<'today' | 'tomorrow' | 'week' | 'month' | 'all' | 'custom'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState('Todos');
  const [payFilter, setPayFilter] = useState('Todos');
  const [proFilter, setProFilter] = useState('all');
  const [txTypeFilter, setTxTypeFilter] = useState<'all' | 'entrada' | 'saida'>('all');
  const [search, setSearch] = useState('');

  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [staffList, setStaffList] = useState<StaffAccount[]>([]);
  const [transactions, setTransactions] = useState<FinancialTx[]>([]);
  const [regCustomers, setRegCustomers] = useState<CustomerProfile[]>([]);
  const [loyalty, setLoyalty] = useState<LoyaltyConfig>({
    enabled: cfg.loyalty?.enabled !== false,
    stampsNeeded: cfg.loyalty?.stampsNeeded || 5,
    rewardTitle: cfg.loyalty?.rewardTitle || '50% OFF no próximo serviço',
    rewardPct: cfg.loyalty?.rewardPct || 50,
  });
  const [custFields, setCustFields] = useState<CustomerFieldsConfig>(DEFAULT_CUST_FIELDS);
  const [newQuestion, setNewQuestion] = useState('');
  const [loySaving, setLoySaving] = useState(false);
  const [fieldsSaving, setFieldsSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');

  const [newOpen, setNewOpen] = useState(false);
  const [newForm, setNewForm] = useState({
    customer_name: '',
    customer_phone: '',
    booking_date: isoOffset(0),
    booking_time: '10:00',
    pro_id: team[0]?.id || 'any',
    staff_id: '',
    commission_pct: '',
    service_ids: services[0] ? [services[0].id] : [] as string[],
    custom_service: '',
    total: services[0] ? String(services[0].price || 0) : '0',
    totalTouched: false,
    channel: 'Balcão',
    payment_method: 'pix',
    payment_status: 'Pendente' as 'Pendente' | 'Pago',
    status: 'Confirmado',
    note: '',
  });

  const [editBk, setEditBk] = useState<BookingRecord | null>(null);
  const [editForm, setEditForm] = useState({
    booking_date: '',
    booking_time: '',
    pro_id: 'any',
    staff_id: '',
    total: 0,
    commission_pct: 0,
    commission_status: 'Pendente' as 'Pendente' | 'Pago' | 'Isento',
    payment_method: 'local',
    payment_status: 'Pendente' as 'Pendente' | 'Pago',
    status: 'Confirmado',
    note: '',
  });

  const [finOpen, setFinOpen] = useState(false);
  const [finForm, setFinForm] = useState({
    tx_type: 'saida' as 'entrada' | 'saida',
    category: 'Insumos / Produtos',
    description: '',
    amount: '',
    payment_method: 'pix',
    status: 'Pago' as 'Pago' | 'Pendente',
    tx_date: isoOffset(0),
    staff_id: '',
  });

  const [staffModal, setStaffModal] = useState<{ open: boolean; editing: StaffAccount | null }>({ open: false, editing: null });
  const [staffForm, setStaffForm] = useState({
    name: '',
    role_title: 'Profissional',
    phone: '',
    email: '',
    color: brandColor,
    commission_pct: '40',
    is_active: true,
    notes: '',
    create_login: false,
    password: '',
  });

  const [settleTarget, setSettleTarget] = useState<StaffAccount | null>(null);
  const [settleForm, setSettleForm] = useState({ record_expense: true, payment_method: 'pix' });

  const [custModal, setCustModal] = useState<{ open: boolean; editing: CustomerProfile | null }>({ open: false, editing: null });
  const [custForm, setCustForm] = useState({
    name: '',
    phone: '',
    email: '',
    password: '',
    birth_date: '',
    cpf: '',
    instagram: '',
    address: '',
    referral_source: '',
    preferences: '',
    allergies: '',
    notes: '',
    extra_answers: {} as Record<string, string>,
    profile_requested: false,
    profile_completed: false,
    is_active: true,
  });

  const flash = (m: string) => {
    setToast(m);
    setTimeout(() => setToast((c) => (c === m ? '' : c)), 2800);
  };

  const applyPeriod = (p: typeof period) => {
    setPeriod(p);
    if (p === 'today') { const t = isoOffset(0); setDateFrom(t); setDateTo(t); }
    else if (p === 'tomorrow') { const t = isoOffset(1); setDateFrom(t); setDateTo(t); }
    else if (p === 'week') { setDateFrom(isoOffset(0)); setDateTo(isoOffset(6)); }
    else if (p === 'month') { const [s, e] = monthRange(); setDateFrom(s); setDateTo(e); }
    else if (p === 'all') { setDateFrom(''); setDateTo(''); }
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      if (statusFilter !== 'Todos') qs.set('status', statusFilter);
      if (payFilter !== 'Todos') qs.set('payment_status', payFilter);
      if (proFilter !== 'all') qs.set('pro_id', proFilter);
      if (search.trim()) qs.set('q', search.trim());

      const sumQs = new URLSearchParams();
      if (dateFrom) sumQs.set('date_from', dateFrom);
      if (dateTo) sumQs.set('date_to', dateTo);

      if (isStaff) {
        const [bks, sum] = await Promise.all([
          api<BookingRecord[]>(`/api/v1/me/bookings?${qs.toString()}`),
          api<SummaryData>(`/api/v1/me/summary?${sumQs.toString()}`),
        ]);
        setBookings(bks);
        setSummary(sum);
      } else {
        const finQs = new URLSearchParams(sumQs);
        if (txTypeFilter !== 'all') finQs.set('tx_type', txTypeFilter);

        const [bks, sum, custRes, stList, finList] = await Promise.all([
          api<BookingRecord[]>(`/api/v1/me/bookings?${qs.toString()}`),
          api<SummaryData>(`/api/v1/me/summary?${sumQs.toString()}`),
          api<{ loyalty: LoyaltyConfig; customer_fields?: CustomerFieldsConfig; customers: CustomerProfile[] }>('/api/v1/me/customers'),
          api<StaffAccount[]>(`/api/v1/me/staff?${sumQs.toString()}`),
          api<FinancialTx[]>(`/api/v1/me/finance?${finQs.toString()}`),
        ]);
        setBookings(bks);
        setSummary(sum);
        setRegCustomers(custRes.customers);
        setLoyalty(custRes.loyalty);
        if (custRes.customer_fields) setCustFields(custRes.customer_fields);
        setStaffList(stList);
        setTransactions(finList);
      }
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao carregar dados');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [dateFrom, dateTo, statusFilter, payFilter, proFilter, txTypeFilter]);

  const patchBooking = async (id: string, body: Record<string, any>, msg?: string) => {
    try {
      await api(`/api/v1/me/bookings/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      flash(msg || 'Entrada atualizada');
      loadData();
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao atualizar');
    }
  };

  const deleteBooking = async (b: BookingRecord) => {
    if (!window.confirm(`Remover a entrada ${b.code} de ${b.customer_name}?`)) return;
    try {
      await api(`/api/v1/me/bookings/${b.id}`, { method: 'DELETE' });
      flash('Entrada excluída');
      loadData();
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao excluir');
    }
  };

  const toggleNewService = (id: string) => {
    setNewForm((f) => {
      const nextIds = f.service_ids.includes(id) ? f.service_ids.filter((x) => x !== id) : [...f.service_ids, id];
      const autoSum = nextIds.reduce((acc, sid) => acc + +(services.find((s) => s.id === sid)?.price || 0), 0);
      return {
        ...f,
        service_ids: nextIds,
        total: f.totalTouched ? f.total : String(autoSum),
      };
    });
  };

  const submitNewEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await api<BookingRecord>('/api/v1/me/bookings', {
        method: 'POST',
        body: JSON.stringify({
          customer_name: newForm.customer_name,
          customer_phone: newForm.customer_phone,
          booking_date: newForm.booking_date,
          booking_time: newForm.booking_time,
          pro_id: newForm.pro_id,
          staff_id: newForm.staff_id || null,
          commission_pct: newForm.commission_pct !== '' ? +newForm.commission_pct : null,
          service_ids: newForm.service_ids,
          custom_service: newForm.custom_service,
          total: +newForm.total || 0,
          channel: newForm.channel,
          payment_method: newForm.payment_method,
          payment_status: newForm.payment_status,
          status: newForm.status,
          note: newForm.note,
        }),
      });
      setNewOpen(false);
      setNewForm((f) => ({ ...f, customer_name: '', customer_phone: '', custom_service: '', note: '', totalTouched: false }));
      flash(`Entrada ${created.code} registrada`);
      loadData();
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao registrar entrada');
    }
  };

  const submitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editBk) return;
    await patchBooking(
      editBk.id,
      {
        booking_date: editForm.booking_date,
        booking_time: editForm.booking_time,
        pro_id: editForm.pro_id,
        staff_id: editForm.staff_id || null,
        total: editForm.total,
        commission_pct: editForm.commission_pct,
        commission_status: editForm.commission_status,
        payment_method: editForm.payment_method,
        payment_status: editForm.payment_status,
        status: editForm.status,
        note: editForm.note,
      },
      `Entrada ${editBk.code} atualizada`,
    );
    setEditBk(null);
  };

  const submitFinance = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/v1/me/finance', {
        method: 'POST',
        body: JSON.stringify({
          tx_type: finForm.tx_type,
          category: finForm.category || (finForm.tx_type === 'entrada' ? 'Receita avulsa' : 'Despesa'),
          description: finForm.description,
          amount: +finForm.amount || 0,
          payment_method: finForm.payment_method,
          status: finForm.status,
          tx_date: finForm.tx_date,
          staff_id: finForm.staff_id || null,
        }),
      });
      setFinOpen(false);
      setFinForm((f) => ({ ...f, description: '', amount: '', staff_id: '' }));
      flash('Lançamento financeiro registrado');
      loadData();
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao registrar lançamento');
    }
  };

  const openCreateStaff = () => {
    setStaffModal({ open: true, editing: null });
    setStaffForm({
      name: '',
      role_title: 'Profissional',
      phone: '',
      email: '',
      color: brandColor,
      commission_pct: '40',
      is_active: true,
      notes: '',
      create_login: false,
      password: '',
    });
  };

  const openEditStaff = (s: StaffAccount) => {
    setStaffModal({ open: true, editing: s });
    setStaffForm({
      name: s.name,
      role_title: s.role_title || 'Profissional',
      phone: s.phone || '',
      email: s.email || '',
      color: s.color || brandColor,
      commission_pct: String(s.commission_pct ?? 40),
      is_active: s.is_active !== false,
      notes: s.notes || '',
      create_login: Boolean(s.has_login),
      password: '',
    });
  };

  const submitStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (staffModal.editing) {
        const body: Record<string, any> = {
          name: staffForm.name,
          role_title: staffForm.role_title,
          phone: staffForm.phone,
          email: staffForm.email,
          color: staffForm.color,
          commission_pct: +staffForm.commission_pct || 0,
          is_active: staffForm.is_active,
          notes: staffForm.notes,
        };
        if (staffForm.create_login && !staffModal.editing.has_login) {
          body.create_login = true;
          body.new_password = staffForm.password;
        } else if (staffForm.password.trim()) {
          body.new_password = staffForm.password;
        }
        await api(`/api/v1/me/staff/${staffModal.editing.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        flash(`${staffForm.name} atualizado`);
      } else {
        await api('/api/v1/me/staff', {
          method: 'POST',
          body: JSON.stringify({
            name: staffForm.name,
            role_title: staffForm.role_title,
            phone: staffForm.phone,
            email: staffForm.email,
            color: staffForm.color,
            commission_pct: +staffForm.commission_pct || 0,
            is_active: staffForm.is_active,
            notes: staffForm.notes,
            create_login: staffForm.create_login,
            password: staffForm.password,
          }),
        });
        flash(`${staffForm.name} adicionado à equipe`);
      }
      setStaffModal({ open: false, editing: null });
      loadData();
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao salvar funcionário');
    }
  };

  const submitSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget) return;
    try {
      const res = await api<{ settled_count: number; settled_amount: number }>(
        `/api/v1/me/staff/${settleTarget.id}/settle-commissions`,
        {
          method: 'POST',
          body: JSON.stringify({
            date_from: dateFrom,
            date_to: dateTo,
            record_expense: settleForm.record_expense,
            payment_method: settleForm.payment_method,
          }),
        },
      );
      setSettleTarget(null);
      flash(`${res.settled_count} comissão(ões) quitadas (${money(res.settled_amount)})`);
      loadData();
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao quitar comissões');
    }
  };

  const openCreateCustomer = () => {
    setCustModal({ open: true, editing: null });
    setCustForm({
      name: '',
      phone: '',
      email: '',
      password: '',
      birth_date: '',
      cpf: '',
      instagram: '',
      address: '',
      referral_source: '',
      preferences: '',
      allergies: '',
      notes: '',
      extra_answers: {},
      profile_requested: true,
      profile_completed: false,
      is_active: true,
    });
  };

  const openEditCustomer = (c: CustomerProfile) => {
    setCustModal({ open: true, editing: c });
    setCustForm({
      name: c.name,
      phone: c.phone,
      email: c.email || '',
      password: '',
      birth_date: c.birth_date || '',
      cpf: c.cpf || '',
      instagram: c.instagram || '',
      address: c.address || '',
      referral_source: c.referral_source || '',
      preferences: c.preferences || '',
      allergies: c.allergies || '',
      notes: c.notes || '',
      extra_answers: { ...(c.extra_answers || {}) },
      profile_requested: Boolean(c.profile_requested),
      profile_completed: Boolean(c.profile_completed),
      is_active: c.is_active !== false,
    });
  };

  const submitCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (custModal.editing) {
        const body: Record<string, any> = {
          name: custForm.name,
          phone: custForm.phone,
          email: custForm.email,
          birth_date: custForm.birth_date,
          cpf: custForm.cpf,
          instagram: custForm.instagram,
          address: custForm.address,
          referral_source: custForm.referral_source,
          preferences: custForm.preferences,
          allergies: custForm.allergies,
          notes: custForm.notes,
          extra_answers: custForm.extra_answers,
          profile_requested: custForm.profile_requested,
          profile_completed: custForm.profile_completed,
          is_active: custForm.is_active,
        };
        if (custForm.password.trim()) body.new_password = custForm.password;
        await api(`/api/v1/me/customers/${custModal.editing.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        flash(`Ficha de ${custForm.name} atualizada`);
      } else {
        await api('/api/v1/me/customers', {
          method: 'POST',
          body: JSON.stringify({
            name: custForm.name,
            phone: custForm.phone,
            email: custForm.email,
            password: custForm.password,
            birth_date: custForm.birth_date,
            cpf: custForm.cpf,
            instagram: custForm.instagram,
            address: custForm.address,
            referral_source: custForm.referral_source,
            preferences: custForm.preferences,
            allergies: custForm.allergies,
            notes: custForm.notes,
            extra_answers: custForm.extra_answers,
            profile_requested: custForm.profile_requested,
          }),
        });
        flash(`Cliente ${custForm.name} cadastrado`);
      }
      setCustModal({ open: false, editing: null });
      loadData();
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao salvar cliente');
    }
  };

  const exportCsv = () => {
    const header = [
      'Codigo',
      'Data',
      'Hora',
      'Cliente',
      'Telefone',
      'Servicos',
      'Profissional',
      'Canal',
      'Status',
      'Pagamento',
      'Status Pagamento',
      'Valor',
      'Comissao %',
      'Comissao R$',
      'Status Comissao',
    ];
    const rows = bookings.map((b) => [
      b.code,
      b.booking_date,
      b.booking_time,
      b.customer_name,
      b.customer_phone || '',
      b.services_text,
      b.pro_name,
      b.channel,
      b.status,
      PM_LABELS[b.payment_method || 'local'] || b.payment_method || '',
      b.payment_status || 'Pendente',
      String(b.total || 0).replace('.', ','),
      String(b.commission_pct || 0).replace('.', ','),
      String(b.commission_amount || 0).replace('.', ','),
      b.commission_status || 'Pendente',
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `financeiro-${tenant.slug}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredCustomers = useMemo(() => {
    const list = summary?.customers || [];
    if (!search.trim()) return list;
    const ql = search.trim().toLowerCase();
    return list.filter((c) => c.name.toLowerCase().includes(ql) || c.phone.toLowerCase().includes(ql));
  }, [summary, search]);

  const customQuestionKeys = useMemo(() => {
    const set = new Set(custFields.customQuestions || []);
    Object.keys(custForm.extra_answers || {}).forEach((k) => set.add(k));
    return Array.from(set);
  }, [custFields.customQuestions, custForm.extra_answers]);

  const stCls = (s: string) => (s === 'Confirmado' || s === 'Concluído' ? 'ok' : s === 'Pendente' ? 'wa' : 'no');
  const statusPill =
    tenant.status === 'active' ? <span className="tag ok">Ativa</span> : tenant.status === 'blocked' ? <span className="tag no">Bloqueada</span> : <span className="tag wa">Pendente</span>;

  return (
    <div className="adm">
      <header className="admtop">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 14,
              background: brandColor,
              color: '#fff',
              display: 'grid',
              placeItems: 'center',
              font: "600 24px 'Fraunces',serif",
              flex: 'none',
            }}
          >
            {(tenant.name || 'A').trim().charAt(0).toUpperCase()}
          </div>
          <div>
            <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {tenant.name} {statusPill}
              {isStaff ? <span className="tag ch">Profissional: {staff?.name || user.name}</span> : null}
            </h1>
            <p className="sub" style={{ margin: 0 }}>
              {isStaff
                ? `Agenda e comissões individuais (${staff?.commission_pct ?? 0}% por atendimento)`
                : 'Painel administrativo · Financeiro, direcionamento, equipe e CRM'}
              {' · '}
              <a href={liveUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--acct)', fontWeight: 600 }}>
                /{tenant.slug}
              </a>
              {!isStaff ? (
                <>
                  {' · '}
                  <button
                    style={{ border: 0, background: 'none', color: 'var(--acct)', fontWeight: 600, padding: 0 }}
                    onClick={() => { navigator.clipboard?.writeText(liveUrl); flash('Link público copiado'); }}
                  >
                    Copiar link
                  </button>
                </>
              ) : null}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {!isStaff ? (
            <>
              <button className="bp" onClick={() => setNewOpen(true)}>
                <Ic name="plus" size={16} /> Nova entrada
              </button>
              <Link className="btn2" to="/editor">
                <Ic name="palette" size={16} /> Editar app
              </Link>
            </>
          ) : null}
          {tenant.published && tenant.status === 'active' ? (
            <a className="btn2" href={liveUrl} target="_blank" rel="noopener noreferrer">
              <Ic name="globe" size={16} /> Abrir app
            </a>
          ) : null}
          {user.role === 'superadmin' ? <Link className="btn2" to="/admin">Super Admin</Link> : null}
          <button className="btn2" onClick={() => { setToken(null); onLogout(); nav('/login'); }}>Sair</button>
        </div>
      </header>

      {tenant.status === 'blocked' ? (
        <div className="note err" style={{ marginBottom: 16 }}>
          <b>Conta suspensa pela administração:</b> {tenant.blocked_reason || 'Entre em contato com o suporte.'}
        </div>
      ) : null}

      {!isStaff && !tenant.published ? (
        <div className="note" style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span>Seu aplicativo ainda está em rascunho. Publique no editor para clientes agendarem pela rota <b>/{tenant.slug}</b>.</span>
          <Link className="bp" to="/editor">Ir para o editor</Link>
        </div>
      ) : null}

      <div className="admbar" style={{ marginBottom: 14 }}>
        <div className="fl" style={{ margin: 0 }}>
          {([
            ['today', 'Hoje'],
            ['tomorrow', 'Amanhã'],
            ['week', 'Próx. 7 dias'],
            ['month', 'Este mês'],
            ['all', 'Todo período'],
          ] as const).map(([k, l]) => (
            <button key={k} className={period === k ? 'on' : ''} onClick={() => applyPeriod(k)}>{l}</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginLeft: 'auto', flexWrap: 'wrap' }}>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => { setPeriod('custom'); setDateFrom(e.target.value); }}
            aria-label="Data inicial"
            style={{ flex: 'none', minWidth: 145 }}
          />
          <span style={{ color: 'var(--mut)', fontSize: 13 }}>até</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => { setPeriod('custom'); setDateTo(e.target.value); }}
            aria-label="Data final"
            style={{ flex: 'none', minWidth: 145 }}
          />
        </div>
      </div>

      {summary ? (
        isStaff ? (
          <div className="admkpis">
            <div className="admkpi"><small>Meus atendimentos</small><b>{summary.kpis.total_bookings}</b></div>
            <div className="admkpi"><small>Hoje / Pendentes</small><b>{summary.kpis.today_count} / {summary.kpis.pending_count}</b></div>
            <div className="admkpi"><small>Receita gerada (Pago)</small><b>{money(summary.kpis.revenue_received)}</b></div>
            <div className="admkpi"><small>Comissão a receber</small><b>{money(summary.kpis.commissions_pending || 0)}</b></div>
            <div className="admkpi"><small>Comissão recebida</small><b>{money(summary.kpis.commissions_paid || 0)}</b></div>
          </div>
        ) : (
          <div className="admkpis">
            <div className="admkpi"><small>Entradas de agenda (Pago)</small><b>{money(summary.kpis.revenue_received)}</b></div>
            <div className="admkpi"><small>Entradas extras</small><b>{money(summary.kpis.extra_inflows || 0)}</b></div>
            <div className="admkpi"><small>Saídas / Despesas</small><b>{money(summary.kpis.total_outflows || 0)}</b></div>
            <div className="admkpi"><small>Lucro líquido</small><b>{money(summary.kpis.net_profit ?? summary.kpis.revenue_received)}</b></div>
            <div className="admkpi"><small>Comissões a pagar</small><b>{money(summary.kpis.commissions_pending || 0)}</b></div>
            <div className="admkpi"><small>Previsto / Hoje</small><b>{money(summary.kpis.revenue_expected)} · {summary.kpis.today_count} hj</b></div>
          </div>
        )
      ) : null}

      <div className="fl" style={{ marginBottom: 14 }}>
        <button className={tab === 'entries' ? 'on' : ''} onClick={() => setTab('entries')}>
          {isStaff ? `Meus Atendimentos (${bookings.length})` : `Entradas & Direcionamento (${bookings.length})`}
        </button>
        {!isStaff ? (
          <>
            <button className={tab === 'finance' ? 'on' : ''} onClick={() => setTab('finance')}>Financeiro &amp; Caixa</button>
            <button className={tab === 'team' ? 'on' : ''} onClick={() => setTab('team')}>Equipe &amp; Comissões ({staffList.length})</button>
            <button className={tab === 'customers' ? 'on' : ''} onClick={() => setTab('customers')}>
              Clientes &amp; Preferências ({regCustomers.length || summary?.customers.length || 0})
            </button>
          </>
        ) : null}
      </div>

      {tab === 'entries' ? (
        <>
          <div className="admbar">
            <input
              placeholder="Buscar por cliente, telefone, serviço ou código (#AG)…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadData()}
            />
            <button className="btn2" onClick={loadData}>Buscar</button>
            {!isStaff ? (
              <select
                value={proFilter}
                onChange={(e) => setProFilter(e.target.value)}
                style={{ border: '1px solid var(--line)', background: 'var(--panel)', borderRadius: 10, padding: '10px 12px', minHeight: 42 }}
              >
                <option value="all">Todos profissionais</option>
                <option value="any">Sem preferência</option>
                {team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            ) : null}
            <select
              value={payFilter}
              onChange={(e) => setPayFilter(e.target.value)}
              style={{ border: '1px solid var(--line)', background: 'var(--panel)', borderRadius: 10, padding: '10px 12px', minHeight: 42 }}
            >
              <option value="Todos">Pagamento: Todos</option>
              <option value="Pago">Pagos</option>
              <option value="Pendente">A receber</option>
            </select>
          </div>

          <div className="fl" style={{ marginBottom: 14 }}>
            {['Todos', 'Confirmado', 'Pendente', 'Concluído', 'Cancelado'].map((s) => (
              <button key={s} className={statusFilter === s ? 'on' : ''} onClick={() => setStatusFilter(s)}>{s}</button>
            ))}
          </div>

          {loading ? (
            <div className="empty">Carregando entradas…</div>
          ) : bookings.length ? (
            bookings.map((b) => {
              const isPaid = b.payment_status === 'Pago';
              const waHref = waUrl(
                b.customer_phone || cfg.whatsapp || '',
                `Olá, ${b.customer_name}! Sobre seu atendimento ${b.code} em ${tenant.name} no dia ${fmtDate(b.booking_date)} às ${b.booking_time} (${b.services_text}): `,
              );
              return (
                <div key={b.id} className="admcard">
                  <div>
                    <h3>
                      <span>{fmtDate(b.booking_date)} · {b.booking_time}</span>
                      <span style={{ color: 'var(--mut)', fontWeight: 500, fontSize: 14 }}>{b.code}</span>
                      <span>{b.customer_name}</span>
                      <span className={`tag ${stCls(b.status)}`}>{b.status}</span>
                      <span className={`tag ${isPaid ? 'ok' : 'wa'}`}>{isPaid ? 'Pago' : 'A receber'}</span>
                      <span className={`tag ${b.channel === 'WhatsApp' ? 'zap' : 'ch'}`}>{b.channel}</span>
                      {(b.commission_amount || 0) > 0 || (b.commission_pct || 0) > 0 ? (
                        <span className={`tag ${b.commission_status === 'Pago' ? 'ok' : 'ch'}`}>
                          Comissão: {money(b.commission_amount || 0)} ({b.commission_pct || 0}% · {b.commission_status || 'Pendente'})
                        </span>
                      ) : null}
                    </h3>
                    <p>
                      <b>{b.services_text}</b> ({fmtDur(b.duration_min)}) · {b.pro_name}
                      {' · '}{PM_LABELS[b.payment_method || 'local'] || b.payment_method}
                      {b.customer_phone ? ` · ${b.customer_phone}` : ''}
                      {b.note ? ` · Obs: ${b.note}` : ''}
                    </p>
                  </div>
                  <div className="admacts">
                    <strong style={{ fontSize: 16, marginRight: 6 }}>{money(b.total)}</strong>
                    {!isStaff && staffList.length > 0 ? (
                      <select
                        aria-label={`Direcionar atendimento ${b.code}`}
                        value={b.staff_id || ''}
                        onChange={(e) => patchBooking(b.id, { staff_id: e.target.value || '' }, 'Atendimento direcionado')}
                        style={{ border: '1px solid var(--line)', background: 'var(--panel)', borderRadius: 8, padding: '6px 8px', fontSize: 12.5 }}
                      >
                        <option value="">Direcionar: {b.pro_name || 'Sem preferência'}</option>
                        {staffList.map((s) => (
                          <option key={s.id} value={s.id}>{s.name} ({s.commission_pct}%)</option>
                        ))}
                      </select>
                    ) : null}
                    {b.status === 'Pendente' ? (
                      <button className="ok" onClick={() => patchBooking(b.id, { status: 'Confirmado' }, `${b.code} confirmado`)}>Confirmar</button>
                    ) : null}
                    {isStaff ? (
                      b.status !== 'Concluído' ? (
                        <button className="ok" onClick={() => patchBooking(b.id, { status: 'Concluído' }, `${b.code} concluído`)}>
                          Concluir atendimento
                        </button>
                      ) : null
                    ) : (
                      <>
                        {b.status !== 'Concluído' || !isPaid ? (
                          <button
                            className="ok"
                            onClick={() => patchBooking(b.id, { status: 'Concluído', payment_status: 'Pago' }, `${b.code} concluído e recebido`)}
                          >
                            Concluir &amp; Receber
                          </button>
                        ) : null}
                        <button
                          onClick={() =>
                            patchBooking(
                              b.id,
                              { payment_status: isPaid ? 'Pendente' : 'Pago' },
                              isPaid ? 'Pagamento marcado como pendente' : 'Pagamento recebido',
                            )
                          }
                        >
                          {isPaid ? 'Estornar pago' : 'Marcar pago'}
                        </button>
                        <button
                          onClick={() => {
                            setEditBk(b);
                            setEditForm({
                              booking_date: b.booking_date,
                              booking_time: b.booking_time,
                              pro_id: b.pro_id || 'any',
                              staff_id: b.staff_id || '',
                              total: b.total,
                              commission_pct: b.commission_pct || 0,
                              commission_status: (b.commission_status as 'Pendente' | 'Pago' | 'Isento') || 'Pendente',
                              payment_method: b.payment_method || 'local',
                              payment_status: (b.payment_status as 'Pendente' | 'Pago') || 'Pendente',
                              status: b.status,
                              note: b.note || '',
                            });
                          }}
                        >
                          Reagendar / Editar
                        </button>
                      </>
                    )}
                    {waHref ? (
                      <a className="bwa" href={waHref} target="_blank" rel="noopener noreferrer">
                        <Ic name="wa" size={14} /> WhatsApp
                      </a>
                    ) : null}
                    {!isStaff ? <button className="no" onClick={() => deleteBooking(b)}>Excluir</button> : null}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="empty">
              Nenhuma entrada neste filtro. {!isStaff ? <>Clique em <b>+ Nova entrada</b> ou aguarde agendamentos em <b>/{tenant.slug}</b>.</> : null}
            </div>
          )}
        </>
      ) : null}

      {!isStaff && tab === 'finance' && summary ? (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 10, flexWrap: 'wrap' }}>
            <div className="fl" style={{ margin: 0 }}>
              {([
                ['all', `Movimentações (${transactions.length})`],
                ['entrada', 'Entradas extras'],
                ['saida', 'Saídas / Despesas'],
              ] as const).map(([k, l]) => (
                <button key={k} className={txTypeFilter === k ? 'on' : ''} onClick={() => setTxTypeFilter(k)}>{l}</button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="bp" onClick={() => setFinOpen(true)}>
                <Ic name="plus" size={16} /> Lançamento financeiro
              </button>
              <button className="btn2" onClick={exportCsv}><Ic name="download" size={16} /> Exportar CSV</button>
            </div>
          </div>

          <div className="ord" style={{ marginBottom: 14 }}>
            <header>
              <b>Livro-caixa ({transactions.length} lançamento{transactions.length === 1 ? '' : 's'})</b>
              <span>
                Agenda {money(summary.kpis.revenue_received)} + Extras {money(summary.kpis.extra_inflows || 0)} - Saídas {money(summary.kpis.total_outflows || 0)} = <b>{money(summary.kpis.net_profit ?? 0)}</b>
              </span>
            </header>
            {transactions.length ? transactions.map((tx) => (
              <div key={tx.id} className="admcard" style={{ marginTop: 8 }}>
                <div>
                  <h3>
                    <span className={`tag ${tx.tx_type === 'entrada' ? 'ok' : 'no'}`}>
                      {tx.tx_type === 'entrada' ? 'Entrada' : 'Saída'}
                    </span>
                    <span>{tx.category}</span>
                    <span className={`tag ${tx.status === 'Pago' ? 'ok' : 'wa'}`}>{tx.status}</span>
                  </h3>
                  <p>
                    {fmtDate(tx.tx_date)} · {PM_LABELS[tx.payment_method] || tx.payment_method}
                    {tx.description ? ` · ${tx.description}` : ''}
                    {tx.staff_name ? ` · Funcionário: ${tx.staff_name}` : ''}
                  </p>
                </div>
                <div className="admacts">
                  <strong style={{ fontSize: 15, color: tx.tx_type === 'entrada' ? '#047857' : '#b91c1c' }}>
                    {tx.tx_type === 'entrada' ? '+' : '-'}{money(tx.amount)}
                  </strong>
                  <button
                    onClick={async () => {
                      const next = tx.status === 'Pago' ? 'Pendente' : 'Pago';
                      await api(`/api/v1/me/finance/${tx.id}`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
                      flash(`Marcado como ${next}`);
                      loadData();
                    }}
                  >
                    {tx.status === 'Pago' ? 'Marcar Pendente' : 'Marcar Pago'}
                  </button>
                  <button
                    className="no"
                    onClick={async () => {
                      if (!window.confirm('Excluir este lançamento financeiro?')) return;
                      await api(`/api/v1/me/finance/${tx.id}`, { method: 'DELETE' });
                      flash('Lançamento excluído');
                      loadData();
                    }}
                  >
                    Excluir
                  </button>
                </div>
              </div>
            )) : <p className="sub" style={{ margin: '10px 0 0' }}>Nenhum lançamento avulso neste período. Use <b>+ Lançamento financeiro</b> para registrar despesas, insumos ou receitas extras.</p>}
          </div>

          <div className="g2" style={{ gap: 14, alignItems: 'start' }}>
            <div className="ord">
              <header><b>Por forma de pagamento</b><span>Recebido / Previsto</span></header>
              {summary.by_payment.length ? summary.by_payment.map((pm) => (
                <div key={pm.method} className="sw2">
                  <span><b>{PM_LABELS[pm.method] || pm.method}</b><small>{pm.count} entradas</small></span>
                  <span style={{ textAlign: 'right' }}><b>{money(pm.received)}</b><small>{money(pm.expected)} prev.</small></span>
                </div>
              )) : <p className="sub">Sem movimentações no período.</p>}
            </div>

            <div className="ord">
              <header><b>Por profissional</b><span>Receita / Comissão</span></header>
              {summary.by_pro.length ? summary.by_pro.map((pr) => (
                <div key={pr.pro_id} className="sw2">
                  <span>
                    <b>{pr.pro_name}</b>
                    <small>{pr.count} atendimentos · Com. pend.: {money(pr.commission_pending || 0)} · Paga: {money(pr.commission_paid || 0)}</small>
                  </span>
                  <span style={{ textAlign: 'right' }}><b>{money(pr.received)}</b><small>{money(pr.expected)} prev.</small></span>
                </div>
              )) : <p className="sub">Sem atendimentos no período.</p>}
            </div>
          </div>

          <div className="ord" style={{ marginTop: 14 }}>
            <header><b>Serviços mais realizados</b><span>Total</span></header>
            {summary.by_service.length ? summary.by_service.map((sv) => (
              <div key={sv.name} className="sw2">
                <span><b>{sv.name}</b><small>{sv.count} vezes</small></span>
                <b>{money(sv.revenue)}</b>
              </div>
            )) : <p className="sub">Nenhum serviço registrado no período.</p>}
          </div>
        </div>
      ) : null}

      {!isStaff && tab === 'team' ? (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 10, flexWrap: 'wrap' }}>
            <p className="sub" style={{ margin: 0 }}>
              Cadastre profissionais, defina % de comissão padrão e libere acesso individual ao painel de agendamentos.
            </p>
            <button className="bp" onClick={openCreateStaff}>
              <Ic name="plus" size={16} /> Novo funcionário
            </button>
          </div>

          {staffList.length ? staffList.map((s) => (
            <div key={s.id} className="admcard">
              <div>
                <h3>
                  <span style={{ width: 12, height: 12, borderRadius: 99, background: s.color || brandColor, display: 'inline-block' }} />
                  <span>{s.name}</span>
                  <span className="tag ch">{s.role_title || 'Profissional'}</span>
                  <span className={`tag ${s.is_active ? 'ok' : 'no'}`}>{s.is_active ? 'Ativo' : 'Inativo'}</span>
                  <span className={`tag ${s.has_login ? 'ok' : 'wa'}`}>
                    {s.has_login ? `Acesso: ${s.email}` : 'Sem acesso painel'}
                  </span>
                </h3>
                <p>
                  Comissão padrão: <b>{s.commission_pct}%</b> · {s.bookings_count || 0} atendimento(s) · Gerado: {money(s.revenue_total || 0)}
                  {' · '}A pagar: <b>{money(s.commission_pending || 0)}</b> · Pago: {money(s.commission_paid || 0)}
                  {s.phone ? ` · ${s.phone}` : ''}
                </p>
              </div>
              <div className="admacts">
                {(s.commission_pending || 0) > 0 ? (
                  <button
                    className="ok"
                    onClick={() => {
                      setSettleTarget(s);
                      setSettleForm({ record_expense: true, payment_method: 'pix' });
                    }}
                  >
                    Quitar comissões ({money(s.commission_pending || 0)})
                  </button>
                ) : null}
                <button onClick={() => openEditStaff(s)}>Editar / Acesso</button>
                <button
                  className="no"
                  onClick={async () => {
                    if (!window.confirm(`Remover ${s.name} da equipe?`)) return;
                    try {
                      await api(`/api/v1/me/staff/${s.id}`, { method: 'DELETE' });
                      flash(`${s.name} removido`);
                      loadData();
                    } catch (ex: any) {
                      flash(ex?.message || 'Erro ao excluir');
                    }
                  }}
                >
                  Excluir
                </button>
              </div>
            </div>
          )) : <div className="empty">Nenhum profissional cadastrado na equipe ainda.</div>}
        </div>
      ) : null}

      {!isStaff && tab === 'customers' ? (
        <div>
          <div className="ord" style={{ marginBottom: 16 }}>
            <header>
              <b>Dados adicionais &amp; Preferências dos clientes</b>
              <label className="sw2" style={{ border: 0, padding: 0, minHeight: 0, gap: 8 }}>
                <span style={{ fontSize: 13 }}>{custFields.askInApp ? 'Solicitar no app automaticamente' : 'Somente sob demanda'}</span>
                <input
                  type="checkbox"
                  checked={custFields.askInApp}
                  onChange={(e) => setCustFields({ ...custFields, askInApp: e.target.checked })}
                />
              </label>
            </header>
            <p className="sub" style={{ marginTop: 8, marginBottom: 10 }}>
              O cadastro inicial do cliente continua rápido (nome, WhatsApp e senha). Escolha quais informações extras e perguntas de preferência deseja solicitar depois no app ou preencher na ficha.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              {FIELD_LABELS.map((fl) => (
                <label key={fl.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--bg)', padding: '6px 10px', borderRadius: 8, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(custFields.fields[fl.key])}
                    onChange={(e) =>
                      setCustFields({
                        ...custFields,
                        fields: { ...custFields.fields, [fl.key]: e.target.checked },
                      })
                    }
                  />
                  {fl.label}
                </label>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
              <input
                value={newQuestion}
                onChange={(e) => setNewQuestion(e.target.value)}
                placeholder="Pergunta personalizada (ex: Prefere café ou água? Estilo de corte favorito?)"
                style={{ flex: 1, minWidth: 240, border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px' }}
              />
              <button
                type="button"
                className="btn2"
                onClick={() => {
                  const q = newQuestion.trim();
                  if (!q || custFields.customQuestions.includes(q)) return;
                  setCustFields({ ...custFields, customQuestions: [...custFields.customQuestions, q] });
                  setNewQuestion('');
                }}
              >
                + Pergunta
              </button>
            </div>
            {custFields.customQuestions.length ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                {custFields.customQuestions.map((q) => (
                  <span key={q} className="tag ch" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {q}
                    <button
                      type="button"
                      style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', fontWeight: 700 }}
                      onClick={() =>
                        setCustFields({
                          ...custFields,
                          customQuestions: custFields.customQuestions.filter((x) => x !== q),
                        })
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                className="bp"
                disabled={fieldsSaving}
                onClick={async () => {
                  setFieldsSaving(true);
                  try {
                    const saved = await api<CustomerFieldsConfig>('/api/v1/me/customer-fields', {
                      method: 'PUT',
                      body: JSON.stringify(custFields),
                    });
                    setCustFields(saved);
                    flash('Formulário de preferências atualizado');
                  } catch (ex: any) {
                    flash(ex?.message || 'Erro ao salvar campos');
                  } finally {
                    setFieldsSaving(false);
                  }
                }}
              >
                {fieldsSaving ? 'Salvando…' : 'Salvar formulário de clientes'}
              </button>
            </div>
          </div>

          <div className="ord" style={{ marginBottom: 16 }}>
            <header>
              <b>Programa de Fidelidade (Cartão de Carimbos)</b>
              <label className="sw2" style={{ border: 0, padding: 0, minHeight: 0, gap: 8 }}>
                <span style={{ fontSize: 13 }}>{loyalty.enabled ? 'Ativo' : 'Desativado'}</span>
                <input type="checkbox" checked={loyalty.enabled} onChange={(e) => setLoyalty({ ...loyalty, enabled: e.target.checked })} />
              </label>
            </header>
            <div className="g3" style={{ marginTop: 10 }}>
              <label className="f" style={{ marginTop: 0 }}>
                <span>Carimbos p/ prêmio</span>
                <input type="number" min={2} max={20} value={loyalty.stampsNeeded} onChange={(e) => setLoyalty({ ...loyalty, stampsNeeded: Math.max(2, +e.target.value || 5) })} />
              </label>
              <label className="f" style={{ marginTop: 0 }}>
                <span>Desconto (%)</span>
                <input type="number" min={5} max={100} value={loyalty.rewardPct} onChange={(e) => setLoyalty({ ...loyalty, rewardPct: Math.max(5, Math.min(100, +e.target.value || 50)) })} />
              </label>
              <label className="f" style={{ marginTop: 0 }}>
                <span>Descrição do prêmio</span>
                <input value={loyalty.rewardTitle} onChange={(e) => setLoyalty({ ...loyalty, rewardTitle: e.target.value })} />
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, gap: 10, flexWrap: 'wrap' }}>
              <small style={{ color: 'var(--mut)' }}>Ao marcar um atendimento como <b>Concluído</b>, o cliente cadastrado ganha +1 carimbo automaticamente.</small>
              <button
                className="bp"
                disabled={loySaving}
                onClick={async () => {
                  setLoySaving(true);
                  try {
                    const saved = await api<LoyaltyConfig>('/api/v1/me/loyalty', { method: 'PUT', body: JSON.stringify(loyalty) });
                    setLoyalty(saved);
                    flash('Programa de fidelidade atualizado');
                  } catch (ex: any) {
                    flash(ex?.message || 'Erro ao salvar');
                  } finally {
                    setLoySaving(false);
                  }
                }}
              >
                {loySaving ? 'Salvando…' : 'Salvar fidelidade'}
              </button>
            </div>
          </div>

          <div className="admbar">
            <input placeholder="Filtrar cliente por nome ou WhatsApp…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <button className="bp" onClick={openCreateCustomer}><Ic name="plus" size={16} /> Novo cliente</button>
          </div>

          {regCustomers.length ? (
            <>
              <p className="cap" style={{ marginTop: 0 }}>Clientes com conta &amp; ficha CRM ({regCustomers.length})</p>
              {regCustomers
                .filter((c) => !search.trim() || c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.toLowerCase().includes(search.toLowerCase()))
                .map((c) => {
                  const isCustActive = c.is_active !== false;
                  const href = waUrl(
                    c.phone,
                    c.profile_requested
                      ? `Olá, ${c.name}! Aqui é da ${tenant.name}. Complete suas preferências no nosso app para personalizarmos seus atendimentos: ${liveUrl}`
                      : `Olá, ${c.name}! Aqui é da ${tenant.name}. Você está com ${c.stamps} de ${loyalty.stampsNeeded} carimbos no cartão fidelidade.`,
                  );
                  return (
                    <div key={c.id} className="admcard">
                      <div>
                        <h3>
                          {c.name}
                          <span className="tag ch">★ {c.stamps}/{loyalty.stampsNeeded}</span>
                          {c.rewards_available > 0 ? <span className="tag ok">🎁 {c.rewards_available} prêmio(s)</span> : null}
                          {c.profile_completed ? <span className="tag ok">Ficha completa</span> : null}
                          {c.profile_requested ? <span className="tag wa">Dados solicitados</span> : null}
                          {!isCustActive ? <span className="tag no">Bloqueado</span> : null}
                        </h3>
                        <p>
                          {c.phone}{c.email ? ` · ${c.email}` : ''}{c.instagram ? ` · ${c.instagram}` : ''} · {c.total_visits} visita(s)
                          {c.preferences ? ` · Pref.: ${c.preferences}` : ''}
                          {c.allergies ? ` · Alergias: ${c.allergies}` : ''}
                        </p>
                      </div>
                      <div className="admacts">
                        <button
                          className="ok"
                          onClick={async () => {
                            try {
                              await api(`/api/v1/me/customers/${c.id}/adjust`, { method: 'POST', body: JSON.stringify({ delta_stamps: 1, delta_rewards: 0 }) });
                              flash(`+1 carimbo para ${c.name}`);
                              loadData();
                            } catch (ex: any) {
                              flash(ex?.message || 'Erro');
                            }
                          }}
                        >
                          +1 Carimbo
                        </button>
                        <button onClick={() => openEditCustomer(c)}>Ficha / Editar</button>
                        <button
                          onClick={async () => {
                            await api(`/api/v1/me/customers/${c.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ profile_requested: !c.profile_requested }),
                            });
                            flash(!c.profile_requested ? `Solicitação ativada para ${c.name} no app` : 'Solicitação removida');
                            loadData();
                          }}
                        >
                          {c.profile_requested ? 'Cancelar solicitação' : 'Solicitar dados'}
                        </button>
                        <button
                          className={isCustActive ? 'no' : 'ok'}
                          onClick={async () => {
                            await api(`/api/v1/me/customers/${c.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ is_active: !isCustActive }),
                            });
                            flash(isCustActive ? `Acesso de ${c.name} bloqueado` : `Acesso de ${c.name} liberado`);
                            loadData();
                          }}
                        >
                          {isCustActive ? 'Bloquear' : 'Liberar'}
                        </button>
                        {href ? <a className="bwa" href={href} target="_blank" rel="noopener noreferrer"><Ic name="wa" size={14} /> WhatsApp</a> : null}
                      </div>
                    </div>
                  );
                })}
            </>
          ) : null}

          {filteredCustomers.length ? (
            <>
              <p className="cap">Histórico geral de atendimentos ({filteredCustomers.length})</p>
              {filteredCustomers.map((c, idx) => {
                const href = c.phone ? waUrl(c.phone, `Olá, ${c.name}! Aqui é da ${tenant.name}. `) : '';
                return (
                  <div key={idx} className="admcard">
                    <div>
                      <h3>{c.name} <span className="tag ch">{c.visits} visita{c.visits > 1 ? 's' : ''}</span></h3>
                      <p>
                        {c.phone || 'Sem telefone'} · Última visita: {fmtDate(c.last_date)} ({c.last_service})
                      </p>
                    </div>
                    <div className="admacts">
                      <strong style={{ marginRight: 6 }}>{money(c.total_spent)}</strong>
                      {href ? <a className="bwa" href={href} target="_blank" rel="noopener noreferrer"><Ic name="wa" size={14} /> Chamar</a> : null}
                    </div>
                  </div>
                );
              })}
            </>
          ) : !regCustomers.length ? (
            <div className="empty">Nenhum cliente registrado ainda.</div>
          ) : null}
        </div>
      ) : null}

      {newOpen ? (
        <div className="modalbg" onClick={() => setNewOpen(false)}>
          <form className="modal" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()} onSubmit={submitNewEntry}>
            <h3>Nova entrada / Encaixe</h3>
            <div className="g2">
              <label className="f" style={{ marginTop: 0 }}>
                <span>Cliente</span>
                <input required value={newForm.customer_name} onChange={(e) => setNewForm({ ...newForm, customer_name: e.target.value })} placeholder="Nome do cliente" />
              </label>
              <label className="f" style={{ marginTop: 0 }}>
                <span>WhatsApp</span>
                <input value={newForm.customer_phone} onChange={(e) => setNewForm({ ...newForm, customer_phone: e.target.value })} placeholder="(11) 99999-0000" />
              </label>
            </div>

            <div className="g3">
              <label className="f"><span>Data</span><input type="date" required value={newForm.booking_date} onChange={(e) => setNewForm({ ...newForm, booking_date: e.target.value })} /></label>
              <label className="f"><span>Horário</span><input type="time" required value={newForm.booking_time} onChange={(e) => setNewForm({ ...newForm, booking_time: e.target.value })} /></label>
              <label className="f">
                <span>Origem</span>
                <select value={newForm.channel} onChange={(e) => setNewForm({ ...newForm, channel: e.target.value })}>
                  <option value="Balcão">Balcão / Presencial</option>
                  <option value="WhatsApp">WhatsApp</option>
                  <option value="Telefone">Telefone</option>
                </select>
              </label>
            </div>

            <div className="g2">
              <label className="f">
                <span>Direcionar para funcionário</span>
                <select
                  value={newForm.staff_id || newForm.pro_id}
                  onChange={(e) => {
                    const v = e.target.value;
                    const found = staffList.find((s) => s.id === v);
                    if (found) {
                      setNewForm({
                        ...newForm,
                        staff_id: found.id,
                        pro_id: found.team_key || 'any',
                        commission_pct: String(found.commission_pct ?? 0),
                      });
                    } else {
                      setNewForm({ ...newForm, staff_id: '', pro_id: v, commission_pct: '' });
                    }
                  }}
                >
                  <option value="any">Sem preferência</option>
                  {staffList.length
                    ? staffList.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.commission_pct}%)</option>)
                    : team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label className="f">
                <span>Comissão (%)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={100}
                  value={newForm.commission_pct}
                  onChange={(e) => setNewForm({ ...newForm, commission_pct: e.target.value })}
                  placeholder="Auto do funcionário"
                />
              </label>
            </div>

            {services.length ? (
              <>
                <p className="cap">Serviços do catálogo</p>
                <div className="card" style={{ maxHeight: 150, overflowY: 'auto' }}>
                  {services.map((s) => (
                    <label key={s.id} className="sw2" style={{ minHeight: 40, padding: '6px 0' }}>
                      <span>{s.name} <small style={{ display: 'inline' }}>· {money(s.price)}</small></span>
                      <input type="checkbox" checked={newForm.service_ids.includes(s.id)} onChange={() => toggleNewService(s.id)} />
                    </label>
                  ))}
                </div>
              </>
            ) : null}

            <div className="g2">
              <label className="f"><span>Serviço avulso (opcional)</span><input value={newForm.custom_service} onChange={(e) => setNewForm({ ...newForm, custom_service: e.target.value })} placeholder="Ex: Barboterapia" /></label>
              <label className="f"><span>Valor total (R$)</span><input type="number" step="0.01" value={newForm.total} onChange={(e) => setNewForm({ ...newForm, total: e.target.value, totalTouched: true })} /></label>
            </div>

            <div className="g2">
              <label className="f">
                <span>Forma de pagamento</span>
                <select value={newForm.payment_method} onChange={(e) => setNewForm({ ...newForm, payment_method: e.target.value })}>
                  <option value="pix">Pix</option>
                  <option value="card">Cartão</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="local">No local</option>
                </select>
              </label>
              <label className="f">
                <span>Status</span>
                <select value={newForm.status} onChange={(e) => setNewForm({ ...newForm, status: e.target.value })}>
                  <option value="Confirmado">Confirmado</option>
                  <option value="Concluído">Concluído</option>
                  <option value="Pendente">Pendente</option>
                </select>
              </label>
            </div>

            <div className="card mt">
              <label className="sw2">
                <span>Pagamento já recebido (Pago)<small>Entra direto no caixa recebido</small></span>
                <input
                  type="checkbox"
                  checked={newForm.payment_status === 'Pago'}
                  onChange={(e) => setNewForm({ ...newForm, payment_status: e.target.checked ? 'Pago' : 'Pendente' })}
                />
              </label>
            </div>

            <label className="f"><span>Observação</span><input value={newForm.note} onChange={(e) => setNewForm({ ...newForm, note: e.target.value })} placeholder="Opcional" /></label>

            <div className="row mt">
              <button type="button" className="btn2" onClick={() => setNewOpen(false)}>Cancelar</button>
              <button className="bp">Registrar entrada</button>
            </div>
          </form>
        </div>
      ) : null}

      {editBk ? (
        <div className="modalbg" onClick={() => setEditBk(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submitEdit}>
            <h3>Editar {editBk.code} · {editBk.customer_name}</h3>
            <div className="g2">
              <label className="f"><span>Data</span><input type="date" required value={editForm.booking_date} onChange={(e) => setEditForm({ ...editForm, booking_date: e.target.value })} /></label>
              <label className="f"><span>Horário</span><input type="time" required value={editForm.booking_time} onChange={(e) => setEditForm({ ...editForm, booking_time: e.target.value })} /></label>
            </div>
            <label className="f">
              <span>Direcionar para funcionário</span>
              <select
                value={editForm.staff_id || editForm.pro_id}
                onChange={(e) => {
                  const v = e.target.value;
                  const found = staffList.find((s) => s.id === v);
                  if (found) {
                    setEditForm({
                      ...editForm,
                      staff_id: found.id,
                      pro_id: found.team_key || 'any',
                      commission_pct: found.commission_pct ?? editForm.commission_pct,
                    });
                  } else {
                    setEditForm({ ...editForm, staff_id: '', pro_id: v });
                  }
                }}
              >
                <option value="any">Sem preferência</option>
                {staffList.length
                  ? staffList.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.commission_pct}%)</option>)
                  : team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <div className="g2">
              <label className="f"><span>Valor (R$)</span><input type="number" step="0.01" value={editForm.total} onChange={(e) => setEditForm({ ...editForm, total: +e.target.value || 0 })} /></label>
              <label className="f">
                <span>Status</span>
                <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}>
                  <option value="Confirmado">Confirmado</option>
                  <option value="Pendente">Pendente</option>
                  <option value="Concluído">Concluído</option>
                  <option value="Cancelado">Cancelado</option>
                </select>
              </label>
            </div>
            <div className="g2">
              <label className="f">
                <span>Comissão (%)</span>
                <input type="number" step="0.5" min={0} max={100} value={editForm.commission_pct} onChange={(e) => setEditForm({ ...editForm, commission_pct: +e.target.value || 0 })} />
              </label>
              <label className="f">
                <span>Status comissão</span>
                <select value={editForm.commission_status} onChange={(e) => setEditForm({ ...editForm, commission_status: e.target.value as 'Pendente' | 'Pago' | 'Isento' })}>
                  <option value="Pendente">Pendente</option>
                  <option value="Pago">Pago</option>
                  <option value="Isento">Isento</option>
                </select>
              </label>
            </div>
            <div className="g2">
              <label className="f">
                <span>Pagamento</span>
                <select value={editForm.payment_method} onChange={(e) => setEditForm({ ...editForm, payment_method: e.target.value })}>
                  <option value="local">No local</option>
                  <option value="pix">Pix</option>
                  <option value="card">Cartão</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="whatsapp">WhatsApp</option>
                </select>
              </label>
              <label className="f">
                <span>Situação pagamento</span>
                <select value={editForm.payment_status} onChange={(e) => setEditForm({ ...editForm, payment_status: e.target.value as 'Pendente' | 'Pago' })}>
                  <option value="Pendente">A receber</option>
                  <option value="Pago">Pago</option>
                </select>
              </label>
            </div>
            <label className="f"><span>Observação</span><input value={editForm.note} onChange={(e) => setEditForm({ ...editForm, note: e.target.value })} /></label>
            <div className="row mt">
              <button type="button" className="btn2" onClick={() => setEditBk(null)}>Cancelar</button>
              <button className="bp">Salvar alterações</button>
            </div>
          </form>
        </div>
      ) : null}

      {finOpen ? (
        <div className="modalbg" onClick={() => setFinOpen(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submitFinance}>
            <h3>Novo lançamento financeiro</h3>
            <div className="g2">
              <label className="f" style={{ marginTop: 0 }}>
                <span>Tipo</span>
                <select
                  value={finForm.tx_type}
                  onChange={(e) => {
                    const t = e.target.value as 'entrada' | 'saida';
                    setFinForm({
                      ...finForm,
                      tx_type: t,
                      category: t === 'entrada' ? 'Venda de produto' : 'Insumos / Produtos',
                    });
                  }}
                >
                  <option value="saida">Saída / Despesa</option>
                  <option value="entrada">Entrada extra</option>
                </select>
              </label>
              <label className="f" style={{ marginTop: 0 }}>
                <span>Data</span>
                <input type="date" required value={finForm.tx_date} onChange={(e) => setFinForm({ ...finForm, tx_date: e.target.value })} />
              </label>
            </div>
            <div className="g2">
              <label className="f">
                <span>Categoria</span>
                <input required value={finForm.category} onChange={(e) => setFinForm({ ...finForm, category: e.target.value })} placeholder="Ex: Aluguel, Produtos, Venda..." />
              </label>
              <label className="f">
                <span>Valor (R$)</span>
                <input required type="number" step="0.01" min={0.01} value={finForm.amount} onChange={(e) => setFinForm({ ...finForm, amount: e.target.value })} placeholder="0,00" />
              </label>
            </div>
            <label className="f">
              <span>Descrição</span>
              <input value={finForm.description} onChange={(e) => setFinForm({ ...finForm, description: e.target.value })} placeholder="Ex: Pomada modeladora / Conta de energia" />
            </label>
            <div className="g3">
              <label className="f">
                <span>Pagamento</span>
                <select value={finForm.payment_method} onChange={(e) => setFinForm({ ...finForm, payment_method: e.target.value })}>
                  <option value="pix">Pix</option>
                  <option value="card">Cartão</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="local">Caixa local</option>
                </select>
              </label>
              <label className="f">
                <span>Status</span>
                <select value={finForm.status} onChange={(e) => setFinForm({ ...finForm, status: e.target.value as 'Pago' | 'Pendente' })}>
                  <option value="Pago">Pago</option>
                  <option value="Pendente">Pendente</option>
                </select>
              </label>
              <label className="f">
                <span>Funcionário (opcional)</span>
                <select value={finForm.staff_id} onChange={(e) => setFinForm({ ...finForm, staff_id: e.target.value })}>
                  <option value="">Nenhum</option>
                  {staffList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            </div>
            <div className="row mt">
              <button type="button" className="btn2" onClick={() => setFinOpen(false)}>Cancelar</button>
              <button className="bp">Salvar lançamento</button>
            </div>
          </form>
        </div>
      ) : null}

      {staffModal.open ? (
        <div className="modalbg" onClick={() => setStaffModal({ open: false, editing: null })}>
          <form className="modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()} onSubmit={submitStaff}>
            <h3>{staffModal.editing ? `Editar funcionário · ${staffModal.editing.name}` : 'Novo funcionário'}</h3>
            <div className="g2">
              <label className="f" style={{ marginTop: 0 }}>
                <span>Nome</span>
                <input required value={staffForm.name} onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })} placeholder="Ex: Rafael Costa" />
              </label>
              <label className="f" style={{ marginTop: 0 }}>
                <span>Função / Cargo</span>
                <input value={staffForm.role_title} onChange={(e) => setStaffForm({ ...staffForm, role_title: e.target.value })} placeholder="Ex: Barbeiro, Manicure" />
              </label>
            </div>
            <div className="g3">
              <label className="f">
                <span>WhatsApp</span>
                <input value={staffForm.phone} onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })} placeholder="(11) 99999-0000" />
              </label>
              <label className="f">
                <span>Comissão padrão (%)</span>
                <input type="number" step="0.5" min={0} max={100} value={staffForm.commission_pct} onChange={(e) => setStaffForm({ ...staffForm, commission_pct: e.target.value })} />
              </label>
              <label className="f">
                <span>Cor</span>
                <input type="color" value={staffForm.color} onChange={(e) => setStaffForm({ ...staffForm, color: e.target.value })} style={{ padding: 4, height: 42 }} />
              </label>
            </div>
            <label className="f">
              <span>Observações internas</span>
              <input value={staffForm.notes} onChange={(e) => setStaffForm({ ...staffForm, notes: e.target.value })} placeholder="Opcional" />
            </label>
            <div className="card mt">
              <label className="sw2">
                <span>Funcionário ativo<small>Inativo oculta/bloqueia acesso</small></span>
                <input type="checkbox" checked={staffForm.is_active} onChange={(e) => setStaffForm({ ...staffForm, is_active: e.target.checked })} />
              </label>
              <label className="sw2">
                <span>
                  {staffModal.editing?.has_login ? 'Possui login no /painel' : 'Criar login individual (/login)'}
                  <small>Permite que veja apenas os próprios atendimentos e comissões</small>
                </span>
                <input
                  type="checkbox"
                  checked={staffForm.create_login}
                  disabled={Boolean(staffModal.editing?.has_login)}
                  onChange={(e) => setStaffForm({ ...staffForm, create_login: e.target.checked })}
                />
              </label>
            </div>
            {staffForm.create_login ? (
              <div className="g2">
                <label className="f">
                  <span>E-mail de acesso</span>
                  <input type="email" required value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} placeholder="rafael@salao.com" />
                </label>
                <label className="f">
                  <span>{staffModal.editing?.has_login ? 'Nova senha (opcional)' : 'Senha (mín. 6)'}</span>
                  <input
                    type="password"
                    required={!staffModal.editing?.has_login}
                    minLength={6}
                    value={staffForm.password}
                    onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
                    placeholder="••••••"
                  />
                </label>
              </div>
            ) : null}
            <div className="row mt">
              <button type="button" className="btn2" onClick={() => setStaffModal({ open: false, editing: null })}>Cancelar</button>
              <button className="bp">Salvar funcionário</button>
            </div>
          </form>
        </div>
      ) : null}

      {settleTarget ? (
        <div className="modalbg" onClick={() => setSettleTarget(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submitSettle}>
            <h3>Quitar comissões · {settleTarget.name}</h3>
            <p className="sub">
              Total pendente no período: <b>{money(settleTarget.commission_pending || 0)}</b>
            </p>
            <label className="f">
              <span>Forma de pagamento</span>
              <select value={settleForm.payment_method} onChange={(e) => setSettleForm({ ...settleForm, payment_method: e.target.value })}>
                <option value="pix">Pix</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="card">Transferência / Cartão</option>
              </select>
            </label>
            <div className="card mt">
              <label className="sw2">
                <span>Registrar saída no Livro-Caixa<small>Lança automaticamente como despesa de Comissão</small></span>
                <input type="checkbox" checked={settleForm.record_expense} onChange={(e) => setSettleForm({ ...settleForm, record_expense: e.target.checked })} />
              </label>
            </div>
            <div className="row mt">
              <button type="button" className="btn2" onClick={() => setSettleTarget(null)}>Cancelar</button>
              <button className="bp">Confirmar pagamento</button>
            </div>
          </form>
        </div>
      ) : null}

      {custModal.open ? (
        <div className="modalbg" onClick={() => setCustModal({ open: false, editing: null })}>
          <form className="modal" style={{ maxWidth: 600, maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()} onSubmit={submitCustomer}>
            <h3>{custModal.editing ? `Ficha do cliente · ${custModal.editing.name}` : 'Novo cliente'}</h3>
            <div className="g2">
              <label className="f" style={{ marginTop: 0 }}>
                <span>Nome completo</span>
                <input required value={custForm.name} onChange={(e) => setCustForm({ ...custForm, name: e.target.value })} />
              </label>
              <label className="f" style={{ marginTop: 0 }}>
                <span>WhatsApp (login)</span>
                <input required value={custForm.phone} onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })} placeholder="(11) 99999-0000" />
              </label>
            </div>
            <div className="g3">
              <label className="f">
                <span>E-mail</span>
                <input type="email" value={custForm.email} onChange={(e) => setCustForm({ ...custForm, email: e.target.value })} />
              </label>
              <label className="f">
                <span>Nascimento</span>
                <input type="date" value={custForm.birth_date} onChange={(e) => setCustForm({ ...custForm, birth_date: e.target.value })} />
              </label>
              <label className="f">
                <span>CPF</span>
                <input value={custForm.cpf} onChange={(e) => setCustForm({ ...custForm, cpf: e.target.value })} placeholder="000.000.000-00" />
              </label>
            </div>
            <div className="g2">
              <label className="f">
                <span>Instagram</span>
                <input value={custForm.instagram} onChange={(e) => setCustForm({ ...custForm, instagram: e.target.value })} placeholder="@cliente" />
              </label>
              <label className="f">
                <span>Como conheceu</span>
                <input value={custForm.referral_source} onChange={(e) => setCustForm({ ...custForm, referral_source: e.target.value })} placeholder="Indicação, Instagram..." />
              </label>
            </div>
            <label className="f">
              <span>Endereço</span>
              <input value={custForm.address} onChange={(e) => setCustForm({ ...custForm, address: e.target.value })} />
            </label>
            <div className="g2">
              <label className="f">
                <span>Preferências de atendimento</span>
                <textarea rows={2} value={custForm.preferences} onChange={(e) => setCustForm({ ...custForm, preferences: e.target.value })} />
              </label>
              <label className="f">
                <span>Alergias / restrições</span>
                <textarea rows={2} value={custForm.allergies} onChange={(e) => setCustForm({ ...custForm, allergies: e.target.value })} />
              </label>
            </div>
            {customQuestionKeys.map((q) => (
              <label key={q} className="f">
                <span>{q}</span>
                <input
                  value={custForm.extra_answers[q] || ''}
                  onChange={(e) =>
                    setCustForm({
                      ...custForm,
                      extra_answers: { ...custForm.extra_answers, [q]: e.target.value },
                    })
                  }
                />
              </label>
            ))}
            <label className="f">
              <span>Observações internas da equipe</span>
              <textarea rows={2} value={custForm.notes} onChange={(e) => setCustForm({ ...custForm, notes: e.target.value })} />
            </label>
            <label className="f">
              <span>{custModal.editing ? 'Redefinir senha do cliente (opcional)' : 'Senha inicial (opcional, mín. 4)'}</span>
              <input type="password" value={custForm.password} onChange={(e) => setCustForm({ ...custForm, password: e.target.value })} placeholder="Deixe vazio para manter" />
            </label>
            <div className="card mt">
              <label className="sw2">
                <span>Solicitar atualização no app<small>Exibe aviso para o cliente preencher dados faltantes</small></span>
                <input type="checkbox" checked={custForm.profile_requested} onChange={(e) => setCustForm({ ...custForm, profile_requested: e.target.checked })} />
              </label>
              {custModal.editing ? (
                <>
                  <label className="sw2">
                    <span>Cadastro marcado como completo</span>
                    <input type="checkbox" checked={custForm.profile_completed} onChange={(e) => setCustForm({ ...custForm, profile_completed: e.target.checked })} />
                  </label>
                  <label className="sw2">
                    <span>Acesso ativo no app<small>Desmarque para bloquear login e reagendamentos</small></span>
                    <input type="checkbox" checked={custForm.is_active} onChange={(e) => setCustForm({ ...custForm, is_active: e.target.checked })} />
                  </label>
                </>
              ) : null}
            </div>
            <div className="row mt">
              <button type="button" className="btn2" onClick={() => setCustModal({ open: false, editing: null })}>Cancelar</button>
              <button className="bp">Salvar ficha do cliente</button>
            </div>
          </form>
        </div>
      ) : null}

      {toast ? <div className="etoast">{toast}</div> : null}
    </div>
  );
}
