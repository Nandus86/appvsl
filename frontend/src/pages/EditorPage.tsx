import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PhoneApp } from '../components/PhoneApp';
import { api, setToken } from '../lib/api';
import { artSvg } from '../lib/artSvg';
import { ic } from '../lib/icons';
import { BLOCK_TYPES, PRESET_META } from '../lib/presets';
import type { AppConfig, BlockItem, BookingRecord, NicheKey, PushItem, Tenant, User } from '../lib/types';
import { ago, fmtDate, fmtDur, money, slugify, uid, waClean, waUrl } from '../lib/utils';

type Mode = 'editor' | 'dados' | 'tema' | 'servicos' | 'agenda' | 'push' | 'publicar';
type Dev = 'phone' | 'tablet' | 'web';

const SWATCHES = ['#9a5b25', '#8c3a5e', '#1f5a47', '#24477a', '#b4532a'];
const COVER_ARTS = ['art:barbearia', 'art:salao', 'art:estetica', 'art:servicos', 'art:padrao'];
const WDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const SBC: Record<string, [string, string]> = {
  claro: ['#ffffff', '#1b1b1b'],
  creme: ['#fbf6ef', '#23201b'],
  escuro: ['#15120f', '#f4eee7'],
};
const FR: Record<Dev, [number, number]> = {
  phone: [390, 820],
  tablet: [660, 900],
  web: [1100, 720],
};
const ITEM_FIELDS: Record<string, Array<[string, string, boolean?, boolean?]>> = {
  combos: [['tag', 'Selo (ex: Mais popular)'], ['t', 'Nome do pacote'], ['d', 'O que inclui', true], ['p', 'Preço (R$)', false, true], ['o', 'De (R$)', false, true]],
  whatsapp: [['t', 'Texto do botão'], ['m', 'Mensagem pronta', true]],
  gallery: [['t', 'Legenda'], ['art', 'Arte (corte, barba, cor, unhas, spa)']],
  testimonials: [['n', 'Cliente e serviço'], ['t', 'Avaliação', true]],
  faq: [['q', 'Pergunta'], ['a', 'Resposta', true]],
};
const PUSH_TPLS = [
  ['Lembrete 2h antes', 'Seu horário é daqui a pouco', 'Passando para lembrar do seu horário hoje. Te esperamos!', 'Agendados hoje'],
  ['Sumido (30 dias)', 'Hora de renovar o visual?', 'Já faz 30 dias da sua última visita. Temos horários livres esta semana!', 'Inativos há +30 dias'],
  ['Vaga livre hoje', 'Abriu uma vaga hoje!', 'Surgiu um encaixe de última hora. Garanta pelo app antes que feche.', 'Todos os clientes'],
  ['Combo fim de semana', 'Oferta especial de sexta e sábado', 'Aproveite condições especiais no agendamento pelo app.', 'Clube / VIP'],
];

function Ic({ name, size = 18, w = 1.8 }: { name: string; size?: number; w?: number }) {
  return <span style={{ display: 'inline-grid', placeItems: 'center' }} dangerouslySetInnerHTML={{ __html: ic(name, size, w) }} />;
}

export function EditorPage({
  user,
  tenant: initialTenant,
  onTenantUpdate,
  onLogout,
}: {
  user: User;
  tenant: Tenant;
  onTenantUpdate: (t: Tenant) => void;
  onLogout: () => void;
}) {
  const nav = useNavigate();
  const [tenant, setTenant] = useState<Tenant>(initialTenant);
  const [A, setA] = useState<AppConfig>(() => initialTenant.draft_config || structuredClone(PRESET_META.barbearia.app));
  const [slugInput, setSlugInput] = useState(initialTenant.slug);
  const [mode, setMode] = useState<Mode>('editor');
  const [dev, setDev] = useState<Dev>('phone');
  const [sel, setSel] = useState<string>(() => initialTenant.draft_config?.blocks?.[0]?.id || 'b1');
  const [hist, setHist] = useState<string[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [toast, setToast] = useState('');

  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [bfilter, setBfilter] = useState('Todos');
  const [pushes, setPushes] = useState<PushItem[]>([]);
  const [draftPush, setDraftPush] = useState({ t: '', m: '', aud: 'Todos os clientes', when: '' });
  const [pushBanner, setPushBanner] = useState<{ title: string; message: string; key: number } | null>(null);
  const [extNav, setExtNav] = useState<{ tab: 'home' | 'servs' | 'book' | 'bookings' | 'menu'; view?: any; key: number } | null>(null);
  const [scrollSig, setScrollSig] = useState<{ id: string; key: number } | null>(null);

  const [pasteTxt, setPasteTxt] = useState('');
  const [impBusy, setImpBusy] = useState(false);
  const [impSummary, setImpSummary] = useState<any>(null);

  const devBoxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.8);
  const fileImgRef = useRef<HTMLInputElement>(null);
  const filePdfRef = useRef<HTMLInputElement>(null);
  const [pendImg, setPendImg] = useState<{ k: 'cover' | 'serv' | 'pro'; i?: number } | null>(null);

  const flash = (m: string) => {
    setToast(m);
    setTimeout(() => setToast((c) => (c === m ? '' : c)), 2600);
  };

  useEffect(() => {
    Promise.all([
      api<BookingRecord[]>('/api/v1/me/bookings').catch(() => []),
      api<PushItem[]>('/api/v1/me/push').catch(() => []),
    ]).then(([bks, psh]) => {
      setBookings(bks);
      setPushes(psh);
    });
  }, []);

  // ResizeObserver for device frame
  useEffect(() => {
    const el = devBoxRef.current;
    if (!el) return;
    const fit = () => {
      const [fw, fh] = FR[dev];
      const narrow = window.innerWidth <= 1000;
      const w = el.clientWidth - 24;
      const h = narrow ? 1e9 : el.clientHeight - 20;
      setScale(Math.max(0.2, Math.min(1, w / fw, h / fh)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener('resize', fit);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [dev, mode]);

  const mutate = (fn: (draft: AppConfig) => void) => {
    setA((prev) => {
      setHist((h) => [...h.slice(-60), JSON.stringify(prev)]);
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
    setDirty(true);
  };

  const undo = () => {
    if (!hist.length) return;
    const last = hist[hist.length - 1];
    setHist((h) => h.slice(0, -1));
    setA(JSON.parse(last));
    setDirty(true);
    flash('Alteração desfeita');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !['INPUT', 'TEXTAREA'].includes(target?.tagName)) {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hist]);

  const saveDraft = async (cfgToSave = A, slugToSave = slugInput, silent = false) => {
    setSaving(true);
    try {
      const updated = await api<Tenant>('/api/v1/me/tenant', {
        method: 'PUT',
        body: JSON.stringify({ name: cfgToSave.name, slug: slugToSave, draft_config: cfgToSave }),
      });
      setTenant(updated);
      setSlugInput(updated.slug);
      onTenantUpdate(updated);
      setDirty(false);
      if (!silent) flash('Rascunho salvo');
      return updated;
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao salvar');
      return null;
    } finally {
      setSaving(false);
    }
  };

  // Debounced autosave on config changes
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => { saveDraft(A, slugInput, true); }, 1400);
    return () => clearTimeout(t);
  }, [A, dirty]);

  const publishNow = async () => {
    setPublishing(true);
    try {
      const saved = dirty ? await saveDraft(A, slugInput, true) : tenant;
      if (!saved) { setPublishing(false); return; }
      const pub = await api<Tenant>('/api/v1/me/tenant/publish', { method: 'POST' });
      setTenant(pub);
      onTenantUpdate(pub);
      flash(`Publicado em /${pub.slug}`);
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao publicar');
    } finally {
      setPublishing(false);
    }
  };

  const unpublishNow = async () => {
    const pub = await api<Tenant>('/api/v1/me/tenant/unpublish', { method: 'POST' });
    setTenant(pub);
    onTenantUpdate(pub);
    flash('App retirado do ar');
  };

  const handleUploadImg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f || !pendImg) return;
    const fd = new FormData();
    fd.append('file', f);
    try {
      const res = await api<{ url: string }>('/api/v1/me/tenant/uploads', { method: 'POST', body: fd });
      mutate((d) => {
        if (pendImg.k === 'cover') {
          d.covers = [...(d.covers || []), res.url];
          d.cover = `img:${d.covers.length - 1}`;
        } else if (pendImg.k === 'pro' && pendImg.i !== undefined && d.team[pendImg.i]) {
          d.team[pendImg.i].img = res.url;
        } else if (pendImg.i !== undefined && d.services[pendImg.i]) {
          d.services[pendImg.i].img = res.url;
        }
      });
      flash('Imagem enviada');
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao enviar imagem');
    }
  };

  const applyParsedData = (J: any) => {
    const nicho: NicheKey = PRESET_META[J.nicho as NicheKey] ? J.nicho : 'barbearia';
    const base = structuredClone(PRESET_META[nicho].app);
    if (J.nome) base.name = String(J.nome).slice(0, 36);
    if (J.whatsapp) base.whatsapp = J.whatsapp;
    if (J.endereco) base.address = J.endereco;
    if (J.horario) base.hoursText = J.horario;
    if (Array.isArray(J.servicos) && J.servicos.length) {
      base.services = J.servicos.map((s: any) => ({
        id: `s${uid()}`,
        name: String(s.nome || 'Serviço').slice(0, 60),
        cat: String(s.categoria || 'Serviços').slice(0, 24),
        price: +s.preco || 0,
        old: null,
        dur: Math.max(15, +s.duracao_min || 30),
        art: nicho === 'salao' ? 'salao' : nicho === 'estetica' ? 'estetica' : 'corte',
        desc: String(s.descricao || ''),
      }));
    }
    if (Array.isArray(J.equipe) && J.equipe.length) {
      base.team = J.equipe.map((t: any, idx: number) => ({
        id: `t${uid()}`,
        name: String(t.nome || 'Profissional').slice(0, 36),
        role: String(t.especialidade || 'Especialista').slice(0, 40),
        rate: '5.0',
        color: SWATCHES[idx % SWATCHES.length],
      }));
    }
    if (Array.isArray(J.faq) && J.faq.length) {
      const fb = base.blocks.find((b) => b.type === 'faq');
      if (fb) fb.items = J.faq.map((f: any) => ({ q: f.pergunta, a: f.resposta }));
    }
    if (Array.isArray(J.cupons) && J.cupons.length) {
      base.coupons = J.cupons.map((c: any) => ({ code: String(c.codigo).toUpperCase(), off: +c.desconto_pct || 10 }));
    }
    mutate(() => {});
    setA(base);
    setSel(base.blocks[0].id);
    setDirty(true);
    setImpSummary(J);
    flash('App estruturado com sucesso!');
  };

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setImpBusy(true);
    const fd = new FormData();
    fd.append('file', f);
    try {
      const res = await api('/api/v1/me/tenant/parse-pdf', { method: 'POST', body: fd });
      applyParsedData(res);
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao ler PDF');
    } finally {
      setImpBusy(false);
    }
  };

  const handleTextParse = async () => {
    if (pasteTxt.trim().length < 15) {
      flash('Cole uma lista maior de serviços');
      return;
    }
    setImpBusy(true);
    try {
      const res = await api('/api/v1/me/tenant/parse-text', {
        method: 'POST',
        body: JSON.stringify({ text: pasteTxt }),
      });
      applyParsedData(res);
    } catch (ex: any) {
      flash(ex?.message || 'Erro ao analisar texto');
    } finally {
      setImpBusy(false);
    }
  };

  const liveUrl = `${window.location.origin}/${tenant.slug}`;
  const selectedBlock = A.blocks.find((b) => b.id === sel) || A.blocks[0];
  const selectedIdx = A.blocks.indexOf(selectedBlock);

  const updateBlock = (idx: number, patch: Partial<BlockItem>) => {
    mutate((d) => {
      Object.assign(d.blocks[idx], patch);
    });
  };

  const renderRight = () => {
    if (mode !== 'editor' || !selectedBlock) return null;
    const b = selectedBlock;
    const tmeta = BLOCK_TYPES[b.type] || BLOCK_TYPES.text;
    const fields = ITEM_FIELDS[b.type];

    return (
      <aside id="right">
        <h2 className="pt">Propriedades</h2>
        <div className="chip"><Ic name={tmeta.i} size={17} />{b.title}</div>
        <label className="f">
          <span>Nome no menu</span>
          <input value={b.title} onChange={(e) => updateBlock(selectedIdx, { title: e.target.value })} />
        </label>

        {b.type === 'hero' ? (
          <>
            <label className="f"><span>Título do destaque</span><input value={b.head || ''} onChange={(e) => updateBlock(selectedIdx, { head: e.target.value })} /></label>
            <label className="f"><span>Linha de apoio (horário)</span><input value={b.eyebrow || ''} onChange={(e) => updateBlock(selectedIdx, { eyebrow: e.target.value })} /></label>
            <label className="f"><span>Subtítulo</span><textarea rows={3} value={b.sub || ''} onChange={(e) => updateBlock(selectedIdx, { sub: e.target.value })} /></label>
            <label className="f"><span>Texto do botão</span><input value={b.cta || ''} onChange={(e) => updateBlock(selectedIdx, { cta: e.target.value })} /></label>
            <p className="cap">Cor da marca</p>
            <div className="sw">
              {SWATCHES.map((c) => (
                <button key={c} className={A.color.toLowerCase() === c ? 'on' : ''} style={{ background: c }} onClick={() => mutate((d) => { d.color = c; })} />
              ))}
              <input type="color" value={A.color} onChange={(e) => mutate((d) => { d.color = e.target.value; })} />
            </div>
            <p className="cap">Imagem de capa</p>
            <div className="th">
              {COVER_ARTS.concat((A.covers || []).map((_, idx) => `img:${idx}`)).map((c) => (
                <button key={c} className={A.cover === c ? 'on' : ''} onClick={() => mutate((d) => { d.cover = c; })}>
                  {c.startsWith('img:') ? <img src={A.covers[+c.slice(4)]} alt="" /> : <span dangerouslySetInnerHTML={{ __html: artSvg(c.slice(4), A.color) }} />}
                </button>
              ))}
              <button className="up" onClick={() => { setPendImg({ k: 'cover' }); fileImgRef.current?.click(); }}><Ic name="upload" size={20} /></button>
            </div>
            <p className="cap">Disposição dos serviços</p>
            <div className="seg">
              <button className={A.layout !== 'list' ? 'on' : ''} onClick={() => mutate((d) => { d.layout = 'grid'; })}><Ic name="grid" size={16} /> Grade</button>
              <button className={A.layout === 'list' ? 'on' : ''} onClick={() => mutate((d) => { d.layout = 'list'; })}><Ic name="list" size={16} /> Lista</button>
            </div>
            <button className="btn2 w mt" onClick={() => setMode('servicos')}><Ic name="scis" size={16} /> Editar serviços e equipe</button>
          </>
        ) : null}

        {b.type === 'services' ? (
          <>
            <label className="f"><span>Título da seção</span><input value={b.head || ''} onChange={(e) => updateBlock(selectedIdx, { head: e.target.value })} /></label>
            <p className="cap">Disposição</p>
            <div className="seg">
              <button className={A.layout !== 'list' ? 'on' : ''} onClick={() => mutate((d) => { d.layout = 'grid'; })}><Ic name="grid" size={16} /> Grade</button>
              <button className={A.layout === 'list' ? 'on' : ''} onClick={() => mutate((d) => { d.layout = 'list'; })}><Ic name="list" size={16} /> Lista</button>
            </div>
            <button className="btn2 w mt" onClick={() => setMode('servicos')}><Ic name="scis" size={16} /> Editar catálogo ({A.services.length})</button>
          </>
        ) : null}

        {b.type === 'team' ? (
          <>
            <label className="f"><span>Título da seção</span><input value={b.head || ''} onChange={(e) => updateBlock(selectedIdx, { head: e.target.value })} /></label>
            <button className="btn2 w mt" onClick={() => setMode('servicos')}><Ic name="users" size={16} /> Gerenciar equipe ({A.team.length})</button>
          </>
        ) : null}

        {b.type === 'hours' ? (
          <>
            <label className="f"><span>Título da seção</span><input value={b.head || ''} onChange={(e) => updateBlock(selectedIdx, { head: e.target.value })} /></label>
            <label className="f"><span>Resumo dos horários</span><input value={b.hours || ''} onChange={(e) => updateBlock(selectedIdx, { hours: e.target.value })} /></label>
            <label className="f"><span>Comodidades (vírgula)</span><input value={b.amenities || ''} onChange={(e) => updateBlock(selectedIdx, { amenities: e.target.value })} /></label>
            <button className="btn2 w mt" onClick={() => setMode('tema')}><Ic name="pin" size={16} /> Editar endereço</button>
          </>
        ) : null}

        {b.type === 'coupons' ? (
          <>
            <label className="f"><span>Título da seção</span><input value={b.head || ''} onChange={(e) => updateBlock(selectedIdx, { head: e.target.value })} /></label>
            <button className="btn2 w mt" onClick={() => setMode('servicos')}><Ic name="ticket" size={16} /> Gerenciar cupons ({A.coupons.length})</button>
          </>
        ) : null}

        {b.type === 'about' || b.type === 'text' ? (
          <>
            <label className="f"><span>Título</span><input value={b.head || ''} onChange={(e) => updateBlock(selectedIdx, { head: e.target.value })} /></label>
            <label className="f"><span>Texto</span><textarea rows={8} value={b.body || ''} onChange={(e) => updateBlock(selectedIdx, { body: e.target.value })} /></label>
          </>
        ) : null}

        {b.type === 'whatsapp' ? (
          <>
            <label className="f"><span>Título do card</span><input value={b.head || ''} onChange={(e) => updateBlock(selectedIdx, { head: e.target.value })} /></label>
            <label className="f"><span>Descrição</span><textarea rows={3} value={b.body || ''} onChange={(e) => updateBlock(selectedIdx, { body: e.target.value })} /></label>
          </>
        ) : null}

        {fields ? (
          <>
            {b.type !== 'whatsapp' ? <label className="f"><span>Título da seção</span><input value={b.head || ''} onChange={(e) => updateBlock(selectedIdx, { head: e.target.value })} /></label> : null}
            <p className="cap">Itens ({(b.items || []).length})</p>
            {(b.items || []).map((it, j) => (
              <div key={j} className="it">
                <button className="x" onClick={() => mutate((d) => { d.blocks[selectedIdx].items?.splice(j, 1); })}><Ic name="trash" size={16} /></button>
                {fields.map(([fk, fl, isArea, isNum]) => (
                  <label key={fk} className="f">
                    <span>{fl}</span>
                    {isArea ? (
                      <textarea rows={3} value={it[fk] || ''} onChange={(e) => mutate((d) => { d.blocks[selectedIdx].items![j][fk] = e.target.value; })} />
                    ) : (
                      <input
                        type={isNum ? 'number' : 'text'}
                        value={it[fk] ?? ''}
                        onChange={(e) => mutate((d) => { d.blocks[selectedIdx].items![j][fk] = isNum ? (e.target.value === '' ? null : +e.target.value) : e.target.value; })}
                      />
                    )}
                  </label>
                ))}
              </div>
            ))}
            <button className="btn2 w mt" onClick={() => mutate((d) => {
              d.blocks[selectedIdx].items = d.blocks[selectedIdx].items || [];
              d.blocks[selectedIdx].items!.push(Object.fromEntries(fields.map((f) => [f[0], f[3] ? null : ''])));
            })}><Ic name="plus" size={16} /> Adicionar item</button>
          </>
        ) : null}

        {b.type !== 'hero' ? (
          <div className="mv">
            <button className="btn2" onClick={() => {
              if (selectedIdx <= 1) return;
              mutate((d) => { const [m] = d.blocks.splice(selectedIdx, 1); d.blocks.splice(selectedIdx - 1, 0, m); });
            }}>Subir</button>
            <button className="btn2" onClick={() => {
              if (selectedIdx >= A.blocks.length - 1) return;
              mutate((d) => { const [m] = d.blocks.splice(selectedIdx, 1); d.blocks.splice(selectedIdx + 1, 0, m); });
            }}>Descer</button>
            <button className="btn2 del" onClick={() => {
              mutate((d) => { d.blocks.splice(selectedIdx, 1); });
              setSel(A.blocks[0].id);
              flash('Bloco removido · Desfazer com Ctrl+Z');
            }}><Ic name="trash" size={16} /> Remover</button>
          </div>
        ) : null}
      </aside>
    );
  };

  const renderLeft = () => {
    if (mode === 'editor') {
      return (
        <>
          <div className="ph2">
            <h2>Estrutura</h2>
            <button className="sq" onClick={() => setAddOpen((o) => !o)} aria-label="Adicionar bloco"><Ic name="plus" size={18} w={2.2} /></button>
          </div>
          <div className="src">
            <span><Ic name="globe" size={18} /></span>
            <div>
              <b>/{tenant.slug}</b>
              <small>{tenant.published ? 'Publicado no ar' : 'Rascunho · clique em Publicar'}</small>
            </div>
            <button onClick={() => setMode('publicar')}>Link</button>
          </div>
          <p className="cap">Blocos do aplicativo</p>
          <ul className="tree">
            {A.blocks.map((b, idx) => {
              const t = BLOCK_TYPES[b.type] || BLOCK_TYPES.text;
              return (
                <li
                  key={b.id}
                  draggable={b.type !== 'hero'}
                  onDragStart={() => setDragId(b.id)}
                  onDragOver={(e) => { if (dragId) { e.preventDefault(); setDragOver(b.id); } }}
                  onDragLeave={() => setDragOver(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(null);
                    if (!dragId || dragId === b.id) return;
                    mutate((d) => {
                      const from = d.blocks.findIndex((x) => x.id === dragId);
                      const [m] = d.blocks.splice(from, 1);
                      let to = d.blocks.findIndex((x) => x.id === b.id);
                      if (to < 1) to = 1;
                      d.blocks.splice(to, 0, m);
                    });
                    setDragId(null);
                  }}
                  onDragEnd={() => { setDragId(null); setDragOver(null); }}
                  className={`${b.id === sel ? 'on' : ''}${b.on ? '' : ' off'}${dragOver === b.id ? ' ov' : ''}`}
                >
                  <button className="tn" onClick={() => { setSel(b.id); setExtNav({ tab: 'home', key: Date.now() }); setScrollSig({ id: b.id, key: Date.now() }); }}>
                    <Ic name={t.i} size={17} /><span>{b.title}</span>
                  </button>
                  {b.type === 'hero' ? (
                    <span className="lk" title="Bloco fixo"><Ic name="lock" size={15} /></span>
                  ) : (
                    <>
                      <button className="eye" onClick={() => mutate((d) => { d.blocks[idx].on = !d.blocks[idx].on; })}><Ic name={b.on ? 'eye' : 'eyeoff'} size={15} /></button>
                      <span className="gr"><Ic name="grip" size={16} w={2.8} /></span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <button className="btn2 w mt" onClick={() => setAddOpen((o) => !o)}><Ic name="plus" size={16} /> Adicionar bloco</button>
          {addOpen ? (
            <div className="menu">
              {Object.keys(BLOCK_TYPES).filter((k) => k !== 'hero').map((k) => (
                <button key={k} onClick={() => {
                  const id = `b${uid()}`;
                  const defaults: Record<string, Partial<BlockItem>> = {
                    services: { head: 'Menu de serviços' },
                    team: { head: 'Nossa equipe' },
                    combos: { head: 'Pacotes & Planos', items: [{ tag: 'Oferta', t: 'Combo completo', d: 'Descreva os serviços inclusos.', p: 150, o: 180 }] },
                    whatsapp: { head: 'Atendimento no WhatsApp', body: 'Fale direto com nossa recepção.', items: [{ t: 'Agendar pelo WhatsApp', m: 'Olá! Quero agendar um horário.' }] },
                    gallery: { head: 'Portfólio', items: [{ art: 'corte', t: 'Resultado recente' }] },
                    hours: { head: 'Onde estamos', hours: A.hoursText, amenities: 'Wi-Fi, Café' },
                    testimonials: { head: 'Avaliações', items: [{ n: 'Cliente', t: 'Atendimento pontual e excelente.' }] },
                    coupons: { head: 'Cupons ativos' },
                    faq: { head: 'Perguntas frequentes', items: [{ q: 'Como remarcar um horário?', a: 'Pelo app ou WhatsApp com 2h de antecedência.' }] },
                    about: { head: 'Sobre nós', body: 'Conte a história do seu espaço.' },
                    text: { head: 'Aviso importante', body: 'Escreva aqui.' },
                  };
                  mutate((d) => { d.blocks.push({ id, type: k, title: BLOCK_TYPES[k].l, on: true, ...(defaults[k] || {}) }); });
                  setSel(id);
                  setAddOpen(false);
                  setScrollSig({ id, key: Date.now() });
                }}>
                  <Ic name={BLOCK_TYPES[k].i} size={16} /> {BLOCK_TYPES[k].l}
                </button>
              ))}
            </div>
          ) : null}
          <hr />
          <p className="cap">Atalhos da prévia</p>
          <button className="sc" onClick={() => setExtNav({ tab: 'book', key: Date.now() })}><Ic name="cal" size={17} /> Tela de agendamento</button>
          <button className="sc" onClick={() => setExtNav({ tab: 'bookings', key: Date.now() })}><Ic name="clock" size={17} /> Meus horários</button>
          <button className="sc" onClick={() => setExtNav({ tab: 'home', view: { t: 'wa' }, key: Date.now() })}><Ic name="wa" size={17} /> Testar WhatsApp</button>
        </>
      );
    }

    if (mode === 'dados') {
      return (
        <>
          <div className="ph2"><h2>Modelos &amp; Dados</h2></div>
          <p className="sub">Troque o segmento com 1 clique ou importe a tabela de preços e serviços do seu negócio.</p>
          <div className="presets">
            {(Object.keys(PRESET_META) as NicheKey[]).map((k) => (
              <button key={k} className="preset" onClick={() => {
                const next = structuredClone(PRESET_META[k].app);
                next.name = A.name;
                if (A.whatsapp) next.whatsapp = A.whatsapp;
                mutate(() => {});
                setA(next);
                setSel(next.blocks[0].id);
                setDirty(true);
                flash(`Modelo ${PRESET_META[k].label} aplicado`);
              }}>
                <b>{PRESET_META[k].label}</b>
                <small>{PRESET_META[k].desc}</small>
              </button>
            ))}
          </div>
          <h3>Importar tabela de serviços (PDF)</h3>
          <button className="drop" disabled={impBusy} onClick={() => filePdfRef.current?.click()}>
            <span><Ic name="upload" size={24} /></span>
            <b>{impBusy ? 'Processando…' : 'Enviar PDF da tabela'}</b>
            <small>Lido no servidor Python · extrai serviços, preços e equipe</small>
          </button>
          {impSummary ? (
            <div className="found">
              <div>Negócio</div><div>{impSummary.nome || '—'}</div>
              <div>WhatsApp</div><div>{impSummary.whatsapp || '—'}</div>
              <div>Serviços</div><div>{(impSummary.servicos || []).length}</div>
              <div>Equipe</div><div>{(impSummary.equipe || []).length}</div>
            </div>
          ) : null}
          <h3>Ou cole sua lista do WhatsApp</h3>
          <label className="f">
            <span>Tabela de serviços, durações e equipe</span>
            <textarea rows={6} value={pasteTxt} onChange={(e) => setPasteTxt(e.target.value)} placeholder={'Barbearia Dom Pedro\nWhatsApp: (11) 99999-8888\nCorte Degradê - 40 min - R$ 60\nBarba - 30 min - R$ 45\nEquipe: João, Marcos'} />
          </label>
          <button className="btn2 w mt" disabled={impBusy} onClick={handleTextParse}><Ic name="spark" size={16} /> Gerar app a partir do texto</button>
        </>
      );
    }

    if (mode === 'tema') {
      return (
        <>
          <div className="ph2"><h2>Tema</h2></div>
          <label className="f"><span>Nome do negócio</span><input value={A.name} onChange={(e) => mutate((d) => { d.name = e.target.value; })} /></label>
          <p className="cap">Cor da marca</p>
          <div className="sw">
            {SWATCHES.map((c) => <button key={c} className={A.color.toLowerCase() === c ? 'on' : ''} style={{ background: c }} onClick={() => mutate((d) => { d.color = c; })} />)}
            <input type="color" value={A.color} onChange={(e) => mutate((d) => { d.color = e.target.value; })} />
          </div>
          <p className="cap">Fundo</p>
          <div className="seg">
            {(['claro', 'creme', 'escuro'] as const).map((bg) => (
              <button key={bg} className={A.bg === bg ? 'on' : ''} onClick={() => mutate((d) => { d.bg = bg; })}>{bg[0].toUpperCase() + bg.slice(1)}</button>
            ))}
          </div>
          <p className="cap">Tipografia</p>
          <div className="fonts">
            {([['fraunces', 'Clássica', "'Fraunces',serif"], ['playfair', 'Elegante', "'Playfair Display',serif"], ['poppins', 'Moderna', "'Poppins',sans-serif"]] as const).map(([fk, fl, ff]) => (
              <button key={fk} className={A.font === fk ? 'on' : ''} onClick={() => mutate((d) => { d.font = fk; })}>
                <b style={{ fontFamily: ff }}>Aa</b><small>{fl}</small>
              </button>
            ))}
          </div>
          <label className="f"><span>Cantos arredondados: {A.radius} px</span><input type="range" min={0} max={24} value={A.radius} onChange={(e) => mutate((d) => { d.radius = +e.target.value; })} /></label>
          <p className="cap">Imagem de capa</p>
          <div className="th">
            {COVER_ARTS.concat((A.covers || []).map((_, idx) => `img:${idx}`)).map((c) => (
              <button key={c} className={A.cover === c ? 'on' : ''} onClick={() => mutate((d) => { d.cover = c; })}>
                {c.startsWith('img:') ? <img src={A.covers[+c.slice(4)]} alt="" /> : <span dangerouslySetInnerHTML={{ __html: artSvg(c.slice(4), A.color) }} />}
              </button>
            ))}
            <button className="up" onClick={() => { setPendImg({ k: 'cover' }); fileImgRef.current?.click(); }}><Ic name="upload" size={20} /></button>
          </div>
          <p className="cap">Ícone do app</p>
          <div className="icn"><div style={{ background: A.color }}>{(A.name || 'A').trim().charAt(0).toUpperCase()}</div><small>Usado na tela inicial ao instalar o PWA.</small></div>
          <label className="f"><span>Endereço</span><input value={A.address} onChange={(e) => mutate((d) => { d.address = e.target.value; })} /></label>
          <label className="f"><span>Horário resumido</span><input value={A.hoursText} onChange={(e) => mutate((d) => { d.hoursText = e.target.value; })} /></label>
          <label className="f"><span>Suporte (no Menu)</span><textarea rows={2} value={A.support} onChange={(e) => mutate((d) => { d.support = e.target.value; })} /></label>
        </>
      );
    }

    if (mode === 'servicos') {
      const conf = bookings.filter((b) => b.status === 'Confirmado' || b.status === 'Concluído');
      const rev = conf.reduce((s, b) => s + (+b.total || 0), 0);
      return (
        <>
          <div className="ph2"><h2>Serviços &amp; Regras</h2></div>
          <div className="kp">
            <div><small>Confirmado</small><b>{money(rev)}</b></div>
            <div><small>Agendados</small><b>{conf.length}</b></div>
            <div><small>Ticket médio</small><b>{money(conf.length ? rev / conf.length : 0)}</b></div>
          </div>

          <h3>Catálogo de Serviços</h3>
          {A.services.map((s, i) => (
            <div key={s.id} className="pr">
              <button className="im" onClick={() => { setPendImg({ k: 'serv', i }); fileImgRef.current?.click(); }}>
                {s.img ? <img src={s.img} alt="" /> : <span dangerouslySetInnerHTML={{ __html: artSvg(s.art || 'corte', A.color) }} />}
                <span>Trocar</span>
              </button>
              <div>
                <label className="f"><span>Nome</span><input value={s.name} onChange={(e) => mutate((d) => { d.services[i].name = e.target.value; })} /></label>
                <div className="g3">
                  <label className="f"><span>Preço (R$)</span><input type="number" value={s.price ?? ''} onChange={(e) => mutate((d) => { d.services[i].price = +e.target.value || 0; })} /></label>
                  <label className="f"><span>De (R$)</span><input type="number" value={s.old ?? ''} onChange={(e) => mutate((d) => { d.services[i].old = e.target.value === '' ? null : +e.target.value; })} /></label>
                  <label className="f"><span>Min</span><input type="number" value={s.dur || 30} onChange={(e) => mutate((d) => { d.services[i].dur = Math.max(15, +e.target.value || 30); })} /></label>
                </div>
                <label className="f"><span>Categoria</span><input value={s.cat} onChange={(e) => mutate((d) => { d.services[i].cat = e.target.value; })} /></label>
                <label className="f"><span>Descrição</span><textarea rows={2} value={s.desc} onChange={(e) => mutate((d) => { d.services[i].desc = e.target.value; })} /></label>
              </div>
              <button className="x" onClick={() => mutate((d) => { d.services.splice(i, 1); })}><Ic name="trash" size={16} /></button>
            </div>
          ))}
          <button className="btn2 w mt" onClick={() => mutate((d) => { d.services.push({ id: `s${uid()}`, name: 'Novo serviço', cat: 'Serviços', price: 60, old: null, dur: 30, art: 'corte', desc: '' }); })}><Ic name="plus" size={16} /> Adicionar serviço</button>

          <h3>Equipe / Profissionais</h3>
          {A.team.map((p, i) => (
            <div key={p.id} className="it">
              <button className="x" onClick={() => mutate((d) => { d.team.splice(i, 1); })}><Ic name="trash" size={16} /></button>
              <div className="g2">
                <label className="f"><span>Nome</span><input value={p.name} onChange={(e) => mutate((d) => { d.team[i].name = e.target.value; })} /></label>
                <label className="f"><span>Especialidade</span><input value={p.role} onChange={(e) => mutate((d) => { d.team[i].role = e.target.value; })} /></label>
              </div>
              <div className="g2">
                <label className="f"><span>Nota</span><input value={p.rate} onChange={(e) => mutate((d) => { d.team[i].rate = e.target.value; })} /></label>
                <label className="f"><span>Cor avatar</span><input type="color" value={p.color || A.color} onChange={(e) => mutate((d) => { d.team[i].color = e.target.value; })} /></label>
              </div>
              <button className="btn2 w mt" style={{ minHeight: 38, fontSize: 13 }} onClick={() => { setPendImg({ k: 'pro', i }); fileImgRef.current?.click(); }}>
                <Ic name="image" size={15} /> {p.img ? 'Trocar foto' : 'Enviar foto'}
              </button>
            </div>
          ))}
          <button className="btn2 w mt" onClick={() => mutate((d) => { d.team.push({ id: `t${uid()}`, name: 'Novo profissional', role: 'Especialista', rate: '5.0', color: A.color }); })}><Ic name="plus" size={16} /> Adicionar profissional</button>

          <div className="card mt">
            <label className="sw2">
              <span>Permitir "Sem preferência"<small>Cliente escolhe o primeiro horário livre</small></span>
              <input type="checkbox" checked={A.allowAnyPro !== false} onChange={(e) => mutate((d) => { d.allowAnyPro = e.target.checked; })} />
            </label>
          </div>

          <h3>Canais &amp; WhatsApp</h3>
          <div className="card">
            <label className="sw2"><span>Agendamento direto no App<small>Confirma direto na agenda do sistema</small></span><input type="checkbox" checked={A.channels.app !== false} onChange={(e) => mutate((d) => { d.channels.app = e.target.checked; })} /></label>
            <label className="sw2"><span>Agendamento via WhatsApp<small>Envia resumo formatado no WhatsApp</small></span><input type="checkbox" checked={A.channels.wa !== false} onChange={(e) => mutate((d) => { d.channels.wa = e.target.checked; })} /></label>
            <label className="sw2"><span>Botão flutuante do WhatsApp<small>Ícone verde rápido no app</small></span><input type="checkbox" checked={A.channels.fab !== false} onChange={(e) => mutate((d) => { d.channels.fab = e.target.checked; })} /></label>
          </div>
          <label className="f"><span>WhatsApp (com DDD)</span><input value={A.whatsapp} onChange={(e) => mutate((d) => { d.whatsapp = e.target.value; })} placeholder="(11) 99999-0000" /></label>
          <label className="f"><span>Mensagem padrão do WhatsApp</span><textarea rows={4} value={A.channels.waTpl} onChange={(e) => mutate((d) => { d.channels.waTpl = e.target.value; })} /></label>
          <p className="cap" style={{ marginTop: 6 }}>Variáveis: {'{cliente}, {servicos}, {profissional}, {data}, {hora}, {valor}'}</p>

          <h3>Horários de atendimento</h3>
          <div className="days">
            {WDAYS.map((wd, idx) => (
              <button key={wd} className={A.schedule.days.includes(idx) ? 'on' : ''} onClick={() => mutate((d) => {
                const i = d.schedule.days.indexOf(idx);
                if (i < 0) { d.schedule.days.push(idx); d.schedule.days.sort(); }
                else if (d.schedule.days.length > 1) d.schedule.days.splice(i, 1);
              })}>{wd}</button>
            ))}
          </div>
          <div className="g3">
            <label className="f"><span>Abre às</span><input type="time" value={A.schedule.open} onChange={(e) => mutate((d) => { d.schedule.open = e.target.value; })} /></label>
            <label className="f"><span>Fecha às</span><input type="time" value={A.schedule.close} onChange={(e) => mutate((d) => { d.schedule.close = e.target.value; })} /></label>
            <label className="f"><span>Intervalo</span><select value={A.schedule.step} onChange={(e) => mutate((d) => { d.schedule.step = +e.target.value; })}>{[15, 30, 45, 60].map((n) => <option key={n} value={n}>{n} min</option>)}</select></label>
          </div>

          <h3>Pagamento</h3>
          <div className="card">
            <label className="sw2"><span>Pagar no local<small>Dinheiro, Pix ou maquininha</small></span><input type="checkbox" checked={A.pay.local} onChange={(e) => mutate((d) => { d.pay.local = e.target.checked; })} /></label>
            <label className="sw2"><span>Sinal via Pix<small>Reserva mediante sinal</small></span><input type="checkbox" checked={A.pay.pix} onChange={(e) => mutate((d) => { d.pay.pix = e.target.checked; })} /></label>
            <label className="sw2"><span>Cartão no app<small>Pagamento antecipado</small></span><input type="checkbox" checked={A.pay.card} onChange={(e) => mutate((d) => { d.pay.card = e.target.checked; })} /></label>
          </div>
          {A.pay.pix ? <label className="f"><span>Percentual do sinal Pix (%)</span><input type="number" value={A.pay.pixPct || 30} onChange={(e) => mutate((d) => { d.pay.pixPct = +e.target.value || 30; })} /></label> : null}

          <h3>Cupons</h3>
          {A.coupons.map((c, i) => (
            <div key={i} className="cpn">
              <input className="in" value={c.code} onChange={(e) => mutate((d) => { d.coupons[i].code = e.target.value.toUpperCase().replace(/\s/g, ''); })} />
              <input className="in" type="number" value={c.off} onChange={(e) => mutate((d) => { d.coupons[i].off = +e.target.value || 0; })} />
              <button className="x" onClick={() => mutate((d) => { d.coupons.splice(i, 1); })}><Ic name="trash" size={16} /></button>
            </div>
          ))}
          <button className="btn2 w mt" onClick={() => mutate((d) => { d.coupons.push({ code: `NOVO${d.coupons.length + 1}`, off: 10 }); })}><Ic name="plus" size={16} /> Adicionar cupom</button>

          <h3>Programa de Fidelidade</h3>
          <div className="card">
            <label className="sw2">
              <span>Cartão fidelidade ativo<small>Cliente junta carimbos e ganha desconto</small></span>
              <input type="checkbox" checked={A.loyalty?.enabled !== false} onChange={(e) => mutate((d) => { d.loyalty = { enabled: e.target.checked, stampsNeeded: d.loyalty?.stampsNeeded || 5, rewardTitle: d.loyalty?.rewardTitle || '50% OFF no próximo serviço', rewardPct: d.loyalty?.rewardPct || 50 }; })} />
            </label>
          </div>
          {A.loyalty?.enabled !== false ? (
            <>
              <div className="g2">
                <label className="f"><span>Carimbos p/ prêmio</span><input type="number" min={2} max={20} value={A.loyalty?.stampsNeeded || 5} onChange={(e) => mutate((d) => { d.loyalty = { enabled: true, stampsNeeded: Math.max(2, +e.target.value || 5), rewardTitle: d.loyalty?.rewardTitle || '50% OFF no próximo serviço', rewardPct: d.loyalty?.rewardPct || 50 }; })} /></label>
                <label className="f"><span>Desconto (%)</span><input type="number" min={5} max={100} value={A.loyalty?.rewardPct || 50} onChange={(e) => mutate((d) => { d.loyalty = { enabled: true, stampsNeeded: d.loyalty?.stampsNeeded || 5, rewardTitle: d.loyalty?.rewardTitle || '50% OFF no próximo serviço', rewardPct: Math.max(5, Math.min(100, +e.target.value || 50)) }; })} /></label>
              </div>
              <label className="f"><span>Nome do prêmio</span><input value={A.loyalty?.rewardTitle || '50% OFF no próximo serviço'} onChange={(e) => mutate((d) => { d.loyalty = { enabled: true, stampsNeeded: d.loyalty?.stampsNeeded || 5, rewardTitle: e.target.value, rewardPct: d.loyalty?.rewardPct || 50 }; })} /></label>
            </>
          ) : null}
        </>
      );
    }

    if (mode === 'agenda') {
      const list = bookings.filter((b) => bfilter === 'Todos' || b.status === bfilter);
      const conf = bookings.filter((b) => b.status === 'Confirmado' || b.status === 'Concluído');
      const stc: Record<string, string> = { Confirmado: 'ok', Concluído: 'ok', Pendente: 'wa', Cancelado: 'no' };
      return (
        <>
          <div className="ph2">
            <h2>Agenda (Resumo)</h2>
            <Link className="btn2" style={{ minHeight: 36, padding: '6px 12px', fontSize: 13 }} to="/painel">Painel completo →</Link>
          </div>
          <div className="note" style={{ marginTop: 0, marginBottom: 12 }}>
            Para lançar entradas de balcão, marcar pagamentos e gerenciar clientes, use o <Link to="/painel" style={{ fontWeight: 700, color: 'var(--acct)' }}>Painel Admin da Empresa</Link>.
          </div>
          <div className="kp">
            <div><small>Confirmados</small><b>{money(conf.reduce((s, b) => s + (+b.total || 0), 0))}</b></div>
            <div><small>Pendentes</small><b>{bookings.filter((b) => b.status === 'Pendente').length}</b></div>
            <div><small>Total</small><b>{bookings.length}</b></div>
          </div>
          <div className="fl">
            {['Todos', 'Confirmado', 'Pendente', 'Concluído', 'Cancelado'].map((f) => (
              <button key={f} className={bfilter === f ? 'on' : ''} onClick={() => setBfilter(f)}>{f}</button>
            ))}
          </div>
          {list.length ? list.map((b) => {
            const href = waUrl(b.customer_phone || A.whatsapp, `Olá, ${b.customer_name}! Lembrando do seu horário em ${A.name} dia ${fmtDate(b.booking_date)} às ${b.booking_time} (${b.services_text}). Podemos confirmar?`);
            return (
              <div key={b.id} className="ord">
                <header><b>{b.code} · {b.customer_name}</b><span>{money(b.total)}</span></header>
                <p>{b.services_text} ({fmtDur(b.duration_min)})<br />{b.pro_name} · {fmtDate(b.booking_date)} às {b.booking_time}{b.customer_phone ? ` · ${b.customer_phone}` : ''}</p>
                <footer>
                  <span className={`tag ${stc[b.status] || ''}`}>{b.status}</span>
                  <span className={`tag ${b.channel === 'WhatsApp' ? 'zap' : 'ch'}`}>{b.channel}</span>
                  {href ? <a className="bwa" href={href} target="_blank" rel="noopener noreferrer"><Ic name="wa" size={14} /> Lembrar</a> : null}
                  <select value={b.status} style={{ marginLeft: 'auto' }} onChange={async (e) => {
                    const status = e.target.value;
                    await api(`/api/v1/me/bookings/${b.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
                    setBookings((prev) => prev.map((x) => (x.id === b.id ? { ...x, status } : x)));
                  }}>
                    {['Confirmado', 'Pendente', 'Concluído', 'Cancelado'].map((s) => <option key={s}>{s}</option>)}
                  </select>
                </footer>
              </div>
            );
          }) : <div className="empty">Nenhum agendamento real ainda. Publique e teste a rota /{tenant.slug}!</div>}
        </>
      );
    }

    if (mode === 'push') {
      return (
        <>
          <div className="ph2"><h2>Notificações &amp; Lembretes</h2></div>
          <p className="sub">Teste notificações na prévia do celular ou copie o texto pronto para o WhatsApp.</p>
          <p className="cap">Modelos rápidos</p>
          <div className="tpl">
            {PUSH_TPLS.map((t, i) => (
              <button key={i} onClick={() => setDraftPush({ ...draftPush, t: t[1], m: t[2], aud: t[3] })}>{t[0]}</button>
            ))}
          </div>
          <label className="f"><span>Título</span><input value={draftPush.t} maxLength={60} onChange={(e) => setDraftPush({ ...draftPush, t: e.target.value })} /></label>
          <label className="f"><span>Mensagem</span><textarea rows={3} value={draftPush.m} maxLength={180} onChange={(e) => setDraftPush({ ...draftPush, m: e.target.value })} /></label>
          <label className="f"><span>Público</span><select value={draftPush.aud} onChange={(e) => setDraftPush({ ...draftPush, aud: e.target.value })}>{['Todos os clientes', 'Agendados hoje', 'Inativos há +30 dias', 'Clube / VIP'].map((a) => <option key={a}>{a}</option>)}</select></label>
          <label className="f"><span>Agendar (vazio = agora)</span><input type="datetime-local" value={draftPush.when} onChange={(e) => setDraftPush({ ...draftPush, when: e.target.value })} /></label>
          <div className="row mt">
            <button className="btn2" onClick={() => {
              if (!draftPush.t.trim()) return flash('Escreva um título');
              setPushBanner({ title: draftPush.t, message: draftPush.m, key: Date.now() });
            }}><Ic name="phone" size={16} /> Testar na prévia</button>
            <button className="btn2" onClick={() => {
              const txt = `${draftPush.t}\n\n${draftPush.m}`.trim();
              if (!txt) return flash('Escreva uma mensagem');
              navigator.clipboard?.writeText(txt);
              flash('Copiado para WhatsApp');
            }}><Ic name="copy" size={16} /> Copiar p/ Whats</button>
          </div>
          <button className="bp w mt" onClick={async () => {
            if (!draftPush.t.trim()) return flash('Escreva um título');
            const created = await api<PushItem>('/api/v1/me/push', {
              method: 'POST',
              body: JSON.stringify({
                title: draftPush.t,
                message: draftPush.m,
                audience: draftPush.aud,
                scheduled_for: draftPush.when ? new Date(draftPush.when).toISOString() : null,
              }),
            });
            setPushes((p) => [created, ...p]);
            if (created.status === 'Enviada') setPushBanner({ title: created.title, message: created.message, key: Date.now() });
            setDraftPush({ t: '', m: '', aud: 'Todos os clientes', when: '' });
            flash('Campanha registrada');
          }}><Ic name="bell" size={16} /> {draftPush.when ? 'Agendar' : 'Enviar'}</button>

          <h3>Histórico</h3>
          {pushes.length ? pushes.map((p) => (
            <div key={p.id} className="hist"><b>{p.title}</b><p>{p.message}</p><small>{p.status} · {p.audience} · {ago(p.created_at)}</small></div>
          )) : <div className="empty">Nenhuma notificação registrada.</div>}
        </>
      );
    }

    // publicar
    const ck: Array<[string, boolean]> = [
      ['Empresa ativa (não bloqueada)', tenant.status === 'active'],
      ['Nome e ícone configurados', !!A.name],
      ['Pelo menos 1 serviço cadastrado', A.services.some((s) => +s.price >= 0 && +s.dur > 0)],
      ['WhatsApp configurado', !!waClean(A.whatsapp)],
      ['Pelo menos 1 canal de agendamento ativo', !!(A.channels.app || A.channels.wa)],
      ['Endereço e horários preenchidos', !!(A.address && A.hoursText)],
    ];
    return (
      <>
        <div className="ph2"><h2>Publicar no Subdomínio</h2></div>
        <p className="sub">{ck.filter((c) => c[1]).length} de {ck.length} itens prontos.</p>
        <ul className="ck">{ck.map(([label, ok]) => <li key={label} className={ok ? 'y' : 'n'}><i><Ic name={ok ? 'check' : 'minus'} size={13} w={3} /></i>{label}</li>)}</ul>

        <label className="f">
          <span>Rota da sua empresa</span>
          <input value={slugInput} onChange={(e) => setSlugInput(slugify(e.target.value))} placeholder="sua-empresa" />
        </label>
        <div className="slugprev">
          URL pública: <b>{window.location.origin}/{slugInput || tenant.slug}</b>
        </div>
        <div className="row mt">
          <button className="btn2" disabled={saving} onClick={() => saveDraft(A, slugInput)}>{saving ? 'Salvando…' : 'Salvar rota'}</button>
          <button className="bp" disabled={publishing || tenant.status === 'blocked'} onClick={publishNow}>
            <Ic name="rocket" size={16} /> {publishing ? 'Publicando…' : tenant.published ? 'Atualizar no ar' : 'Publicar agora'}
          </button>
        </div>

        {tenant.published ? (
          <div className="tg">
            <header><i><Ic name="globe" size={20} /></i><div><b>Aplicativo publicado!</b><small>{liveUrl}</small></div></header>
            <div className="row">
              <a className="bp" href={liveUrl} target="_blank" rel="noopener noreferrer">Abrir app público</a>
              <button className="btn2" onClick={() => { navigator.clipboard?.writeText(liveUrl); flash('Link copiado'); }}><Ic name="copy" size={16} /> Copiar link</button>
            </div>
            <button className="btn2 w mt" onClick={unpublishNow}>Tirar do ar temporariamente</button>
          </div>
        ) : null}
      </>
    );
  };

  const scrColors = SBC[A.bg] || SBC.creme;
  const [fw, fh] = FR[dev];

  return (
    <div className={`ed${mode !== 'editor' ? ' wide' : ''}`}>
      <nav className="rail" aria-label="Seções">
        {([
          ['editor', 'Editor', 'grid'],
          ['dados', 'Dados', 'db'],
          ['tema', 'Tema', 'palette'],
          ['servicos', 'Serviços', 'scis'],
          ['agenda', 'Agenda', 'cal'],
          ['push', 'Push', 'bell'],
          ['publicar', 'Publicar', 'rocket'],
        ] as Array<[Mode, string, string]>).map(([id, label, icon]) => (
          <button key={id} className={mode === id ? 'on' : ''} onClick={() => setMode(id)}>
            <Ic name={icon} size={21} />{label}
          </button>
        ))}
      </nav>

      <aside id="left">{renderLeft()}</aside>

      <section className="stage">
        <div className="tb">
          <div className="segb" role="group" aria-label="Dispositivo">
            {([['phone', 'Celular', 'phone'], ['tablet', 'Tablet', 'tablet'], ['web', 'Web', 'monitor']] as Array<[Dev, string, string]>).map(([d, l, i]) => (
              <button key={d} className={dev === d ? 'on' : ''} onClick={() => setDev(d)}><Ic name={i} size={16} />{l}</button>
            ))}
          </div>
          <div className="segb">
            <button disabled={!hist.length} onClick={undo} title="Desfazer (Ctrl+Z)"><Ic name="undo" size={16} /> Desfazer</button>
            <button disabled={saving} onClick={() => saveDraft()}>{saving ? 'Salvando…' : dirty ? 'Salvar*' : 'Salvo'}</button>
          </div>
          <div className="segb">
            <button className="pubbtn" disabled={publishing || tenant.status === 'blocked'} onClick={publishNow}>
              <Ic name="rocket" size={15} /> {publishing ? 'Publicando…' : tenant.published ? 'Atualizar no ar' : 'Publicar'}
            </button>
            {tenant.published && tenant.status === 'active' ? (
              <a href={liveUrl} target="_blank" rel="noopener noreferrer">Abrir /{tenant.slug}</a>
            ) : null}
            <Link to="/painel">Painel / Entradas</Link>
            {user.role === 'superadmin' ? <Link to="/admin">Super Admin</Link> : null}
            <button onClick={() => { setToken(null); onLogout(); nav('/login'); }}>Sair</button>
          </div>
        </div>

        {tenant.status === 'blocked' ? (
          <div className="note err" style={{ margin: '10px 16px 0' }}>
            <b>Conta bloqueada pela administração:</b> {tenant.blocked_reason || 'Entre em contato com o suporte.'}
          </div>
        ) : null}

        <div id="dev" ref={devBoxRef}>
          <div id="fwrap" style={{ width: fw * scale, height: fh * scale }}>
            <div id="frame" className={dev === 'phone' ? '' : dev} style={{ width: fw, height: fh, transform: `scale(${scale})` }}>
              <div className="br"><b></b><b></b><b></b><span>{window.location.host}/{tenant.slug}</span></div>
              <div id="scr" style={{ background: scrColors[0], color: scrColors[1] }}>
                <div className="sb">
                  <span>9:41</span><span className="nt"></span>
                  <i>
                    <svg width="17" height="11" viewBox="0 0 17 11" fill="currentColor"><rect x="0" y="7" width="3" height="4" rx="1"/><rect x="4.5" y="5" width="3" height="6" rx="1"/><rect x="9" y="2.5" width="3" height="8.5" rx="1"/><rect x="13.5" y="0" width="3" height="11" rx="1"/></svg>
                    <svg width="16" height="11" viewBox="0 0 16 11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M1 4a10 10 0 0 1 14 0M3.5 6.5a6.5 6.5 0 0 1 9 0M6 9a3 3 0 0 1 4 0"/></svg>
                    <svg width="25" height="12" viewBox="0 0 25 12" fill="none"><rect x=".5" y=".5" width="21" height="11" rx="3.5" stroke="currentColor" opacity=".45"/><rect x="2" y="2" width="16" height="8" rx="2" fill="currentColor"/><rect x="23" y="4" width="1.6" height="4" rx=".8" fill="currentColor" opacity=".45"/></svg>
                  </i>
                </div>
                <div id="phone">
                  <PhoneApp
                    config={A}
                    mode="preview"
                    selectedBlockId={mode === 'editor' ? sel : null}
                    onSelectBlock={(id) => { setSel(id); setMode('editor'); }}
                    previewBookings={bookings}
                    onPreviewBooking={(b) => { setBookings((prev) => [b, ...prev]); flash(`Teste ${b.code} criado na prévia`); }}
                    onPreviewCancel={(code) => setBookings((prev) => prev.map((x) => (x.code === code ? { ...x, status: 'Cancelado' } : x)))}
                    pushBanner={pushBanner}
                    externalNav={extNav}
                    scrollBlockSignal={scrollSig}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
        <p className="foot">Rota da empresa: <b>{liveUrl}</b> · Status: <b>{tenant.status === 'active' ? 'Ativa' : tenant.status === 'blocked' ? 'Bloqueada' : 'Pendente'}</b></p>
      </section>

      {renderRight()}

      {toast ? <div className="etoast">{toast}</div> : null}
      <input ref={fileImgRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={handleUploadImg} />
      <input ref={filePdfRef} type="file" accept="application/pdf,.pdf" hidden onChange={handlePdfUpload} />
    </div>
  );
}
