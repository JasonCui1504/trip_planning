import { useState, type FormEvent } from "react";
import type { Person, Trip } from "../../shared/types.ts";
import { api } from "../api.ts";
import { usePeople } from "../people.tsx";
import { href } from "../router.ts";
import { Modal } from "./Modal.tsx";

const ACCESS = { active: "Can sign in", invited: "Invited, not joined yet", none: "No access" };

/** Your name, and (for the owner) who else can sign in. */
export function People({ authRequired }: { authRequired: boolean }) {
  const { me, people, reload } = usePeople();
  const [myName, setMyName] = useState(me.name);
  const [newName, setNewName] = useState("");
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const run = async (work: () => Promise<unknown>) => {
    setError("");
    setMessage("");
    try {
      await work();
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const showLink = (name: string, token: string) => {
    setCopied(false);
    setLink({ name, url: `${window.location.origin}/#/join/${token}` });
  };
  const saveName = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.renameMe(myName);
      setMessage("Saved.");
    });
  };
  const invite = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const added = await api.addPerson(newName);
      setNewName("");
      showLink(added.name, added.token);
    });
  };
  const again = (p: Person) => void run(async () => showLink(p.name, (await api.reinvite(p.id)).token));

  return (
    <div className="people">
      <div>
        <span className="eyebrow">People</span>
        <h1>Plan together</h1>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <section className="card">
        <h2>Your name</h2>
        <p className="muted small">Shown to the people you share trips with, next to what you add.</p>
        <form className="inline-add" onSubmit={saveName}>
          <input aria-label="Your name" value={myName} onChange={(e) => setMyName(e.target.value)} required />
          <button className="btn btn-secondary btn-sm" disabled={myName.trim() === me.name}>
            Save
          </button>
        </form>
        {message && <p className="muted small">{message}</p>}
      </section>
      {me.owner && (
        <section className="card">
          <h2>Who can sign in</h2>
          <p className="muted small">They see only the trips you share with them, and never your points, credits, price grids or price watches. On a shared trip, you each see the other's PTO for it.</p>
          <ul className="reward-list">
            {people.filter((p) => p.id !== me.id).map((p) => (
              <li key={p.id}>
                <div>
                  <strong>{p.name}</strong>
                  <span className="muted small">{ACCESS[p.access ?? "none"]}</span>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => again(p)}>
                  {p.access === "active" ? "Reset password" : "New invite link"}
                </button>
                {p.access !== "none" && (
                  <button className="btn btn-ghost btn-sm" onClick={() => confirm(`Stop ${p.name} from signing in? What they added stays.`) && void run(() => api.removeAccess(p.id))}>
                    Remove access
                  </button>
                )}
              </li>
            ))}
          </ul>
          {authRequired ? (
            <form className="inline-add" onSubmit={invite}>
              <input aria-label="Name" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Their name" required />
              <button className="btn btn-primary btn-sm">Create invite link</button>
            </form>
          ) : (
            <p className="muted small">Inviting people needs a password on the app: set APP_PASSWORD and restart.</p>
          )}
          {link && (
            <div className="invite-link">
              <p>
                Send this link to {link.name}. It works once, for 7 days, and lets whoever opens it choose the password.
              </p>
              <div className="inline-add">
                <input readOnly aria-label="Invite link" value={link.url} onFocus={(e) => e.target.select()} />
                <button className="btn btn-secondary btn-sm" onClick={() => void navigator.clipboard.writeText(link.url).then(() => setCopied(true), () => setError("Couldn't copy. Select the link and copy it."))}>
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** Pick who can see and edit one trip. */
export function ShareModal({ trip, onDone, onClose }: { trip: Trip; onDone: (trip: Trip) => void; onClose: () => void }) {
  const { me, people } = usePeople();
  const others = people.filter((p) => p.id !== me.id);
  const [chosen, setChosen] = useState(trip.sharedWith ?? []);
  const [error, setError] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      onDone(await api.shareTrip(trip.id, chosen));
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal title={`Share ${trip.name}`} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        {others.length > 0 ? (
          <>
            <p className="muted span-2">They can see and edit everything on this trip: dates, budget, ideas, bookings, plans, checklist and notes. You'll each see the other's PTO for it.</p>
            {others.map((p) => (
              <label key={p.id} className="check-row span-2">
                <input type="checkbox" checked={chosen.includes(p.id)} onChange={() => setChosen((c) => (c.includes(p.id) ? c.filter((x) => x !== p.id) : [...c, p.id]))} />
                {p.name}
              </label>
            ))}
          </>
        ) : (
          <p className="muted span-2">Nobody else can sign in yet. Invite someone first, then share the trip with them.</p>
        )}
        {error && <p className="error span-2">{error}</p>}
        <div className="form-actions span-2">
          {me.owner && (
            <a className="btn btn-ghost push-left" href={href({ page: "people" })}>
              Invite someone
            </a>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          {others.length > 0 && <button className="btn btn-primary">Save</button>}
        </div>
      </form>
    </Modal>
  );
}
