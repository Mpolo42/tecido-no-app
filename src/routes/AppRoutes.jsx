import { Routes, Route, Navigate } from 'react-router-dom';
import Home from '../pages/Home';
import CadastroPage from '../pages/CadastroPage';
import Login from '../pages/Login';
import { Suspense, lazy } from 'react';
import AdminGate from '../components/AdminGate';
import ResetPassword from '../pages/ResetPassword';
import PrivacyPage from '../pages/PrivacyPage';
import NotFound from '../pages/NotFound';

const AdminDashboard = lazy(() => import('../pages/AdminDashboard'));

export default function AppRoutes({ session, authLoading, ...formProps }) {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/cadastro" element={<CadastroPage {...formProps} />} />
      <Route path="/privacidade" element={<PrivacyPage />} />
      <Route path="/login" element={authLoading ? <p role="status" className="text-center p-12">Verificando sessão…</p> : session ? <Navigate to="/admin" replace /> : <Login />} />
      <Route path="/admin" element={authLoading ? <p role="status" className="text-center p-12">Verificando sessão…</p> : <AdminGate key={session?.user?.id} session={session}><Suspense fallback={<p role="status" className="p-12 text-center">Abrindo painel…</p>}><AdminDashboard session={session} /></Suspense></AdminGate>} />
      <Route path="/redefinir-senha" element={<ResetPassword />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
