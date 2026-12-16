import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, setToken } from '../lib/api';
import type { User } from '../lib/types';
import { ago, money, slugify } from '../lib/utils';

interface AdminTenantRow {
  id: string;
  slug: string;
  name: string;
  niche: string;
  status: 'active' | 'pending' | 'blocked';
  blocked_reason: string;
  plan: string;
  max_services: number;
  max_pros: number;
  published: boolean;
  created_at: string;
  bookings_count: number;
  services_count: number;
  owner: { id: string; name: string; email: string; phone: string };
}

export function AdminPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const nav = useNavigate();
  const [tab, setTab] = useState<'tenants' | 'logs'>('tenants');
  const [kpis, setKpis] = useState<any>(null);
  const [tenants, setTenants] = useState<AdminTenantRow[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [toast, setToast] = useState('');

  const [blockModal, setBlockModal] = useState<AdminTenantRow | null>(null);
  const [blockReason, setBlockReason] = useState('');

  const [editModal, setEditModal] = useState<AdminTenantRow | null>(null);
  const [editForm, setEditForm] = useState({ name: '', slug: '', plan: 'free', max_services: 30, max_pros: 15 });

  const [createOpen, setCreateOpen] = useState(false);
  const [newForm, setNewForm] = useState({
    owner_name: '',
    owner_email: '',
    owner_password: '',
    owner_phone: '',
    business_name: '',
    slug: '',
    niche: 'barbearia',
    status: 'active',
    plan: 'free',
  });

  const flash = (m: string) => {
    setToast(m);
    setTimeout(() => setToast((c) => (c === m ? '' : c)), 2800);
  };

  const loadAll = async () => {
    try {
      const [d, t, l] = await Promise.all([
        api<any>('/api/v1/admin/dashboard'),
        api<AdminTenantRow[]>(`/api/v1/admin/tenants?q=${encodeURIComponent(q)}&status=${statusFilter}`),
        api<any[]>('/api/v1/admin/audit-logs'),
      ]);
      setKpis(d.kpis);
      setTenants(t);
      setLogs(l);
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao carregar dados');
    }
  };

  useEffect(() => {
    loadAll();
  }, [statusFilter]);

  const act = async (path: string, body?: any, msg?: string) => {
    try {
      await api(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
      flash(msg || 'Atualizado');
      loadAll();
    } catch (ex: any) {
      flash(ex?.message || 'Erro');
    }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editModal) return;
    try {
      await api(`/api/v1/admin/tenants/${editModal.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editForm),
      });
      setEditModal(null);
      flash('Empresa atualizada');
      loadAll();
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao salvar');
    }
  };

  const createTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/v1/admin/tenants', {
        method: 'POST',
        body: JSON.stringify({ ...newForm, slug: newForm.slug || slugify(newForm.business_name) }),
      });
      setCreateOpen(false);
      setNewForm({ owner_name: '', owner_email: '', owner_password: '', owner_phone: '', business_name: '', slug: '', niche: 'barbearia', status: 'active', plan: 'free' });
      flash('Empresa criada com sucesso');
      loadAll();
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao criar empresa');
    }
  };

  const delTenant = async (t: AdminTenantRow) => {
    if (!window.confirm(`Excluir permanentemente a empresa "${t.name}" (/${t.slug})?`)) return;
    try {
      await api(`/api/v1/admin/tenants/${t.id}`, { method: 'DELETE' });
      flash('Empresa removida');
      loadAll();
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao excluir');
    }
  };

  const statusTag = (s: string) =>
    s === 'active' ? <span className="tag ok">Ativa</span> : s === 'blocked' ? <span className="tag no">Bloqueada</span> : <span className="tag wa">Pendente</span>;

  return (
    <div className="adm">
      <header className="admtop">
        <div>
          <h1>Administração · Empresas</h1>
          <p className="sub" style={{ margin: 0 }}>Controle multi-tenant de liberação, bloqueio, planos e auditoria ({user.email})</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="bp" onClick={() => setCreateOpen(true)}>+ Nova empresa</button>
          <button className="btn2" onClick={() => { setToken(null); onLogout(); nav('/login'); }}>Sair</button>
        </div>
      </header>

      {kpis ? (
        <div className="admkpis">
          <div className="admkpi"><small>Empresas</small><b>{kpis.total_tenants}</b></div>
          <div className="admkpi"><small>Ativas</small><b>{kpis.active_tenants}</b></div>
          <div className="admkpi"><small>Pendentes</small><b>{kpis.pending_tenants}</b></div>
          <div className="admkpi"><small>Bloqueadas</small><b>{kpis.blocked_tenants}</b></div>
          <div className="admkpi"><small>Publicadas</small><b>{kpis.published_tenants}</b></div>
          <div className="admkpi"><small>Agendamentos</small><b>{kpis.total_bookings}</b></div>
          <div className="admkpi"><small>Volume confirmado</small><b>{money(kpis.total_revenue)}</b></div>
        </div>
      ) : null}

      <div className="fl" style={{ marginBottom: 14 }}>
        <button className={tab === 'tenants' ? 'on' : ''} onClick={() => setTab('tenants')}>Empresas ({tenants.length})</button>
        <button className={tab === 'logs' ? 'on' : ''} onClick={() => setTab('logs')}>Log de auditoria ({logs.length})</button>
      </div>

      {tab === 'tenants' ? (
        <>
          <div className="admbar">
            <input
              placeholder="Buscar por empresa, rota (/slug) ou e-mail do dono…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadAll()}
            />
            <button className="btn2" onClick={loadAll}>Buscar</button>
            <div className="fl" style={{ margin: 0 }}>
              {[['all', 'Todas'], ['active', 'Ativas'], ['pending', 'Pendentes'], ['blocked', 'Bloqueadas']].map(([k, l]) => (
                <button key={k} className={statusFilter === k ? 'on' : ''} onClick={() => setStatusFilter(k)}>{l}</button>
              ))}
            </div>
          </div>

          {tenants.length ? tenants.map((t) => (
            <div key={t.id} className="admcard">
              <div>
                <h3>
                  {t.name}
                  {statusTag(t.status)}
                  <span className="tag ch">{t.plan.toUpperCase()}</span>
                  {t.published ? <span className="tag zap">No ar</span> : <span className="tag">Rascunho</span>}
                </h3>
                <p>
                  Rota: <a href={`/${t.slug}`} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--acct)', fontWeight: 600 }}>/{t.slug}</a>
                  {' · '}Dono: {t.owner.name} ({t.owner.email})
                  {' · '}{t.services_count} serviços · {t.bookings_count} agendamentos · criado {ago(t.created_at)}
                </p>
                {t.status === 'blocked' && t.blocked_reason ? (
                  <p style={{ color: 'var(--bad)', marginTop: 4 }}>Motivo do bloqueio: {t.blocked_reason}</p>
                ) : null}
              </div>
              <div className="admacts">
                {t.published && t.status === 'active' ? (
                  <Link to={`/${t.slug}`} target="_blank" rel="noopener noreferrer">Abrir app</Link>
                ) : null}
                {t.status !== 'active' ? (
                  <button className="ok" onClick={() => act(`/api/v1/admin/tenants/${t.id}/approve`, undefined, `Empresa ${t.name} liberada`)}>
                    Liberar
                  </button>
                ) : null}
                {t.status !== 'blocked' ? (
                  <button className="no" onClick={() => { setBlockModal(t); setBlockReason(t.blocked_reason || 'Mensalidade pendente ou revisão administrativa.'); }}>
                    Bloquear
                  </button>
                ) : null}
                {t.status !== 'pending' ? (
                  <button onClick={() => act(`/api/v1/admin/tenants/${t.id}/pending`, undefined, `Empresa ${t.name} movida para pendente`)}>
                    Pendente
                  </button>
                ) : null}
                <button onClick={() => { setEditModal(t); setEditForm({ name: t.name, slug: t.slug, plan: t.plan, max_services: t.max_services, max_pros: t.max_pros }); }}>
                  Editar
                </button>
                <button className="no" onClick={() => delTenant(t)}>Excluir</button>
              </div>
            </div>
          )) : (
            <div className="empty">Nenhuma empresa encontrada com os filtros atuais.</div>
          )}
        </>
      ) : (
        <div>
          {logs.length ? logs.map((l) => (
            <div key={l.id} className="hist">
              <b>{l.action} · /{l.tenant_slug || '—'}</b>
              <p>Por {l.actor_email || 'sistema'} · {JSON.stringify(l.details || {})}</p>
              <small>{ago(l.created_at)}</small>
            </div>
          )) : <div className="empty">Nenhum evento registrado ainda.</div>}
        </div>
      )}

      {blockModal ? (
        <div className="modalbg" onClick={() => setBlockModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Bloquear {blockModal.name}</h3>
            <p className="sub">A rota /{blockModal.slug} sairá do ar imediatamente e o dono verá o motivo abaixo.</p>
            <label className="f">
              <span>Motivo do bloqueio</span>
              <textarea rows={3} value={blockReason} onChange={(e) => setBlockReason(e.target.value)} />
            </label>
            <div className="row mt">
              <button className="btn2" onClick={() => setBlockModal(null)}>Cancelar</button>
              <button className="bp" style={{ background: 'var(--bad)' }} onClick={() => {
                act(`/api/v1/admin/tenants/${blockModal.id}/block`, { reason: blockReason }, `${blockModal.name} bloqueada`);
                setBlockModal(null);
              }}>Confirmar bloqueio</button>
            </div>
          </div>
        </div>
      ) : null}

      {editModal ? (
        <div className="modalbg" onClick={() => setEditModal(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={saveEdit}>
            <h3>Editar {editModal.name}</h3>
            <label className="f"><span>Nome</span><input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} /></label>
            <label className="f"><span>Slug (rota)</span><input value={editForm.slug} onChange={(e) => setEditForm({ ...editForm, slug: e.target.value })} /></label>
            <label className="f">
              <span>Plano</span>
              <select value={editForm.plan} onChange={(e) => setEditForm({ ...editForm, plan: e.target.value })}>
                <option value="free">Free</option>
                <option value="pro">Pro</option>
                <option value="vip">VIP</option>
              </select>
            </label>
            <div className="g2">
              <label className="f"><span>Máx. serviços</span><input type="number" value={editForm.max_services} onChange={(e) => setEditForm({ ...editForm, max_services: +e.target.value })} /></label>
              <label className="f"><span>Máx. profissionais</span><input type="number" value={editForm.max_pros} onChange={(e) => setEditForm({ ...editForm, max_pros: +e.target.value })} /></label>
            </div>
            <div className="row mt">
              <button type="button" className="btn2" onClick={() => setEditModal(null)}>Cancelar</button>
              <button className="bp">Salvar</button>
            </div>
          </form>
        </div>
      ) : null}

      {createOpen ? (
        <div className="modalbg" onClick={() => setCreateOpen(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={createTenant}>
            <h3>Cadastrar nova empresa</h3>
            <label className="f"><span>Nome da empresa</span><input required value={newForm.business_name} onChange={(e) => setNewForm({ ...newForm, business_name: e.target.value })} /></label>
            <label className="f"><span>Slug (opcional)</span><input value={newForm.slug} onChange={(e) => setNewForm({ ...newForm, slug: e.target.value })} placeholder={slugify(newForm.business_name)} /></label>
            <div className="g2">
              <label className="f"><span>Segmento</span><select value={newForm.niche} onChange={(e) => setNewForm({ ...newForm, niche: e.target.value })}><option value="barbearia">Barbearia</option><option value="salao">Salão de Beleza</option><option value="estetica">Estética &amp; Spa</option><option value="servicos">Serviços</option></select></label>
              <label className="f"><span>Status inicial</span><select value={newForm.status} onChange={(e) => setNewForm({ ...newForm, status: e.target.value })}><option value="active">Ativa</option><option value="pending">Pendente</option><option value="blocked">Bloqueada</option></select></label>
            </div>
            <label className="f"><span>Nome do dono</span><input required value={newForm.owner_name} onChange={(e) => setNewForm({ ...newForm, owner_name: e.target.value })} /></label>
            <label className="f"><span>E-mail do dono</span><input type="email" required value={newForm.owner_email} onChange={(e) => setNewForm({ ...newForm, owner_email: e.target.value })} /></label>
            <label className="f"><span>Senha inicial</span><input type="password" required minLength={6} value={newForm.owner_password} onChange={(e) => setNewForm({ ...newForm, owner_password: e.target.value })} /></label>
            <div className="row mt">
              <button type="button" className="btn2" onClick={() => setCreateOpen(false)}>Cancelar</button>
              <button className="bp">Criar empresa</button>
            </div>
          </form>
        </div>
      ) : null}

      {toast ? <div className="etoast">{toast}</div> : null}
    </div>
  );
}
