import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PhoneApp } from '../components/PhoneApp';
import { api, ApiError } from '../lib/api';
import type { AppConfig, CustomerFieldsConfig } from '../lib/types';

export function PublicAppPage() {
  const { slug } = useParams<{ slug: string }>();
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [err, setErr] = useState<{ code?: string; message: string } | null>(null);

  useEffect(() => {
    if (!slug) return;
    setLoading(true);
    setErr(null);
    api<{ name: string; config: AppConfig; customer_fields?: CustomerFieldsConfig }>(`/api/v1/public/${encodeURIComponent(slug)}`)
      .then((res) => {
        setConfig({
          ...res.config,
          customerFields: res.customer_fields || res.config?.customerFields,
        });
        document.title = res.config?.name || res.name || 'AgendApp';
        let meta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
        if (!meta) {
          meta = document.createElement('meta');
          meta.name = 'theme-color';
          document.head.appendChild(meta);
        }
        if (res.config?.color) meta.content = res.config.color;
      })
      .catch((ex: any) => {
        if (ex instanceof ApiError) {
          setErr({ code: ex.code, message: ex.message });
        } else {
          setErr({ message: 'Não foi possível carregar este aplicativo.' });
        }
      })
      .finally(() => setLoading(false));
  }, [slug]);

  if (loading) {
    return (
      <div className="authwrap">
        <div className="authcard" style={{ textAlign: 'center' }}>
          <p className="sub" style={{ margin: 0 }}>Carregando aplicativo…</p>
        </div>
      </div>
    );
  }

  if (err || !config) {
    const title =
      err?.code === 'TENANT_BLOCKED'
        ? 'Aplicativo suspenso'
        : err?.code === 'TENANT_PENDING'
          ? 'Aguardando liberação'
          : 'Página indisponível';
    return (
      <div className="authwrap">
        <div className="authcard" style={{ textAlign: 'center' }}>
          <h1>{title}</h1>
          <p className="sub">{err?.message || 'Esta empresa não foi encontrada.'}</p>
          <Link to="/login" className="btn2">Acessar painel do estúdio</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="pubpage">
      <div className="pubframe">
        <PhoneApp config={config} mode="live" slug={slug} />
      </div>
    </div>
  );
}
