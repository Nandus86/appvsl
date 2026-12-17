import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, setToken } from '../lib/api';
import { PRESET_META } from '../lib/presets';
import type { NicheKey, StaffAccount, Tenant, User } from '../lib/types';
import { slugify } from '../lib/utils';

export function LoginPage({ onAuth }: { onAuth: (u: User, t: Tenant | null, s?: StaffAccount | null) => void }) {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const res = await api<{ access_token: string; user: User; tenant: Tenant | null; staff?: StaffAccount | null }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setToken(res.access_token);
      onAuth(res.user, res.tenant, res.staff || null);
      const next = params.get('next');
      if (next && next.startsWith('/') && !(res.user.role === 'staff' && next.startsWith('/editor'))) {
        nav(next);
      } else {
        nav(res.user.role === 'superadmin' && !res.tenant ? '/admin' : '/painel');
      }
    } catch (ex: any) {
      setErr(ex?.message || 'Erro ao entrar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="authwrap">
      <form className="authcard" onSubmit={submit}>
        <h1>AgendApp Studio</h1>
        <p className="sub">Entre para editar o aplicativo de agendamentos do seu negócio ou gerenciar empresas.</p>
        {err ? <div className="note err" style={{ marginTop: 0, marginBottom: 12 }}>{err}</div> : null}
        <label className="f">
          <span>E-mail</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="seu@email.com" />
        </label>
        <label className="f">
          <span>Senha</span>
          <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
        </label>
        <button className="bp w mt" style={{ marginTop: 18 }} disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
        <p className="sub" style={{ textAlign: 'center', marginTop: 16, marginBottom: 0 }}>
          Ainda não tem conta? <Link to="/cadastro" style={{ color: 'var(--acct)', fontWeight: 600 }}>Criar meu app agora</Link>
        </p>
      </form>
    </div>
  );
}

export function RegisterPage({ onAuth }: { onAuth: (u: User, t: Tenant | null, s?: StaffAccount | null) => void }) {
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [niche, setNiche] = useState<NicheKey>('barbearia');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const effectiveSlug = slugTouched ? slugify(slug) : slugify(businessName);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const res = await api<{ access_token: string; user: User; tenant: Tenant }>('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          password,
          phone,
          business_name: businessName,
          slug: effectiveSlug,
          niche,
        }),
      });
      setToken(res.access_token);
      onAuth(res.user, res.tenant);
      nav('/editor');
    } catch (ex: any) {
      setErr(ex?.message || 'Erro ao criar conta');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="authwrap">
      <form className="authcard" style={{ maxWidth: 520 }} onSubmit={submit}>
        <h1>Crie o app do seu negócio</h1>
        <p className="sub">Monte a página de agendamentos pelo app ou WhatsApp e publique no seu link em minutos.</p>
        {err ? <div className="note err" style={{ marginTop: 0, marginBottom: 12 }}>{err}</div> : null}

        <div className="g2">
          <label className="f" style={{ marginTop: 0 }}>
            <span>Seu nome</span>
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Fernando" />
          </label>
          <label className="f" style={{ marginTop: 0 }}>
            <span>WhatsApp do negócio</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 99999-0000" />
          </label>
        </div>

        <label className="f">
          <span>Nome da empresa / salão / barbearia</span>
          <input required value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Ex: Barbearia Dom Pedro" />
        </label>

        <label className="f">
          <span>Endereço do seu app (rota)</span>
          <input
            value={slugTouched ? slug : effectiveSlug}
            onChange={(e) => { setSlugTouched(true); setSlug(e.target.value); }}
            placeholder="barbearia-dom-pedro"
          />
          <div className="slugprev">
            {window.location.origin}/<b>{effectiveSlug || 'sua-empresa'}</b>
          </div>
        </label>

        <p className="cap">Segmento inicial</p>
        <div className="presets" style={{ marginBottom: 8 }}>
          {(Object.keys(PRESET_META) as NicheKey[]).map((k) => (
            <button type="button" key={k} className={`preset${niche === k ? ' on' : ''}`} onClick={() => setNiche(k)}>
              <b>{PRESET_META[k].label}</b>
              <small>{PRESET_META[k].desc}</small>
            </button>
          ))}
        </div>

        <div className="g2">
          <label className="f">
            <span>E-mail de acesso</span>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="contato@salao.com" />
          </label>
          <label className="f">
            <span>Senha (mín. 6)</span>
            <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••" />
          </label>
        </div>

        <button className="bp w mt" style={{ marginTop: 18 }} disabled={busy}>
          {busy ? 'Criando estúdio…' : 'Criar e abrir editor'}
        </button>

        <p className="sub" style={{ textAlign: 'center', marginTop: 14, marginBottom: 0 }}>
          Já tem conta? <Link to="/login" style={{ color: 'var(--acct)', fontWeight: 600 }}>Entrar</Link>
        </p>
      </form>
    </div>
  );
}
