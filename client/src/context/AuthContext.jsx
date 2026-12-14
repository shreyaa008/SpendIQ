
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, onUnauthorized } from '../api/client.js';
import { makeMoney } from '../utils/format.js';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;

    api.get('/auth/me')
      .then((r) => alive && setUser(r.data.user))
      .catch(() => {})
      .finally(() => alive && setLoading(false));

    return () => { alive = false; };
  }, []);

  useEffect(() => onUnauthorized(() => setUser(null)), []);

  // Step 1: Verify password and request an OTP.
  const login = useCallback(async (email, password) => {
    const r = await api.post('/auth/login', { email, password });
    return r.data;
  }, []);

  // Resend OTP after expiry.
  const resendOtp = useCallback(async (email, password) => {
    const r = await api.post('/auth/resend-otp', { email, password });
    return r.data;
  }, []);

  // Step 2: Authenticate only after successful OTP verification.
  const verifyOtp = useCallback(async (email, otp) => {
    const r = await api.post('/auth/verify-otp', { email, otp });
    setUser(r.data.user);
    return r.data.user;
  }, []);

  // Registration does not automatically create a login session.
  const register = useCallback(async (payload) => {
    const r = await api.post('/auth/register', payload);
    return r.data;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setUser(null);
    }
  }, []);

  const updateProfile = useCallback(async (patch) => {
    const r = await api.put('/auth/me', patch);
    setUser(r.data.user);
    return r.data.user;
  }, []);

  const money = useMemo(() => makeMoney(user?.currency), [user?.currency]);

  const value = useMemo(
    () => ({
      user,
      loading,
      login,
      resendOtp,
      verifyOtp,
      register,
      logout,
      updateProfile,
      money,
      setUser,
    }),
    [user, loading, login, resendOtp, verifyOtp, register, logout, updateProfile, money],
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
