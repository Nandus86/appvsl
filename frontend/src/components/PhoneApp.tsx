import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { artSvg } from '../lib/artSvg';
import { ic } from '../lib/icons';
import { BLOCK_TYPES } from '../lib/presets';
import type { AppConfig, BlockItem, BookingRecord, CustomerFieldsConfig, CustomerProfile, LoyaltyConfig, ServiceItem, TeamMember } from '../lib/types';
import { fmtDate, fmtDur, money, waClean, waUrl } from '../lib/utils';

interface PhoneAppProps {
  config: AppConfig;
  mode: 'preview' | 'live';
  slug?: string;
  selectedBlockId?: string | null;
  onSelectBlock?: (id: string) => void;
  previewBookings?: BookingRecord[];
  onPreviewBooking?: (b: BookingRecord) => void;
  onPreviewCancel?: (code: string) => void;
  pushBanner?: { title: string; message: string; key: number } | null;
  externalNav?: { tab: 'home' | 'servs' | 'book' | 'bookings' | 'menu'; view?: any; key: number } | null;
  scrollBlockSignal?: { id: string; key: number } | null;
}

const BG_MAP: Record<string, [string, string, string, string, string]> = {
  claro: ['#ffffff', '#f7f7f5', '#1b1b1b', '#6b6b66', '#e8e8e4'],
  creme: ['#fbf6ef', '#ffffff', '#23201b', '#71695e', '#ebe2d5'],
  escuro: ['#15120f', '#221d19', '#f4eee7', '#aca295', '#383029'],
};

const FONT_MAP: Record<string, string> = {
  fraunces: "'Fraunces',Georgia,serif",
  playfair: "'Playfair Display',Georgia,serif",
  poppins: "'Poppins',system-ui,sans-serif",
};

function Ic({ name, size = 18, w = 1.8 }: { name: string; size?: number; w?: number }) {
  return <span style={{ display: 'inline-grid', placeItems: 'center' }} dangerouslySetInnerHTML={{ __html: ic(name, size, w) }} />;
}

function QrDemo() {
  const rects: React.ReactNode[] = [];
  let seed = 13;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const fin = (x: number, y: number) => {
    for (const [a, b] of [[0, 0], [14, 0], [0, 14]]) {
      const i = x - a, j = y - b;
      if (i >= -1 && j >= -1 && i <= 7 && j <= 7) {
        if (i < 0 || j < 0 || i > 6 || j > 6) return false;
        return i === 0 || i === 6 || j === 0 || j === 6 || (i >= 2 && i <= 4 && j >= 2 && j <= 4);
      }
    }
    return null;
  };
  for (let y = 0; y < 21; y++) {
    for (let x = 0; x < 21; x++) {
      const f = fin(x, y);
      if (f === null ? rnd() > 0.52 : f) {
        rects.push(<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" />);
      }
    }
  }
  return <svg className="qr" viewBox="0 0 21 21" fill="#111" shapeRendering="crispEdges">{rects}</svg>;
}

export const PhoneApp: React.FC<PhoneAppProps> = ({
  config: A,
  mode,
  slug,
  selectedBlockId,
  onSelectBlock,
  previewBookings = [],
  onPreviewBooking,
  onPreviewCancel,
  pushBanner,
  externalNav,
  scrollBlockSignal,
}) => {
  const storageKey = mode === 'live' && slug ? `agendapp.live.${slug}` : 'agendapp.preview.phone';
  const custTokenKey = mode === 'live' && slug ? `agendapp.cust.${slug}` : '';
  const [tab, setTab] = useState<'home' | 'servs' | 'book' | 'bookings' | 'menu'>('home');
  const [view, setView] = useState<any>(null);
  const [custToken, setCustToken] = useState<string>(() => (custTokenKey ? localStorage.getItem(custTokenKey) || '' : ''));
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [authForm, setAuthForm] = useState({ name: '', phone: '', password: '', email: '' });
  const [authBusy, setAuthBusy] = useState(false);
  const [liveCustFields, setLiveCustFields] = useState<CustomerFieldsConfig | null>(null);
  const [profileForm, setProfileForm] = useState<{
    name: string;
    email: string;
    birth_date: string;
    cpf: string;
    instagram: string;
    address: string;
    referral_source: string;
    preferences: string;
    allergies: string;
    extra_answers: Record<string, string>;
  }>({
    name: '',
    email: '',
    birth_date: '',
    cpf: '',
    instagram: '',
    address: '',
    referral_source: '',
    preferences: '',
    allergies: '',
    extra_answers: {},
  });
  const [profileBusy, setProfileBusy] = useState(false);
  const [custPassword, setCustPassword] = useState('');
  const [useReward, setUseReward] = useState(false);
  const [resched, setResched] = useState<{ b: BookingRecord; date: string; time: string; proId: string; slots: Array<{ time: string; busy: boolean }>; loading: boolean; busy: boolean } | null>(null);
  const [bag, setBag] = useState<string[]>(() => {
    try {
      const s = JSON.parse(localStorage.getItem(storageKey) || 'null');
      return Array.isArray(s?.bag) ? s.bag : [];
    } catch { return []; }
  });
  const [fav, setFav] = useState<string[]>(() => {
    try {
      const s = JSON.parse(localStorage.getItem(storageKey) || 'null');
      return Array.isArray(s?.fav) ? s.fav : [];
    } catch { return []; }
  });
  const [savedCodes, setSavedCodes] = useState<string[]>(() => {
    try {
      const s = JSON.parse(localStorage.getItem(storageKey) || 'null');
      return Array.isArray(s?.codes) ? s.codes : [];
    } catch { return []; }
  });
  const [liveBookings, setLiveBookings] = useState<BookingRecord[]>([]);
  const [cat, setCat] = useState('Todos');
  const [coupon, setCoupon] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [proId, setProId] = useState('any');
  const [dateIso, setDateIso] = useState('');
  const [timeSlot, setTimeSlot] = useState('');
  const [liveSlots, setLiveSlots] = useState<Array<{ time: string; busy: boolean }> | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [openFaq, setOpenFaq] = useState<Record<string, boolean>>({});
  const [waMsg, setWaMsg] = useState('');
  const [form, setForm] = useState({ name: '', phone: '', note: '', method: 'local' });
  const [toastMsg, setToastMsg] = useState('');
  const [showPush, setShowPush] = useState<{ title: string; message: string } | null>(null);

  const mainRef = useRef<HTMLDivElement>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? '' : cur)), 2400);
  };

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ bag, fav, codes: savedCodes }));
    } catch { /* ignore */ }
  }, [bag, fav, savedCodes, storageKey]);

  useEffect(() => {
    if (pushBanner) {
      setShowPush({ title: pushBanner.title, message: pushBanner.message });
      const t = setTimeout(() => setShowPush(null), 6000);
      return () => clearTimeout(t);
    }
  }, [pushBanner]);

  useEffect(() => {
    if (externalNav) {
      setTab(externalNav.tab);
      setView(externalNav.view || null);
    }
  }, [externalNav]);

  useEffect(() => {
    if (scrollBlockSignal && mainRef.current) {
      const el = mainRef.current.querySelector(`[data-bid="${scrollBlockSignal.id}"]`) as HTMLElement | null;
      if (el) {
        mainRef.current.scrollTo({ top: Math.max(0, el.offsetTop - 12), behavior: 'smooth' });
      }
    }
  }, [scrollBlockSignal]);

  const hex = /^#[0-9a-f]{6}$/i.test(A.color || '') ? A.color : '#9a5b25';
  const bgArr = BG_MAP[A.bg] || BG_MAP.creme;
  const dk = A.bg === 'escuro';
  const rootStyle = {
    '--b': hex,
    '--bg': bgArr[0],
    '--card': bgArr[1],
    '--ink': bgArr[2],
    '--mut': bgArr[3],
    '--ln': bgArr[4],
    '--r': `${+A.radius || 0}px`,
    '--hf': FONT_MAP[A.font] || FONT_MAP.fraunces,
    '--hc': dk ? `color-mix(in srgb,${hex} 48%,#fff)` : hex,
    '--bt': `color-mix(in srgb,${hex} ${dk ? '30' : '12'}%,transparent)`,
  } as React.CSSProperties;

  const services = A.services || [];
  const team = A.team || [];
  const canApp = !A.channels || A.channels.app !== false;
  const canWa = Boolean(A.channels && A.channels.wa !== false && waClean(A.whatsapp));

  const openDates = useMemo(() => {
    const days = Array.isArray(A.schedule?.days) ? A.schedule.days : [1, 2, 3, 4, 5, 6];
    const out: Array<{ iso: string; wd: string; day: number }> = [];
    const now = new Date();
    for (let i = 0; i < 14; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      if (!days.includes(d.getDay())) continue;
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      out.push({ iso, wd: i === 0 ? 'Hoje' : d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', ''), day: d.getDate() });
    }
    return out;
  }, [A.schedule?.days]);

  useEffect(() => {
    if (!openDates.find((x) => x.iso === dateIso)) {
      setDateIso(openDates[0]?.iso || '');
    }
  }, [openDates, dateIso]);

  useEffect(() => {
    if (proId !== 'any' && !team.find((p) => p.id === proId)) {
      setProId(A.allowAnyPro !== false ? 'any' : (team[0]?.id || 'any'));
    }
  }, [team, proId, A.allowAnyPro]);

  // Fetch real slots in live mode when on book tab
  useEffect(() => {
    if (mode !== 'live' || !slug || tab !== 'book' || !dateIso) return;
    let alive = true;
    setSlotsLoading(true);
    api<{ slots: Array<{ time: string; busy: boolean }> }>(`/api/v1/public/${slug}/slots?date=${dateIso}&pro_id=${encodeURIComponent(proId)}`)
      .then((res) => {
        if (!alive) return;
        setLiveSlots(res.slots);
        if (!res.slots.find((x) => x.time === timeSlot && !x.busy)) {
          setTimeSlot(res.slots.find((x) => !x.busy)?.time || '');
        }
      })
      .catch(() => { if (alive) setLiveSlots([]); })
      .finally(() => { if (alive) setSlotsLoading(false); });
    return () => { alive = false; };
  }, [mode, slug, tab, dateIso, proId]);

  // Hydrate customer account & bookings when logged in
  const hydrateCustomer = async (tok: string) => {
    if (mode !== 'live' || !slug || !tok) return;
    try {
      const res = await api<{ customer: CustomerProfile; loyalty: LoyaltyConfig; customer_fields?: CustomerFieldsConfig; bookings: BookingRecord[] }>(
        `/api/v1/public/${slug}/customers/me`,
        { headers: { Authorization: `Bearer ${tok}` } },
      );
      setCustomer(res.customer);
      if (res.customer_fields) setLiveCustFields(res.customer_fields);
      setLiveBookings(res.bookings);
      setForm((f) => ({
        ...f,
        name: f.name || res.customer.name,
        phone: f.phone || res.customer.phone,
      }));
    } catch {
      if (custTokenKey) localStorage.removeItem(custTokenKey);
      setCustToken('');
      setCustomer(null);
    }
  };

  useEffect(() => {
    if (custToken) hydrateCustomer(custToken);
  }, [custToken, mode, slug]);

  // Fetch live bookings status by saved codes when not logged in as customer
  useEffect(() => {
    if (mode !== 'live' || !slug || tab !== 'bookings') return;
    if (custToken) {
      hydrateCustomer(custToken);
      return;
    }
    if (!savedCodes.length) return;
    api<BookingRecord[]>(`/api/v1/public/${slug}/bookings?codes=${encodeURIComponent(savedCodes.join(','))}`)
      .then(setLiveBookings)
      .catch(() => {});
  }, [mode, slug, tab, savedCodes, custToken]);

  // Fetch slots when rescheduling
  useEffect(() => {
    if (mode !== 'live' || !slug || view?.t !== 'reschedule' || !resched?.date) return;
    let alive = true;
    setResched((r) => (r ? { ...r, loading: true } : r));
    api<{ slots: Array<{ time: string; busy: boolean }> }>(
      `/api/v1/public/${slug}/slots?date=${resched.date}&pro_id=${encodeURIComponent(resched.proId)}`,
    )
      .then((res) => {
        if (!alive) return;
        setResched((r) => {
          if (!r) return r;
          const keepTime = res.slots.find((x) => x.time === r.time && !x.busy) ? r.time : (res.slots.find((x) => !x.busy)?.time || '');
          return { ...r, slots: res.slots, time: keepTime, loading: false };
        });
      })
      .catch(() => { if (alive) setResched((r) => (r ? { ...r, slots: [], loading: false } : r)); });
    return () => { alive = false; };
  }, [mode, slug, view?.t, resched?.date, resched?.proId]);

  const previewSlots = useMemo(() => {
    if (!dateIso) return [];
    const toMin = (hh: string) => {
      const m = String(hh || '09:00').match(/(\d{1,2}):(\d{2})/);
      return m ? +m[1] * 60 + +m[2] : 540;
    };
    const toHH = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const o = toMin(A.schedule?.open || '09:00');
    const cl = toMin(A.schedule?.close || '20:00');
    const step = Math.max(15, +(A.schedule?.step || 30));
    const taken = new Set(
      previewBookings
        .filter((b) => b.booking_date === dateIso && b.status !== 'Cancelado' && (proId === 'any' || b.pro_id === proId))
        .map((b) => b.booking_time),
    );
    const out: Array<{ time: string; busy: boolean }> = [];
    for (let t = o; t < cl; t += step) {
      const hh = toHH(t);
      out.push({ time: hh, busy: taken.has(hh) });
    }
    return out;
  }, [A.schedule, dateIso, proId, previewBookings]);

  const slots = mode === 'live' ? (liveSlots || []) : previewSlots;

  useEffect(() => {
    if (mode === 'preview' && !slots.find((x) => x.time === timeSlot && !x.busy)) {
      setTimeSlot(slots.find((x) => !x.busy)?.time || '');
    }
  }, [mode, slots, timeSlot]);

  const loyCfg: LoyaltyConfig = {
    enabled: A.loyalty?.enabled !== false,
    stampsNeeded: Math.max(2, +(A.loyalty?.stampsNeeded || 5)),
    rewardTitle: A.loyalty?.rewardTitle || '50% OFF no próximo serviço',
    rewardPct: Math.max(5, Math.min(100, +(A.loyalty?.rewardPct || 50))),
  };
  const custFieldsSrc = liveCustFields || A.customerFields;
  const custFieldsCfg: CustomerFieldsConfig = {
    askInApp: Boolean(custFieldsSrc?.askInApp),
    fields: {
      birth_date: Boolean(custFieldsSrc?.fields?.birth_date),
      cpf: Boolean(custFieldsSrc?.fields?.cpf),
      instagram: Boolean(custFieldsSrc?.fields?.instagram),
      address: Boolean(custFieldsSrc?.fields?.address),
      referral_source: Boolean(custFieldsSrc?.fields?.referral_source),
      preferences: custFieldsSrc?.fields?.preferences !== false,
      allergies: Boolean(custFieldsSrc?.fields?.allergies),
    },
    customQuestions: Array.isArray(custFieldsSrc?.customQuestions) ? custFieldsSrc!.customQuestions : [],
  };
  const openProfileView = (c: CustomerProfile | null = customer) => {
    if (!c) {
      setView({ t: 'auth' });
      return;
    }
    setProfileForm({
      name: c.name || '',
      email: c.email || '',
      birth_date: c.birth_date || '',
      cpf: c.cpf || '',
      instagram: c.instagram || '',
      address: c.address || '',
      referral_source: c.referral_source || '',
      preferences: c.preferences || '',
      allergies: c.allergies || '',
      extra_answers: { ...(c.extra_answers || {}) },
    });
    setView({ t: 'profile' });
  };
  const bagProds = bag.map((id) => services.find((s) => s.id === id)).filter(Boolean) as ServiceItem[];
  const bagSub = bagProds.reduce((s, p) => s + (+p.price || 0), 0);
  const bagDur = bagProds.reduce((s, p) => s + (+p.dur || 30), 0);
  const cpnObj = (A.coupons || []).find((c) => c.code === coupon);
  const rewardActive = Boolean(useReward && loyCfg.enabled && customer && customer.rewards_available > 0);
  const discount = rewardActive
    ? bagSub * (loyCfg.rewardPct / 100)
    : cpnObj
      ? bagSub * (cpnObj.off / 100)
      : 0;
  const bagTotal = Math.max(0, bagSub - discount);

  const toggleBag = (id: string) => {
    setBag((prev) => {
      const has = prev.includes(id);
      showToast(has ? 'Removido da seleção' : 'Adicionado ao agendamento');
      return has ? prev.filter((x) => x !== id) : [...prev, id];
    });
  };

  const toggleFav = (id: string) => {
    setFav((prev) => {
      const has = prev.includes(id);
      showToast(has ? 'Removido dos favoritos' : 'Salvo nos favoritos');
      return has ? prev.filter((x) => x !== id) : [...prev, id];
    });
  };

  const buildWaMessage = (b: {
    customer_name: string;
    services_text: string;
    pro_name: string;
    booking_date: string;
    booking_time: string;
    total: number;
  }) => {
    const tpl =
      A.channels?.waTpl ||
      'Olá! Gostaria de confirmar meu agendamento:\n• Serviços: {servicos}\n• Profissional: {profissional}\n• Data: {data} às {hora}\n• Nome: {cliente}\n• Valor estimado: {valor}';
    return tpl
      .replace(/\{cliente\}/g, b.customer_name || 'Cliente')
      .replace(/\{servicos\}/g, b.services_text || 'Atendimento')
      .replace(/\{profissional\}/g, b.pro_name || 'Sem preferência')
      .replace(/\{data\}/g, fmtDate(b.booking_date) || 'a combinar')
      .replace(/\{hora\}/g, b.booking_time || 'a combinar')
      .replace(/\{valor\}/g, b.total ? money(b.total) : 'Sob consulta');
  };

  const methods = useMemo(() => {
    const m: Array<[string, string, string]> = [];
    if (A.pay?.local) m.push(['local', 'No local', 'store']);
    if (A.pay?.pix) m.push(['pix', `Sinal Pix ${A.pay.pixPct || 30}%`, 'pix']);
    if (A.pay?.card) m.push(['card', 'Cartão', 'card']);
    return m;
  }, [A.pay]);

  const activeMethod = methods.find((m) => m[0] === form.method) ? form.method : (methods[0]?.[0] || 'local');

  const submitBooking = async (channel: 'App' | 'WhatsApp') => {
    if (!form.name.trim()) {
      showToast('Informe seu nome');
      return;
    }
    if (!timeSlot) {
      showToast('Escolha um horário disponível');
      return;
    }
    if (!bagProds.length) return;

    if (mode === 'live' && slug) {
      setSubmitting(true);
      try {
        const headers: Record<string, string> = {};
        if (custToken) headers.Authorization = `Bearer ${custToken}`;
        const res = await api<BookingRecord & { customer_token?: string | null; customer?: CustomerProfile | null }>(
          `/api/v1/public/${slug}/bookings`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              customer_name: form.name.trim(),
              customer_phone: form.phone.trim(),
              customer_password: !custToken ? custPassword.trim() : '',
              use_loyalty_reward: rewardActive,
              note: form.note.trim(),
              booking_date: dateIso,
              booking_time: timeSlot,
              pro_id: proId,
              service_ids: bagProds.map((p) => p.id),
              coupon_code: cpnObj?.code || '',
              payment_method: channel === 'WhatsApp' ? 'whatsapp' : activeMethod,
              channel,
            }),
          },
        );
        if (res.customer_token && custTokenKey) {
          localStorage.setItem(custTokenKey, res.customer_token);
          setCustToken(res.customer_token);
        }
        if (res.customer) setCustomer(res.customer);
        setSavedCodes((prev) => [res.code, ...prev.filter((c) => c !== res.code)]);
        setBag([]);
        setCoupon('');
        setCouponInput('');
        setCustPassword('');
        setUseReward(false);
        setView({ t: 'done', b: res });
        if (channel === 'WhatsApp' && res.wa_url) {
          window.open(res.wa_url, '_blank', 'noopener');
        }
      } catch (err: any) {
        showToast(err?.message || 'Erro ao agendar');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const proObj = team.find((t) => t.id === proId);
    const proName = proId === 'any' ? 'Sem preferência' : proObj?.name || 'Equipe';
    const maxNum = Math.max(2040, ...previewBookings.map((x) => +String(x.code).replace(/\D/g, '') || 0));
    const bk: BookingRecord = {
      id: `prev-${Date.now()}`,
      code: `#AG${maxNum + 1}`,
      customer_name: form.name.trim(),
      customer_phone: form.phone.trim(),
      note: form.note.trim(),
      booking_date: dateIso,
      booking_time: timeSlot,
      duration_min: bagDur,
      pro_id: proId,
      pro_name: proName,
      services_text: bagProds.map((p) => p.name).join(', '),
      total: +bagTotal.toFixed(2),
      payment_method: channel === 'WhatsApp' ? 'whatsapp' : activeMethod,
      channel,
      status: channel === 'WhatsApp' ? 'Pendente' : 'Confirmado',
    };
    bk.wa_message = buildWaMessage(bk);
    bk.wa_url = waUrl(A.whatsapp, bk.wa_message);
    onPreviewBooking?.(bk);
    setBag([]);
    setCoupon('');
    setCouponInput('');
    setView({ t: 'done', b: bk });
  };

  const renderCover = () => {
    const c = String(A.cover || 'art:barbearia');
    if (c.startsWith('img:')) {
      const u = (A.covers || [])[+c.slice(4)];
      if (u) return <img src={u} alt="" />;
    }
    return <span style={{ display: 'block', width: '100%', height: '100%' }} dangerouslySetInnerHTML={{ __html: artSvg(c.slice(4) || 'barbearia', A.color, true) }} />;
  };

  const renderServiceMedia = (s?: ServiceItem) => {
    if (s?.img) return <img src={s.img} alt="" />;
    return <span style={{ display: 'block', width: '100%', height: '100%' }} dangerouslySetInnerHTML={{ __html: artSvg(s?.art || 'corte', A.color) }} />;
  };

  const cats = ['Todos', ...Array.from(new Set(services.map((s) => s.cat).filter(Boolean)))];
  const filteredServices = services.filter((s) => cat === 'Todos' || s.cat === cat);

  const renderServiceGrid = (list: ServiceItem[]) =>
    list.length ? (
      <div className={`pg${A.layout === 'list' ? ' ls' : ''}`}>
        {list.map((s) => {
          const isFav = fav.includes(s.id);
          const added = bag.includes(s.id);
          return (
            <article key={s.id} className="pc" onClick={() => setView({ t: 'serv', id: s.id })}>
              <div className="pi">
                {renderServiceMedia(s)}
                <span className="durpill">{fmtDur(s.dur || 30)}</span>
                <button
                  className={`fv${isFav ? ' on' : ''}`}
                  aria-label="Favoritar"
                  onClick={(e) => { e.stopPropagation(); toggleFav(s.id); }}
                >
                  <Ic name="heart" size={15} w={2} />
                </button>
              </div>
              <div className="pb">
                <h4>{s.name}</h4>
                <div className="pp2">
                  <span>
                    {s.price ? money(s.price) : 'Sob consulta'}
                    {s.old ? <s>{money(s.old)}</s> : null}
                  </span>
                  <button
                    className={`add${added ? ' in' : ''}`}
                    aria-label="Selecionar"
                    onClick={(e) => { e.stopPropagation(); toggleBag(s.id); }}
                  >
                    <Ic name={added ? 'check' : 'plus'} size={16} w={2.4} />
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    ) : (
      <p className="cap">Nenhum serviço nesta categoria.</p>
    );

  const renderBlock = (b: BlockItem) => {
    const items = Array.isArray(b.items) ? b.items : [];
    const selCls = mode === 'preview' && selectedBlockId === b.id ? ' sel' : '';
    const onClk = () => { if (mode === 'preview' && onSelectBlock) onSelectBlock(b.id); };

    if (b.type === 'hero') {
      return (
        <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
          <div className="hero">
            <div className="hbg">{renderCover()}</div>
            <div className="hov" />
            <div className="htx">
              {b.eyebrow ? <small>{b.eyebrow}</small> : null}
              <h1>{b.head}</h1>
              <div className="hbtns">
                <button className="hcta" onClick={(e) => { e.stopPropagation(); setTab('book'); setView(null); }}>
                  {b.cta || 'Agendar horário'} <Ic name="cal" size={15} w={2} />
                </button>
                {canWa ? (
                  <button className="hcta wa" onClick={(e) => { e.stopPropagation(); setWaMsg(`Olá! Gostaria de agendar um horário em ${A.name}.`); setView({ t: 'wa' }); }}>
                    <Ic name="wa" size={15} w={2} /> WhatsApp
                  </button>
                ) : null}
              </div>
            </div>
          </div>
          {b.sub ? <p className="lead">{b.sub}</p> : null}
        </section>
      );
    }

    if (b.type === 'services') {
      return (
        <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
          <div className="chips">
            {cats.map((c) => (
              <button key={c} className={cat === c ? 'on' : ''} onClick={(e) => { e.stopPropagation(); setCat(c); }}>{c}</button>
            ))}
          </div>
          <div className="sh">
            <h2>{b.head || b.title}</h2>
            <button className="ib" onClick={(e) => { e.stopPropagation(); setTab('servs'); setView(null); }} aria-label="Ver todos">
              <Ic name="search" size={18} />
            </button>
          </div>
          {renderServiceGrid(filteredServices)}
        </section>
      );
    }

    if (b.type === 'team') {
      return (
        <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
          <div className="sh"><h2>{b.head || b.title}</h2><span className="ct">{team.length} profissionais</span></div>
          <div className="team">
            {team.map((p: TeamMember) => (
              <div key={p.id} className="tmc">
                <div className="ava" style={{ background: p.color || A.color }}>
                  {p.img ? <img src={p.img} alt="" /> : (p.name || 'P').trim().charAt(0).toUpperCase()}
                </div>
                <b>{p.name}</b>
                <small>{p.role}</small>
                {p.rate ? <span className="rt">★ {p.rate}</span> : null}
                <button
                  className="tbtn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setProId(p.id);
                    if (!bag.length && services[0]) setBag([services[0].id]);
                    setTab('book');
                    setView(null);
                  }}
                >
                  Agendar
                </button>
              </div>
            ))}
          </div>
        </section>
      );
    }

    if (b.type === 'combos') {
      return (
        <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
          <div className="sh"><h2>{b.head || b.title}</h2></div>
          {items.map((c, idx) => (
            <div key={idx} className="combo">
              {c.tag ? <span className="tagp">{c.tag}</span> : null}
              <h4>{c.t}</h4>
              {c.d ? <p>{c.d}</p> : null}
              <footer>
                <strong>{money(c.p)}{c.o ? <s>{money(c.o)}</s> : null}</strong>
                <button
                  className="cbtn"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (canApp) {
                      if (!bag.length && services[0]) setBag([services[0].id]);
                      setForm((f) => ({ ...f, note: `Combo/Plano: ${c.t}` }));
                      setTab('book');
                      setView(null);
                      showToast('Plano selecionado no agendamento');
                    } else {
                      setWaMsg(`Olá! Tenho interesse no plano ${c.t} (${money(c.p)}).`);
                      setView({ t: 'wa' });
                    }
                  }}
                >
                  Quero este plano
                </button>
              </footer>
            </div>
          ))}
        </section>
      );
    }

    if (b.type === 'whatsapp') {
      const btns = items.length ? items : [{ t: 'Agendar horário pelo WhatsApp', m: 'Olá! Gostaria de agendar um horário.' }];
      return (
        <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
          <div className="wacard">
            <h3>{b.head || 'Atendimento no WhatsApp'}</h3>
            <p>{b.body || 'Fale direto com a nossa recepção.'}</p>
            <div className="wabtns">
              {btns.map((x, idx) => (
                <button key={idx} onClick={(e) => { e.stopPropagation(); setWaMsg(x.m || x.t); setView({ t: 'wa' }); }}>
                  <span>{x.t}</span><Ic name="wa" size={16} />
                </button>
              ))}
            </div>
          </div>
        </section>
      );
    }

    if (b.type === 'gallery') {
      return (
        <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
          <div className="sh"><h2>{b.head || b.title}</h2></div>
          <div className="gal">
            {items.map((g, idx) => (
              <figure key={idx}>
                <div className="gi">
                  {g.img ? <img src={g.img} alt="" /> : <span style={{ display: 'block', width: '100%', height: '100%' }} dangerouslySetInnerHTML={{ __html: artSvg(g.art || 'corte', A.color) }} />}
                </div>
                {g.t ? <figcaption>{g.t}</figcaption> : null}
              </figure>
            ))}
          </div>
        </section>
      );
    }

    if (b.type === 'hours') {
      const amens = String(b.amenities || '').split(',').map((x) => x.trim()).filter(Boolean);
      return (
        <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
          <div className="sh"><h2>{b.head || b.title}</h2></div>
          <div className="hrbox">
            {A.address ? <div className="hrrow"><i><Ic name="pin" size={17} /></i><div><b>Endereço</b><br /><span style={{ color: 'var(--mut)' }}>{A.address}</span></div></div> : null}
            <div className="hrrow"><i><Ic name="clock" size={17} /></i><div><b>Horário de funcionamento</b><br /><span style={{ color: 'var(--mut)' }}>{b.hours || A.hoursText}</span></div></div>
            {amens.length ? <div className="amens">{amens.map((x, idx) => <span key={idx}>{x}</span>)}</div> : null}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {canWa ? <button className="btnwa" style={{ flex: 1, padding: 10 }} onClick={(e) => { e.stopPropagation(); setWaMsg('Olá! Gostaria de confirmar a localização e horários.'); setView({ t: 'wa' }); }}><Ic name="wa" size={16} /> Chamar no WhatsApp</button> : null}
              {A.address ? <button className="btn2" style={{ flex: 1, padding: 10 }} onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(A.address); showToast('Endereço copiado'); }}><Ic name="copy" size={15} /> Copiar endereço</button> : null}
            </div>
          </div>
        </section>
      );
    }

    if (b.type === 'testimonials') {
      return (
        <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
          <div className="sh"><h2>{b.head || b.title}</h2></div>
          {items.map((t, idx) => (
            <blockquote key={idx} className="tm">
              <div className="stars">★★★★★</div>
              <p>{t.t}</p>
              {t.n ? <cite>{t.n}</cite> : null}
            </blockquote>
          ))}
        </section>
      );
    }

    if (b.type === 'coupons') {
      return (
        <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
          <div className="sh"><h2>{b.head || b.title}</h2></div>
          {(A.coupons || []).length ? (A.coupons || []).map((c) => (
            <div key={c.code} className="cp">
              <div><b>{c.code}</b><span>{c.off}% de desconto no agendamento</span></div>
              <button onClick={(e) => { e.stopPropagation(); setCoupon(c.code); setCouponInput(c.code); showToast(`Cupom ${c.code} aplicado`); }}>Usar</button>
            </div>
          )) : <p className="cap">Nenhum cupom ativo.</p>}
        </section>
      );
    }

    if (b.type === 'faq') {
      return (
        <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
          <div className="sh"><h2>{b.head || b.title}</h2></div>
          {items.map((f, idx) => {
            const k = `${b.id}_${idx}`;
            const isOpen = !!openFaq[k];
            return (
              <div key={k} className="fq">
                <button onClick={(e) => { e.stopPropagation(); setOpenFaq((o) => ({ ...o, [k]: !o[k] })); }}>
                  {f.q}<Ic name={isOpen ? 'minus' : 'plus'} size={16} />
                </button>
                {isOpen ? <p>{f.a}</p> : null}
              </div>
            );
          })}
        </section>
      );
    }

    return (
      <section key={b.id} className={`bk${selCls}`} data-bid={b.id} onClick={onClk}>
        <div className="sh"><h2>{b.head || b.title}</h2></div>
        <div className="txt">
          {String(b.body || '').split(/\n+/).filter(Boolean).map((p, idx) => <p key={idx}>{p}</p>)}
        </div>
      </section>
    );
  };

  const renderMain = () => {
    if (view?.t === 'serv') {
      const s = services.find((x) => x.id === view.id);
      if (!s) return null;
      const added = bag.includes(s.id);
      return (
        <div className="pdx">
          <div className="pdi">{renderServiceMedia(s)}</div>
          <div className="pdb">
            <span className="ca">{s.cat}</span>
            <h2>{s.name}</h2>
            <div className="ppr">
              {s.price ? money(s.price) : 'Sob consulta'}
              {s.old && s.price ? <><s>{money(s.old)}</s><em>-{Math.round(100 - (s.price / s.old) * 100)}%</em></> : null}
            </div>
            <span className="durtag"><Ic name="clock" size={14} /> Duração média: {fmtDur(s.dur || 30)}</span>
            {String(s.desc || '').split(/\n+/).filter(Boolean).map((p, idx) => <p key={idx}>{p}</p>)}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
              <button className="btn" onClick={() => { if (!bag.includes(s.id)) setBag((p) => [...p, s.id]); setTab('book'); setView(null); }}>
                <Ic name="cal" size={16} /> Agendar este serviço
              </button>
              <button className="btn2" onClick={() => toggleBag(s.id)}>
                {added ? 'Remover da seleção' : 'Adicionar e escolher outro'}
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (view?.t === 'done') {
      const b: BookingRecord = view.b;
      const msg = b.wa_message || buildWaMessage(b);
      const href = b.wa_url || waUrl(A.whatsapp, msg);
      const pixVal = b.payment_method === 'pix' ? b.total * ((A.pay?.pixPct || 30) / 100) : 0;
      return (
        <div className="em ok">
          <i><Ic name={b.channel === 'WhatsApp' ? 'wa' : 'check'} size={30} w={2.4} /></i>
          <h3>{b.channel === 'WhatsApp' ? `Pré-agendamento ${b.code}` : `Horário reservado ${b.code}`}</h3>
          <p>
            {b.channel === 'WhatsApp'
              ? 'Envie a mensagem abaixo no WhatsApp para confirmar seu atendimento.'
              : b.payment_method === 'pix'
                ? `Pague o sinal de ${money(pixVal)} via Pix para garantir sua vaga.`
                : 'Tudo certo! Seu horário já está confirmado na agenda.'}
          </p>
          <div className="sumbox">
            <div><span>Data e hora</span><b>{fmtDate(b.booking_date)} · {b.booking_time}</b></div>
            <div><span>Profissional</span><b>{b.pro_name}</b></div>
            <div><span>Serviços</span><b>{b.services_text}</b></div>
            <div><span>Total</span><b>{money(b.total)}</b></div>
          </div>
          {b.payment_method === 'pix' ? <><QrDemo /><p style={{ fontSize: 12 }}>Pix de demonstração · sinal de {money(pixVal)}</p></> : null}
          {canWa ? (
            <>
              <div className="waprev">{msg}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 8 }}>
                {href ? <a className="btnwa" href={href} target="_blank" rel="noopener noreferrer"><Ic name="wa" size={16} /> Abrir no WhatsApp</a> : null}
                <button className="btn2" onClick={() => { navigator.clipboard?.writeText(msg); showToast('Mensagem copiada'); }}><Ic name="copy" size={15} /> Copiar mensagem</button>
              </div>
            </>
          ) : null}
          <button className="btn" onClick={() => { setTab('bookings'); setView(null); }}>Ver meus horários</button>
        </div>
      );
    }

    if (view?.t === 'wa') {
      const msg = waMsg || `Olá! Gostaria de agendar um horário em ${A.name}.`;
      const href = waUrl(A.whatsapp, msg);
      return (
        <div className="bk">
          <div className="sh"><h2>Atendimento WhatsApp</h2></div>
          <p className="cap" style={{ marginTop: 0 }}>Edite sua mensagem abaixo e envie direto para o WhatsApp de {A.name}:</p>
          <textarea rows={5} value={msg} onChange={(e) => setWaMsg(e.target.value)} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
            {href ? <a className="btnwa" href={href} target="_blank" rel="noopener noreferrer"><Ic name="wa" size={17} /> Abrir no WhatsApp</a> : <p className="cap">WhatsApp não configurado.</p>}
            <button className="btn2" onClick={() => { navigator.clipboard?.writeText(msg); showToast('Mensagem copiada'); }}><Ic name="copy" size={15} /> Copiar mensagem</button>
          </div>
        </div>
      );
    }

    if (view?.t === 'auth') {
      const submitAuth = async (e: React.FormEvent) => {
        e.preventDefault();
        if (mode !== 'live' || !slug) {
          showToast('Disponível no app publicado');
          return;
        }
        setAuthBusy(true);
        try {
          const path = authTab === 'login' ? 'login' : 'register';
          const body =
            authTab === 'login'
              ? { phone: authForm.phone, password: authForm.password }
              : { name: authForm.name, phone: authForm.phone, password: authForm.password, email: authForm.email };
          const res = await api<{ access_token: string; customer: CustomerProfile }>(
            `/api/v1/public/${slug}/customers/${path}`,
            { method: 'POST', body: JSON.stringify(body) },
          );
          if (custTokenKey) localStorage.setItem(custTokenKey, res.access_token);
          setCustToken(res.access_token);
          setCustomer(res.customer);
          setForm((f) => ({ ...f, name: res.customer.name, phone: res.customer.phone }));
          setView(null);
          showToast(`Bem-vindo(a), ${res.customer.name}!`);
        } catch (ex: any) {
          showToast(ex?.message || 'Erro ao autenticar');
        } finally {
          setAuthBusy(false);
        }
      };

      return (
        <div className="bk">
          <div className="sh"><h2>Minha conta &amp; Fidelidade</h2></div>
          {loyCfg.enabled ? (
            <div className="loy">
              <h3>Cartão Fidelidade</h3>
              <p>Complete {loyCfg.stampsNeeded} atendimentos e ganhe <b>{loyCfg.rewardTitle}</b>.</p>
            </div>
          ) : null}
          <form className="authbox" onSubmit={submitAuth}>
            <div className="authtabs">
              <button type="button" className={authTab === 'login' ? 'on' : ''} onClick={() => setAuthTab('login')}>Já tenho conta</button>
              <button type="button" className={authTab === 'register' ? 'on' : ''} onClick={() => setAuthTab('register')}>Criar conta</button>
            </div>
            {authTab === 'register' ? (
              <>
                <span className="lb" style={{ marginTop: 4 }}>Seu nome</span>
                <input required value={authForm.name} onChange={(e) => setAuthForm((f) => ({ ...f, name: e.target.value }))} placeholder="Ex: Maria Clara" />
              </>
            ) : null}
            <span className="lb" style={{ marginTop: 10 }}>WhatsApp (com DDD)</span>
            <input required type="tel" value={authForm.phone} onChange={(e) => setAuthForm((f) => ({ ...f, phone: e.target.value }))} placeholder="(11) 99999-0000" />
            <span className="lb" style={{ marginTop: 10 }}>Senha ou PIN (mín. 4 dígitos)</span>
            <input required type="password" minLength={4} value={authForm.password} onChange={(e) => setAuthForm((f) => ({ ...f, password: e.target.value }))} placeholder="••••" />
            <button className="btn" style={{ marginTop: 14 }} disabled={authBusy}>
              {authBusy ? 'Aguarde…' : authTab === 'login' ? 'Entrar na minha conta' : 'Cadastrar e ativar fidelidade'}
            </button>
          </form>
        </div>
      );
    }

    if (view?.t === 'profile') {
      if (!customer) {
        return (
          <div className="bk">
            <div className="sh"><h2>Meus dados</h2></div>
            <p className="cap">Entre com seu WhatsApp para completar seu perfil e preferências.</p>
            <button className="btn" onClick={() => setView({ t: 'auth' })}>Entrar ou criar conta</button>
          </div>
        );
      }
      const fCfg = custFieldsCfg.fields;
      const saveProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        if (mode !== 'live' || !slug || !custToken) {
          showToast('Prévia: dados validados');
          setView(null);
          return;
        }
        setProfileBusy(true);
        try {
          const res = await api<{ customer: CustomerProfile }>(`/api/v1/public/${slug}/customers/profile`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${custToken}` },
            body: JSON.stringify(profileForm),
          });
          setCustomer(res.customer);
          setView(null);
          showToast('Dados e preferências salvos!');
        } catch (ex: any) {
          showToast(ex?.message || 'Erro ao salvar perfil');
        } finally {
          setProfileBusy(false);
        }
      };
      return (
        <div className="bk">
          <div className="sh"><h2>Meus dados &amp; preferências</h2></div>
          <p className="cap" style={{ marginTop: 0 }}>
            Preencha suas preferências para que {A.name} prepare seu atendimento do seu jeito.
          </p>
          <form className="authbox" onSubmit={saveProfile}>
            <span className="lb" style={{ marginTop: 4 }}>Nome completo</span>
            <input required value={profileForm.name} onChange={(e) => setProfileForm((p) => ({ ...p, name: e.target.value }))} />

            <span className="lb" style={{ marginTop: 10 }}>E-mail</span>
            <input type="email" value={profileForm.email} onChange={(e) => setProfileForm((p) => ({ ...p, email: e.target.value }))} placeholder="voce@email.com" />

            {(fCfg.birth_date || profileForm.birth_date) ? (
              <>
                <span className="lb" style={{ marginTop: 10 }}>Data de nascimento</span>
                <input type="date" value={profileForm.birth_date} onChange={(e) => setProfileForm((p) => ({ ...p, birth_date: e.target.value }))} />
              </>
            ) : null}

            {(fCfg.cpf || profileForm.cpf) ? (
              <>
                <span className="lb" style={{ marginTop: 10 }}>CPF</span>
                <input value={profileForm.cpf} onChange={(e) => setProfileForm((p) => ({ ...p, cpf: e.target.value }))} placeholder="000.000.000-00" />
              </>
            ) : null}

            {(fCfg.instagram || profileForm.instagram) ? (
              <>
                <span className="lb" style={{ marginTop: 10 }}>Instagram</span>
                <input value={profileForm.instagram} onChange={(e) => setProfileForm((p) => ({ ...p, instagram: e.target.value }))} placeholder="@seuinstagram" />
              </>
            ) : null}

            {(fCfg.address || profileForm.address) ? (
              <>
                <span className="lb" style={{ marginTop: 10 }}>Endereço</span>
                <input value={profileForm.address} onChange={(e) => setProfileForm((p) => ({ ...p, address: e.target.value }))} placeholder="Rua, número, bairro" />
              </>
            ) : null}

            {(fCfg.referral_source || profileForm.referral_source) ? (
              <>
                <span className="lb" style={{ marginTop: 10 }}>Como conheceu {A.name}?</span>
                <input value={profileForm.referral_source} onChange={(e) => setProfileForm((p) => ({ ...p, referral_source: e.target.value }))} placeholder="Instagram, indicação, Google…" />
              </>
            ) : null}

            {(fCfg.preferences || profileForm.preferences) ? (
              <>
                <span className="lb" style={{ marginTop: 10 }}>Preferências de atendimento</span>
                <textarea rows={2} value={profileForm.preferences} onChange={(e) => setProfileForm((p) => ({ ...p, preferences: e.target.value }))} placeholder="Ex: café sem açúcar, corte mais curto dos lados, música baixa…" />
              </>
            ) : null}

            {(fCfg.allergies || profileForm.allergies) ? (
              <>
                <span className="lb" style={{ marginTop: 10 }}>Alergias ou observações importantes</span>
                <textarea rows={2} value={profileForm.allergies} onChange={(e) => setProfileForm((p) => ({ ...p, allergies: e.target.value }))} placeholder="Ex: sensibilidade a amônia, alergia a látex…" />
              </>
            ) : null}

            {custFieldsCfg.customQuestions.map((q) => (
              <React.Fragment key={q}>
                <span className="lb" style={{ marginTop: 10 }}>{q}</span>
                <input
                  value={profileForm.extra_answers[q] || ''}
                  onChange={(e) =>
                    setProfileForm((p) => ({
                      ...p,
                      extra_answers: { ...p.extra_answers, [q]: e.target.value },
                    }))
                  }
                  placeholder="Sua resposta"
                />
              </React.Fragment>
            ))}

            <button className="btn" style={{ marginTop: 14 }} disabled={profileBusy}>
              {profileBusy ? 'Salvando…' : 'Salvar meus dados'}
            </button>
          </form>
        </div>
      );
    }

    if (view?.t === 'reschedule' && resched) {
      const rSlots = mode === 'live' ? resched.slots : previewSlots;
      const confirmResched = async () => {
        if (!resched.time) { showToast('Escolha um horário'); return; }
        if (mode !== 'live' || !slug) {
          showToast('Reagendamento simulado na prévia');
          setView(null);
          return;
        }
        setResched((r) => (r ? { ...r, busy: true } : r));
        try {
          const updated = await api<{ code: string; booking_date: string; booking_time: string; pro_name: string }>(
            `/api/v1/public/${slug}/bookings/${encodeURIComponent(resched.b.code.replace('#', ''))}/reschedule`,
            {
              method: 'POST',
              headers: { Authorization: `Bearer ${custToken}` },
              body: JSON.stringify({
                booking_date: resched.date,
                booking_time: resched.time,
                pro_id: resched.proId,
              }),
            },
          );
          setLiveBookings((ls) =>
            ls.map((x) =>
              x.code === updated.code
                ? { ...x, booking_date: updated.booking_date, booking_time: updated.booking_time, pro_name: updated.pro_name }
                : x,
            ),
          );
          setView(null);
          setResched(null);
          showToast(`Horário ${updated.code} reagendado!`);
        } catch (ex: any) {
          showToast(ex?.message || 'Erro ao reagendar');
          setResched((r) => (r ? { ...r, busy: false } : r));
        }
      };

      return (
        <div className="bk">
          <div className="sh"><h2>Reagendar {resched.b.code}</h2></div>
          <p className="cap" style={{ marginTop: 0 }}><b>{resched.b.services_text}</b><br />Atual: {fmtDate(resched.b.booking_date)} às {resched.b.booking_time}</p>
          <span className="lb">Profissional</span>
          <div className="prolist">
            {A.allowAnyPro !== false ? (
              <button className={resched.proId === 'any' ? 'on' : ''} onClick={() => setResched((r) => (r ? { ...r, proId: 'any' } : r))}>
                <span className="dot" style={{ background: 'var(--b)' }}>★</span>Sem preferência
              </button>
            ) : null}
            {team.map((p) => (
              <button key={p.id} className={resched.proId === p.id ? 'on' : ''} onClick={() => setResched((r) => (r ? { ...r, proId: p.id } : r))}>
                <span className="dot" style={{ background: p.color || A.color }}>{(p.name || 'P').trim().charAt(0).toUpperCase()}</span>
                {p.name}
              </button>
            ))}
          </div>
          <span className="lb">Nova data</span>
          <div className="dates">
            {openDates.map((d) => (
              <button key={d.iso} className={resched.date === d.iso ? 'on' : ''} onClick={() => setResched((r) => (r ? { ...r, date: d.iso } : r))}>
                <small>{d.wd}</small><b>{d.day}</b>
              </button>
            ))}
          </div>
          <span className="lb">Novo horário {resched.loading ? '· carregando…' : ''}</span>
          {rSlots.length ? (
            <div className="slots">
              {rSlots.map((s) => (
                <button key={s.time} className={resched.time === s.time ? 'on' : ''} disabled={s.busy} onClick={() => setResched((r) => (r ? { ...r, time: s.time } : r))}>
                  {s.time}
                </button>
              ))}
            </div>
          ) : <p className="cap">Nenhum horário disponível neste dia.</p>}
          <button className="btn" style={{ marginTop: 18 }} disabled={resched.busy} onClick={confirmResched}>
            {resched.busy ? 'Reagendando…' : 'Confirmar novo horário'}
          </button>
        </div>
      );
    }

    if (view?.t === 'blk') {
      const b = (A.blocks || []).find((x) => x.id === view.id);
      return b ? renderBlock(b) : null;
    }

    if (tab === 'servs') {
      return (
        <section className="bk">
          <div className="chips">{cats.map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
          <div className="sh"><h2>Serviços</h2><span className="ct">{services.length} opções</span></div>
          {renderServiceGrid(filteredServices)}
        </section>
      );
    }

    if (tab === 'book') {
      if (!bagProds.length) {
        return (
          <div className="em">
            <i><Ic name="cal" size={28} /></i>
            <h3>Escolha um serviço</h3>
            <p>Selecione um ou mais serviços para ver os horários disponíveis.</p>
            <button className="btn" onClick={() => setTab('servs')}>Ver serviços</button>
          </div>
        );
      }
      const proObj = team.find((t) => t.id === proId);
      const proName = proId === 'any' ? 'Sem preferência' : proObj?.name || 'Equipe';
      const previewHref = waUrl(
        A.whatsapp,
        buildWaMessage({
          customer_name: form.name || 'Cliente',
          services_text: bagProds.map((x) => x.name).join(', '),
          pro_name: proName,
          booking_date: dateIso,
          booking_time: timeSlot,
          total: bagTotal,
        }),
      );
      return (
        <div className="bk">
          <span className="lb" style={{ marginTop: 4 }}>Serviços selecionados ({fmtDur(bagDur)})</span>
          {bagProds.map((p) => (
            <div key={p.id} className="ci">
              <div className="th">{renderServiceMedia(p)}</div>
              <div><h4>{p.name}</h4><small>{fmtDur(p.dur || 30)} · {p.price ? money(p.price) : 'Sob consulta'}</small></div>
              <button className="rmv" onClick={() => toggleBag(p.id)} aria-label="Remover"><Ic name="x" size={15} /></button>
            </div>
          ))}
          <button className="btn2" style={{ marginTop: 10, padding: '9px 14px', fontSize: 13 }} onClick={() => setTab('servs')}>
            <Ic name="plus" size={15} /> Adicionar outro serviço
          </button>

          <span className="lb">Profissional</span>
          <div className="prolist">
            {A.allowAnyPro !== false ? (
              <button className={proId === 'any' ? 'on' : ''} onClick={() => setProId('any')}>
                <span className="dot" style={{ background: 'var(--b)' }}>★</span>Sem preferência
              </button>
            ) : null}
            {team.map((p) => (
              <button key={p.id} className={proId === p.id ? 'on' : ''} onClick={() => setProId(p.id)}>
                <span className="dot" style={{ background: p.color || A.color }}>
                  {p.img ? <img src={p.img} alt="" /> : (p.name || 'P').trim().charAt(0).toUpperCase()}
                </span>
                {p.name}
              </button>
            ))}
          </div>

          <span className="lb">Data</span>
          <div className="dates">
            {openDates.map((d) => (
              <button key={d.iso} className={dateIso === d.iso ? 'on' : ''} onClick={() => setDateIso(d.iso)}>
                <small>{d.wd}</small><b>{d.day}</b>
              </button>
            ))}
          </div>

          <span className="lb">Horário disponível {slotsLoading ? '· carregando…' : ''}</span>
          {slots.length ? (
            <div className="slots">
              {slots.map((s) => (
                <button key={s.time} className={timeSlot === s.time ? 'on' : ''} disabled={s.busy} onClick={() => setTimeSlot(s.time)}>
                  {s.time}
                </button>
              ))}
            </div>
          ) : <p className="cap">Nenhum horário disponível neste dia.</p>}

          <span className="lb">Cupom de desconto</span>
          <div className="cr">
            <input placeholder="Digite o código" value={couponInput} onChange={(e) => setCouponInput(e.target.value)} />
            <button onClick={() => {
              const code = couponInput.trim().toUpperCase();
              if ((A.coupons || []).find((c) => c.code === code)) { setCoupon(code); showToast('Cupom aplicado'); }
              else { setCoupon(''); showToast('Cupom inválido'); }
            }}>Aplicar</button>
          </div>

          <div style={{ marginTop: 14 }}>
            <div className="sm"><span>Duração total</span><span>{fmtDur(bagDur)}</span></div>
            <div className="sm"><span>Subtotal</span><span>{money(bagSub)}</span></div>
            {rewardActive ? (
              <div className="sm" style={{ color: '#198754', fontWeight: 600 }}><span>Prêmio Fidelidade (-{loyCfg.rewardPct}%)</span><span>− {money(discount)}</span></div>
            ) : cpnObj ? (
              <div className="sm"><span>Cupom {cpnObj.code}</span><span>− {money(discount)}</span></div>
            ) : null}
            <div className="sm t"><span>Total</span><span>{money(bagTotal)}</span></div>
          </div>

          {loyCfg.enabled && customer && customer.rewards_available > 0 ? (
            <label className="rewtog">
              <span>
                <b style={{ display: 'block', fontSize: 13 }}>🎁 Usar prêmio de fidelidade</b>
                <small style={{ color: 'var(--mut)', fontSize: 12 }}>{loyCfg.rewardTitle} ({customer.rewards_available} disponível)</small>
              </span>
              <input type="checkbox" checked={useReward} onChange={(e) => setUseReward(e.target.checked)} />
            </label>
          ) : null}

          {canApp ? (
            <>
              <span className="lb">Pagamento</span>
              <div className="pm">
                {methods.map((m) => (
                  <button key={m[0]} className={activeMethod === m[0] ? 'on' : ''} onClick={() => setForm((f) => ({ ...f, method: m[0] }))}>
                    <Ic name={m[2]} size={18} />{m[1]}
                  </button>
                ))}
              </div>
            </>
          ) : null}

          {mode === 'live' ? (
            customer ? (
              <div className="custbar" style={{ marginTop: 14 }}>
                <span>Olá, {customer.name} · ★ {customer.stamps}/{loyCfg.stampsNeeded}</span>
                <button type="button" onClick={() => { if (custTokenKey) localStorage.removeItem(custTokenKey); setCustToken(''); setCustomer(null); setUseReward(false); }}>Sair</button>
              </div>
            ) : (
              <div className="custbar" style={{ marginTop: 14 }}>
                <span>Já tem cadastro? Entre p/ usar fidelidade</span>
                <button type="button" onClick={() => setView({ t: 'auth' })}>Entrar</button>
              </div>
            )
          ) : null}

          <span className="lb">Seu nome</span>
          <input placeholder="Como prefere ser chamado(a)" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          <span className="lb">Seu WhatsApp</span>
          <input type="tel" placeholder="(11) 99999-0000" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
          {mode === 'live' && !custToken ? (
            <>
              <span className="lb">Crie uma senha/PIN (salva contato, reagenda e ganha fidelidade)</span>
              <input type="password" placeholder="Ex: 4 dígitos (opcional)" value={custPassword} onChange={(e) => setCustPassword(e.target.value)} />
            </>
          ) : null}
          <span className="lb">Observação (opcional)</span>
          <input placeholder="Ex: corte na tesoura..." value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
            {canApp ? (
              <button className="btn" disabled={submitting} onClick={() => submitBooking('App')}>
                <Ic name="check" size={16} /> {submitting ? 'Confirmando…' : `Confirmar agendamento · ${money(bagTotal)}`}
              </button>
            ) : null}
            {canWa ? (
              <button className="btnwa" disabled={submitting} onClick={() => submitBooking('WhatsApp')}>
                <Ic name="wa" size={16} /> Agendar pelo WhatsApp
              </button>
            ) : null}
            {canWa && previewHref && mode === 'preview' ? null : null}
          </div>
        </div>
      );
    }

    if (tab === 'bookings') {
      const list = mode === 'live' ? liveBookings : previewBookings;
      const stampsCount = customer?.stamps || 0;
      const needed = loyCfg.stampsNeeded;
      return (
        <div className="bk">
          {loyCfg.enabled ? (
            <div className="loy" style={{ marginTop: 6 }}>
              <h3>{customer ? `Fidelidade de ${customer.name}` : 'Cartão Fidelidade'}</h3>
              <p>
                {customer
                  ? `${stampsCount} de ${needed} carimbos · Prêmio: ${loyCfg.rewardTitle}`
                  : `Junte ${needed} atendimentos e ganhe ${loyCfg.rewardTitle}.`}
              </p>
              <div className="stamps">
                {Array.from({ length: needed }, (_, idx) => (
                  <span key={idx} className={`stamp${idx < stampsCount ? ' on' : ''}`}>
                    {idx < stampsCount ? '★' : idx + 1}
                  </span>
                ))}
              </div>
              {customer && customer.rewards_available > 0 ? (
                <div className="loyrew">🎁 Você tem {customer.rewards_available} prêmio(s) para usar no próximo agendamento!</div>
              ) : null}
              {mode === 'live' && !customer ? (
                <button className="hcta" style={{ marginTop: 6 }} onClick={() => setView({ t: 'auth' })}>
                  Entrar / Cadastrar WhatsApp
                </button>
              ) : null}
            </div>
          ) : null}

          {mode === 'live' && customer && (customer.profile_requested || (custFieldsCfg.askInApp && !customer.profile_completed)) ? (
            <div className="loy" style={{ marginTop: 8 }}>
              <h3>Complete seu cadastro</h3>
              <p>A equipe pediu seus dados adicionais e preferências para personalizar seu atendimento.</p>
              <button className="hcta" style={{ marginTop: 6 }} onClick={() => openProfileView(customer)}>
                Preencher preferências
              </button>
            </div>
          ) : null}

          <div className="sh">
            <h2>Meus horários</h2>
            {mode === 'live' && customer ? (
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <button style={{ color: 'var(--hc)', fontSize: 12.5, fontWeight: 600 }} onClick={() => openProfileView(customer)}>Meus dados</button>
                <button style={{ color: 'var(--hc)', fontSize: 12.5, fontWeight: 600 }} onClick={() => { if (custTokenKey) localStorage.removeItem(custTokenKey); setCustToken(''); setCustomer(null); }}>Sair</button>
              </div>
            ) : null}
          </div>
          {list.length ? list.map((b) => {
            const href = waUrl(A.whatsapp, `Olá! Sobre meu horário ${b.code} (${fmtDate(b.booking_date)} às ${b.booking_time}): `);
            const canResched = b.status !== 'Cancelado' && b.status !== 'Concluído';
            return (
              <div key={b.id || b.code} className="od">
                <header><span>{fmtDate(b.booking_date)} · {b.booking_time}</span><span className="st">{b.status}</span></header>
                <p><b>{b.services_text}</b><br />{b.pro_name} · {fmtDur(b.duration_min)} · via {b.channel}{b.loyalty_redeemed ? ' · 🎁 Fidelidade' : ''}</p>
                <footer>
                  <strong>{money(b.total)}</strong>
                  <div className="act">
                    {href ? <a className="wa" href={href} target="_blank" rel="noopener noreferrer"><Ic name="wa" size={13} /> WhatsApp</a> : null}
                    {canResched ? (
                      <button onClick={() => {
                        if (mode === 'live' && !custToken) {
                          showToast('Entre com seu WhatsApp e senha para reagendar');
                          setView({ t: 'auth' });
                          return;
                        }
                        setResched({
                          b,
                          date: openDates.find((d) => d.iso === b.booking_date)?.iso || openDates[0]?.iso || b.booking_date,
                          time: b.booking_time,
                          proId: b.pro_id || 'any',
                          slots: [],
                          loading: false,
                          busy: false,
                        });
                        setView({ t: 'reschedule' });
                      }}>Reagendar</button>
                    ) : null}
                    {canResched ? (
                      <button onClick={async () => {
                        if (mode === 'live' && slug) {
                          await api(`/api/v1/public/${slug}/bookings/${encodeURIComponent(b.code.replace('#', ''))}/cancel`, { method: 'POST' });
                          setLiveBookings((ls) => ls.map((x) => (x.code === b.code ? { ...x, status: 'Cancelado' } : x)));
                        } else {
                          onPreviewCancel?.(b.code);
                        }
                        showToast('Horário cancelado');
                      }}>Cancelar</button>
                    ) : null}
                  </div>
                </footer>
              </div>
            );
          }) : (
            <div className="em">
              <i><Ic name="cal" size={26} /></i>
              <h3>Nenhum horário</h3>
              <p>Seus agendamentos aparecem aqui após a confirmação.</p>
              <button className="btn" onClick={() => setTab('book')}>Agendar agora</button>
            </div>
          )}
        </div>
      );
    }

    if (tab === 'menu') {
      return (
        <div className="bk">
          <div className="sh"><h2>Menu</h2></div>
          {mode === 'live' ? (
            <button className="mn" onClick={() => setView({ t: 'auth' })}>
              <i><Ic name="users" size={17} /></i>
              <span>{customer ? `${customer.name} · ★ ${customer.stamps}/${loyCfg.stampsNeeded}` : 'Entrar / Cartão Fidelidade'}</span>
              <Ic name="chev" size={16} />
            </button>
          ) : null}
          {mode === 'live' && customer ? (
            <button className="mn" onClick={() => openProfileView(customer)}>
              <i><Ic name="text" size={17} /></i>
              <span>Meus dados e preferências{customer.profile_requested ? ' (solicitado)' : ''}</span>
              <Ic name="chev" size={16} />
            </button>
          ) : null}
          {(A.blocks || []).filter((b) => b.on && b.type !== 'hero').map((b) => (
            <button key={b.id} className="mn" onClick={() => setView({ t: 'blk', id: b.id })}>
              <i><Ic name={BLOCK_TYPES[b.type]?.i || 'chev'} size={17} /></i>
              <span>{b.title}</span>
              <Ic name="chev" size={16} />
            </button>
          ))}
          <button className="mn" onClick={() => { setTab('bookings'); setView(null); }}>
            <i><Ic name="cal" size={17} /></i><span>Meus horários</span><Ic name="chev" size={16} />
          </button>
          {canWa ? (
            <button className="mn" onClick={() => { setWaMsg(`Olá! Gostaria de falar com ${A.name}.`); setView({ t: 'wa' }); }}>
              <i><Ic name="wa" size={17} /></i><span>Falar no WhatsApp</span><Ic name="chev" size={16} />
            </button>
          ) : null}
          {A.support ? <p className="sup">{A.support}</p> : null}
        </div>
      );
    }

    return (A.blocks || []).filter((b) => b.on).map(renderBlock);
  };

  const titleMap: Record<string, string> = { serv: 'Serviço', done: 'Agendamento', wa: 'WhatsApp', auth: 'Minha conta', reschedule: 'Reagendar', profile: 'Meus dados' };
  const headerTitle = view
    ? (view.t === 'blk' ? ((A.blocks || []).find((x) => x.id === view.id)?.title || '') : titleMap[view.t] || A.name)
    : A.name;

  const showFab = canWa && view?.t !== 'wa' && view?.t !== 'done';

  return (
    <div className="ph" style={rootStyle}>
      <header className="ah">
        {view ? (
          <button className="ib" onClick={() => setView(null)} aria-label="Voltar"><Ic name="back" size={18} /></button>
        ) : (
          <button className="ib" onClick={() => { setTab('menu'); setView(null); }} aria-label="Menu"><Ic name="menu" size={18} /></button>
        )}
        <h1>{headerTitle}</h1>
        <button className="ib" onClick={() => { setTab('book'); setView(null); }} aria-label="Agendar">
          <Ic name="cal" size={18} />
          {bag.length ? <span className="bd">{bag.length}</span> : null}
        </button>
      </header>

      <main className="am" ref={mainRef}>
        {renderMain()}
      </main>

      {showFab ? (
        <button className="wafab" aria-label="WhatsApp" onClick={() => { setWaMsg(`Olá! Gostaria de agendar um horário em ${A.name}.`); setView({ t: 'wa' }); }}>
          <Ic name="wa" size={22} w={2} />
        </button>
      ) : null}

      {toastMsg ? <div className="tst">{toastMsg}</div> : null}

      {showPush ? (
        <div className="pn" onClick={() => setShowPush(null)}>
          <i>{(A.name || 'A').trim().charAt(0).toUpperCase()}</i>
          <div>
            <small>agora</small>
            <b>{A.name}: {showPush.title}</b>
            <p>{showPush.message}</p>
          </div>
        </div>
      ) : null}

      <nav className="an">
        {([
          ['home', 'Início', 'home'],
          ['servs', 'Serviços', 'scis'],
          ['book', 'Agendar', 'cal'],
          ['bookings', 'Horários', 'clock'],
          ['menu', 'Menu', 'menu'],
        ] as const).map(([id, label, icon]) => (
          <button key={id} className={!view && tab === id ? 'on' : ''} onClick={() => { setTab(id); setView(null); }}>
            <Ic name={icon} size={20} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
};
