import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, setToken } from '../lib/api';
import { ic } from '../lib/icons';
import type { BookingRecord, CustomerProfile, LoyaltyConfig, Tenant, User } from '../lib/types';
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
  };
  by_payment: Array<{ method: string; count: number; received: number; expected: number }>;
  by_pro: Array<{ pro_id: string; pro_name: string; count: number; received: number; expected: number }>;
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

function Ic({ name, size = 16 }: { name: string; size?: number }) {
  return <span style={{ display: 'inline-grid', placeItems: 'center' }} dangerouslySetInnerHTML={{ __html: ic(name, size) }} />;
}

export function TenantAdminPage({
  user,
  tenant,
  onLogout,
}: {
  user: User;
  tenant: Tenant;
  onLogout: () => void;
}) {
  const nav = useNavigate();
  const cfg = tenant.draft_config || ({} as Tenant['draft_config']);
  const services = cfg.services || [];
  const team = cfg.team || [];
  const brandColor = cfg.color || '#6c5ce7';
  const liveUrl = `${window.location.origin}/${tenant.slug}`;

  const [tab, setTab] = useState<'entries' | 'finance' | 'customers'>('entries');
  const [period, setPeriod] = useState<'today' | 'tomorrow' | 'week' | 'month' | 'all' | 'custom'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState('Todos');
  const [payFilter, setPayFilter] = useState('Todos');
  const [proFilter, setProFilter] = useState('all');
  const [search, setSearch] = useState('');

  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [regCustomers, setRegCustomers] = useState<CustomerProfile[]>([]);
  const [loyalty, setLoyalty] = useState<LoyaltyConfig>({
    enabled: cfg.loyalty?.enabled !== false,
    stampsNeeded: cfg.loyalty?.stampsNeeded || 5,
    rewardTitle: cfg.loyalty?.rewardTitle || '50% OFF no próximo serviço',
    rewardPct: cfg.loyalty?.rewardPct || 50,
  });
  const [loySaving, setLoySaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');

  const [newOpen, setNewOpen] = useState(false);
  const [newForm, setNewForm] = useState({
    customer_name: '',
    customer_phone: '',
    booking_date: isoOffset(0),
    booking_time: '10:00',
    pro_id: team[0]?.id || 'any',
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
    total: 0,
    payment_method: 'local',
    payment_status: 'Pendente' as 'Pendente' | 'Pago',
    status: 'Confirmado',
    note: '',
  });

  const flash = (m: string) => {
    setToast(m);
    setTimeout(() => setToast((c) => (c === m ? '' : c)), 2600);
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

      const [bks, sum, custRes] = await Promise.all([
        api<BookingRecord[]>(`/api/v1/me/bookings?${qs.toString()}`),
        api<SummaryData>(`/api/v1/me/summary?${sumQs.toString()}`),
        api<{ loyalty: LoyaltyConfig; customers: CustomerProfile[] }>('/api/v1/me/customers'),
      ]);
      setBookings(bks);
      setSummary(sum);
      setRegCustomers(custRes.customers);
      setLoyalty(custRes.loyalty);
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao carregar entradas');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [dateFrom, dateTo, statusFilter, payFilter, proFilter]);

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
    await patchBooking(editBk.id, editForm, `Entrada ${editBk.code} atualizada`);
    setEditBk(null);
  };

  const exportCsv = () => {
    const header = ['Codigo', 'Data', 'Hora', 'Cliente', 'Telefone', 'Servicos', 'Profissional', 'Canal', 'Status', 'Pagamento', 'Status Pagamento', 'Valor'];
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
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `entradas-${tenant.slug}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredCustomers = useMemo(() => {
    const list = summary?.customers || [];
    if (!search.trim()) return list;
    const ql = search.trim().toLowerCase();
    return list.filter((c) => c.name.toLowerCase().includes(ql) || c.phone.toLowerCase().includes(ql));
  }, [summary, search]);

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
            </h1>
            <p className="sub" style={{ margin: 0 }}>
              Painel administrativo da empresa · Rota pública:{' '}
              <a href={liveUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--acct)', fontWeight: 600 }}>
                /{tenant.slug}
              </a>
              {' · '}
              <button
                style={{ border: 0, background: 'none', color: 'var(--acct)', fontWeight: 600, padding: 0 }}
                onClick={() => { navigator.clipboard?.writeText(liveUrl); flash('Link público copiado'); }}
              >
                Copiar link
              </button>
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="bp" onClick={() => setNewOpen(true)}>
            <Ic name="plus" size={16} /> Nova entrada
          </button>
          <Link className="btn2" to="/editor">
            <Ic name="palette" size={16} /> Editar app
          </Link>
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

      {!tenant.published ? (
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
        <div className="admkpis">
          <div className="admkpi"><small>Entradas recebidas (Pago)</small><b>{money(summary.kpis.revenue_received)}</b></div>
          <div className="admkpi"><small>Previsto no período</small><b>{money(summary.kpis.revenue_expected)}</b></div>
          <div className="admkpi"><small>Atendimentos hoje</small><b>{summary.kpis.today_count}</b></div>
          <div className="admkpi"><small>Aguardando (Pendente)</small><b>{summary.kpis.pending_count}</b></div>
          <div className="admkpi"><small>Concluídos</small><b>{summary.kpis.done_count}</b></div>
          <div className="admkpi"><small>Ticket médio</small><b>{money(summary.kpis.ticket_avg)}</b></div>
        </div>
      ) : null}

      <div className="fl" style={{ marginBottom: 14 }}>
        <button className={tab === 'entries' ? 'on' : ''} onClick={() => setTab('entries')}>Entradas &amp; Agenda ({bookings.length})</button>
        <button className={tab === 'finance' ? 'on' : ''} onClick={() => setTab('finance')}>Financeiro &amp; Equipe</button>
        <button className={tab === 'customers' ? 'on' : ''} onClick={() => setTab('customers')}>Clientes ({summary?.customers.length || 0})</button>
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
            <select
              value={proFilter}
              onChange={(e) => setProFilter(e.target.value)}
              style={{ border: '1px solid var(--line)', background: 'var(--panel)', borderRadius: 10, padding: '10px 12px', minHeight: 42 }}
            >
              <option value="all">Todos profissionais</option>
              <option value="any">Sem preferência</option>
              {team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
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
                    {b.status === 'Pendente' ? (
                      <button className="ok" onClick={() => patchBooking(b.id, { status: 'Confirmado' }, `${b.code} confirmado`)}>Confirmar</button>
                    ) : null}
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
                          total: b.total,
                          payment_method: b.payment_method || 'local',
                          payment_status: (b.payment_status as 'Pendente' | 'Pago') || 'Pendente',
                          status: b.status,
                          note: b.note || '',
                        });
                      }}
                    >
                      Reagendar / Editar
                    </button>
                    {waHref ? (
                      <a className="bwa" href={waHref} target="_blank" rel="noopener noreferrer">
                        <Ic name="wa" size={14} /> WhatsApp
                      </a>
                    ) : null}
                    <button className="no" onClick={() => deleteBooking(b)}>Excluir</button>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="empty">
              Nenhuma entrada neste filtro. Clique em <b>+ Nova entrada</b> ou aguarde agendamentos em <b>/{tenant.slug}</b>.
            </div>
          )}
        </>
      ) : null}

      {tab === 'finance' && summary ? (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Resumo por forma de pagamento e equipe</h3>
            <button className="btn2" onClick={exportCsv}><Ic name="download" size={16} /> Exportar CSV</button>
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
              <header><b>Por profissional</b><span>Recebido / Previsto</span></header>
              {summary.by_pro.length ? summary.by_pro.map((pr) => (
                <div key={pr.pro_id} className="sw2">
                  <span><b>{pr.pro_name}</b><small>{pr.count} atendimentos</small></span>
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

      {tab === 'customers' ? (
        <div>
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
          </div>

          {regCustomers.length ? (
            <>
              <p className="cap" style={{ marginTop: 0 }}>Clientes com conta &amp; fidelidade ({regCustomers.length})</p>
              {regCustomers
                .filter((c) => !search.trim() || c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.toLowerCase().includes(search.toLowerCase()))
                .map((c) => {
                  const href = waUrl(
                    c.phone,
                    `Olá, ${c.name}! Aqui é da ${tenant.name}. Você está com ${c.stamps} de ${loyalty.stampsNeeded} carimbos no cartão fidelidade${c.rewards_available > 0 ? ` e já tem ${c.rewards_available} prêmio(s) disponível(is)!` : '.'}`,
                  );
                  return (
                    <div key={c.id} className="admcard">
                      <div>
                        <h3>
                          {c.name}
                          <span className="tag ch">★ {c.stamps}/{loyalty.stampsNeeded}</span>
                          {c.rewards_available > 0 ? <span className="tag ok">🎁 {c.rewards_available} prêmio(s)</span> : null}
                        </h3>
                        <p>
                          {c.phone} · {c.total_visits} visita(s) concluída(s) · {c.rewards_redeemed} prêmio(s) resgatado(s)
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
          <form className="modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()} onSubmit={submitNewEntry}>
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

            <label className="f">
              <span>Profissional</span>
              <select value={newForm.pro_id} onChange={(e) => setNewForm({ ...newForm, pro_id: e.target.value })}>
                <option value="any">Sem preferência</option>
                {team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>

            {services.length ? (
              <>
                <p className="cap">Serviços do catálogo</p>
                <div className="card" style={{ maxHeight: 160, overflowY: 'auto' }}>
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
              <span>Profissional</span>
              <select value={editForm.pro_id} onChange={(e) => setEditForm({ ...editForm, pro_id: e.target.value })}>
                <option value="any">Sem preferência</option>
                {team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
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

      {toast ? <div className="etoast">{toast}</div> : null}
    </div>
  );
}
