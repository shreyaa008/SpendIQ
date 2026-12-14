
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { TrendingUp, ScanLine, Sparkles, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, TextField, Banner } from '../components/ui/index.jsx';
import { isEmail } from '../utils/validate.js';
import { useDocumentTitle } from '../hooks/index.js';

export function AuthArt() {
  return (
    <div className="auth-art">
      <span className="brand" style={{ color: 'inherit' }}>
        <span className="brand-mark" style={{ background: 'rgba(255,255,255,.18)' }}>S</span>
        SpendIQ AI
      </span>

      <div className="stack-lg">
        <h1>Know where your money went, and where it's going.</h1>
        <ul>
          <li><TrendingUp size={18} />Forecasts built from your own spending</li>
          <li><ScanLine size={18} />Scan receipts, review, save</li>
          <li><Sparkles size={18} />Ask your finances questions in plain English</li>
          <li><ShieldCheck size={18} />Private to your account</li>
        </ul>
      </div>

      <span className="small" style={{ opacity: .75 }}>
        Estimates are based on your history and are not financial advice.
      </span>
    </div>
  );
}

export default function Login() {
  useDocumentTitle('Sign in');

  const { login, verifyOtp, resendOtp } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [form, setForm] = useState({
    email: '',
    password: '',
    otp: '',
  });

  const [otpStep, setOtpStep] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const [otpExpiresAt, setOtpExpiresAt] = useState(null);
  const [currentTime, setCurrentTime] = useState(Date.now());

  // OTP countdown.
  useEffect(() => {
    if (!otpStep || !otpExpiresAt) return;

    const interval = setInterval(() => {
      setCurrentTime(Date.now());
    }, 250);

    return () => clearInterval(interval);
  }, [otpStep, otpExpiresAt]);

  const remainingSeconds = otpExpiresAt
    ? Math.max(0, Math.ceil((otpExpiresAt - currentTime) / 1000))
    : 0;

  const formatTime = (seconds) =>
    `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

  const set = (k) => (e) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  // Login and OTP verification.
  const submit = async (e) => {
    e.preventDefault();

    const v = {};

    if (!otpStep) {
      if (!isEmail(form.email)) {
        v.email = 'Enter a valid email address';
      }

      if (!form.password) {
        v.password = 'Enter your password';
      }
    } else {
      if (!/^\d{6}$/.test(form.otp)) {
        v.otp = 'Enter a valid 6-digit OTP';
      }

      if (remainingSeconds === 0) {
        setFormError('OTP expired. Please request a new code.');
        return;
      }
    }

    setErrors(v);
    if (Object.keys(v).length) return;

    setBusy(true);
    setFormError('');

    try {
      if (!otpStep) {
        await login(form.email.trim(), form.password);

        const expiry = Date.now() + 60 * 1000;
        setOtpExpiresAt(expiry);
        setCurrentTime(Date.now());
        setOtpStep(true);
      } else {
        await verifyOtp(form.email.trim(), form.otp);

        navigate(
          location.state?.from && location.state.from !== '/login'
            ? location.state.from
            : '/',
          { replace: true },
        );
      }
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Resend OTP.
  const handleResendOtp = async () => {
    if (remainingSeconds > 0 || busy) return;

    setBusy(true);
    setFormError('');
    setErrors({});

    try {
      await resendOtp(form.email.trim(), form.password);

      setForm((f) => ({ ...f, otp: '' }));

      const expiry = Date.now() + 60 * 1000;
      setOtpExpiresAt(expiry);
      setCurrentTime(Date.now());
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <AuthArt />

      <div className="auth-form">
        <form className="auth-card" onSubmit={submit} noValidate>
          <div>
            <h1>{otpStep ? 'Verify your email' : 'Welcome back'}</h1>

            <p className="muted" style={{ marginTop: 6 }}>
              {otpStep
                ? `Enter the verification code sent to ${form.email}.`
                : 'Sign in to your SpendIQ workspace.'}
            </p>
          </div>

          {formError && <Banner tone="neg">{formError}</Banner>}

          {!otpStep ? (
            <>
              <TextField
                label="Email"
                type="email"
                autoComplete="email"
                value={form.email}
                onChange={set('email')}
                error={errors.email}
                autoFocus
              />

              <TextField
                label="Password"
                type="password"
                autoComplete="current-password"
                value={form.password}
                onChange={set('password')}
                error={errors.password}
              />

              <Button type="submit" block loading={busy}>
                Send verification code
              </Button>

              <p className="muted small">
                New here? <Link to="/register">Create an account</Link>
              </p>
            </>
          ) : (
            <>
              <TextField
                label="6-digit OTP"
                type="text"
                autoComplete="one-time-code"
                value={form.otp}
                onChange={set('otp')}
                error={errors.otp}
                autoFocus
              />

              <p className="muted small">
                {remainingSeconds > 0
                  ? `OTP expires in ${formatTime(remainingSeconds)}`
                  : 'OTP expired. Please request a new code.'}
              </p>

              <Button
                type="submit"
                block
                loading={busy}
                disabled={busy || remainingSeconds === 0}
              >
                Verify OTP
              </Button>

              <Button
                type="button"
                block
                color="secondary"
                variant="outline"
                disabled={busy || remainingSeconds > 0}
                onClick={handleResendOtp}
              >
                {remainingSeconds > 0
                  ? `Resend OTP in ${formatTime(remainingSeconds)}`
                  : 'Resend OTP'}
              </Button>

              <Button
                type="button"
                block
                color="secondary"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setOtpStep(false);
                  setOtpExpiresAt(null);
                  setFormError('');
                  setErrors({});
                  setForm((f) => ({ ...f, otp: '' }));
                }}
              >
                Back to login
              </Button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
