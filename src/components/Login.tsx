import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api } from "../api.ts";
import { Icon } from "../icons.tsx";

const NAME_KEY = "tw:name";
const remembered = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
};
const remember = (name: string) => {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // Private browsing: they'll type it next time.
  }
};

function Card({ title, onSubmit, children }: { title: string; onSubmit: (e: FormEvent) => void; children: ReactNode }) {
  return (
    <div className="login-page">
      <form className="card login-card" onSubmit={onSubmit}>
        <span className="brand">
          <span className="brand-mark">
            <Icon name="plane" size={15} />
          </span>
          Trip Workshop
        </span>
        <h1>{title}</h1>
        {children}
      </form>
    </div>
  );
}

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const [name, setName] = useState(remembered);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.login(name.trim(), password);
      remember(name.trim());
      onSuccess();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Welcome back" onSubmit={submit}>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" placeholder="Leave blank if it's your site" />
      </label>
      <label>
        Password
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="current-password" required />
      </label>
      {error && <p className="error small">{error}</p>}
      <button className="btn btn-primary" disabled={busy}>
        {busy ? "Checking…" : "Log in"}
      </button>
    </Card>
  );
}

/** Where an invite link lands: pick a password and you're in. */
export function Join({ token, onSuccess }: { token: string; onSuccess: () => void }) {
  const [name, setName] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.invite(token).then((i) => setName(i.name)).catch((e) => setError(e.message));
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.join(token, password);
      remember(name!);
      onSuccess();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Card title={name ? `Hi ${name}` : "Join"} onSubmit={submit}>
      {name && (
        <>
          <p className="muted small">Pick a password to start planning. Next time, sign in with the name {name} and this password.</p>
          <input type="hidden" name="username" value={name} autoComplete="username" />
          <label>
            Password
            <input type="password" value={password} minLength={8} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="new-password" placeholder="At least 8 characters" required />
          </label>
        </>
      )}
      {error && <p className="error small">{error}</p>}
      {name ? (
        <button className="btn btn-primary" disabled={busy}>
          {busy ? "Joining…" : "Join"}
        </button>
      ) : (
        <a href="#/">Go to sign in</a>
      )}
    </Card>
  );
}
