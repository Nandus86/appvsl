export function money(v: number | string | null | undefined): string {
  return (+(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function fmtDur(m: number | string | null | undefined): string {
  const n = +(m || 0);
  if (n < 60) return `${n} min`;
  const h = Math.floor(n / 60);
  const r = n % 60;
  return `${h}h${r ? (r < 10 ? `0${r}` : r) : ''}`;
}

export function fmtDate(iso: string): string {
  if (!iso) return '';
  const p = String(iso).split('-');
  if (p.length !== 3) return iso;
  const d = new Date(+p[0], +p[1] - 1, +p[2]);
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
}

export function waClean(num: string): string {
  const d = String(num || '').replace(/\D/g, '');
  if (!d) return '';
  return d.startsWith('55') || d.length > 11 ? d : '55' + d;
}

export function waUrl(num: string, msg: string): string {
  const d = waClean(num);
  return d ? `https://wa.me/${d}?text=${encodeURIComponent(msg || '')}` : '';
}

export function slugify(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

export function ago(ts: string | number): string {
  const t = typeof ts === 'number' ? ts : new Date(ts).getTime();
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  if (m < 1440) return `há ${Math.round(m / 60)} h`;
  const d = new Date(t);
  return (
    d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) +
    ' ' +
    d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  );
}

export const uid = () => Math.random().toString(36).slice(2, 8);
