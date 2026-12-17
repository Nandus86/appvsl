import React, { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { api, getToken, setToken } from './lib/api';
import type { StaffAccount, Tenant, User } from './lib/types';
import { AdminPage } from './pages/AdminPage';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { EditorPage } from './pages/EditorPage';
import { PublicAppPage } from './pages/PublicAppPage';
import { TenantAdminPage } from './pages/TenantAdminPage';

export function App() {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [staff, setStaff] = useState<StaffAccount | null>(null);

  useEffect(() => {
    const t = getToken();
    if (!t) {
      setReady(true);
      return;
    }
    api<{ user: User; tenant: Tenant | null; staff?: StaffAccount | null }>('/api/v1/auth/me')
      .then((res) => {
        setUser(res.user);
        setTenant(res.tenant);
        setStaff(res.staff || null);
      })
      .catch(() => {
        setToken(null);
      })
      .finally(() => setReady(true));
  }, []);

  if (!ready) {
    return (
      <div className="authwrap">
        <div className="authcard" style={{ textAlign: 'center' }}>
          <p className="sub" style={{ margin: 0 }}>Carregando estúdio…</p>
        </div>
      </div>
    );
  }

  const onAuth = (u: User, t: Tenant | null, s: StaffAccount | null = null) => {
    setUser(u);
    setTenant(t);
    setStaff(s);
  };

  const onLogout = () => {
    setUser(null);
    setTenant(null);
    setStaff(null);
  };

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/"
          element={
            user ? (
              <Navigate to={user.role === 'superadmin' && !tenant ? '/admin' : '/painel'} replace />
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
        <Route path="/login" element={<LoginPage onAuth={onAuth} />} />
        <Route path="/cadastro" element={<RegisterPage onAuth={onAuth} />} />
        <Route
          path="/painel"
          element={
            user && tenant ? (
              <TenantAdminPage user={user} tenant={tenant} staff={staff} onLogout={onLogout} />
            ) : user?.role === 'superadmin' ? (
              <Navigate to="/admin" replace />
            ) : (
              <Navigate to="/login?next=/painel" replace />
            )
          }
        />
        <Route
          path="/:slug/admin"
          element={
            user && tenant ? (
              <Navigate to="/painel" replace />
            ) : user?.role === 'superadmin' ? (
              <Navigate to="/admin" replace />
            ) : (
              <Navigate to="/login?next=/painel" replace />
            )
          }
        />
        <Route
          path="/editor"
          element={
            user && tenant ? (
              user.role === 'staff' ? (
                <Navigate to="/painel" replace />
              ) : (
                <EditorPage user={user} tenant={tenant} onTenantUpdate={setTenant} onLogout={onLogout} />
              )
            ) : user?.role === 'superadmin' ? (
              <Navigate to="/admin" replace />
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
        <Route
          path="/admin"
          element={
            user?.role === 'superadmin' ? (
              <AdminPage user={user} onLogout={onLogout} />
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
        <Route path="/:slug" element={<PublicAppPage />} />
      </Routes>
    </BrowserRouter>
  );
}
