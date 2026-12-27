import { useState, type CSSProperties, type FormEvent } from "react";
import { CATEGORY_COLORS, type CalendarCategory, type CalendarEntry, type CategoryColor, type EntryUse, type NoteList, type Planner, type PlannerNote } from "../../shared/types.ts";
import { BUILT_IN_CATEGORIES, addDays, defaultUse, entryUses } from "../../shared/planner.ts";
import { dateRange, longDate } from "../format.ts";
import { Icon } from "../icons.tsx";
import { Modal } from "./Modal.tsx";
import type { PlannerActions } from "./Planner.tsx";

export const colorOf = (planner: Planner, categoryId: string) => CATEGORY_COLORS[planner.categories.find((c) => c.id === categoryId)?.color ?? "grey"];
export const datesLabel = (start: string, end: string) => (start === end ? longDate(start) : dateRange(start, end));
const MAX_DAYS = 366;

/** A category's swatch as it looks on the calendar: working from home and flights are outlines, the rest are filled. */
export function categoryLook(id: string, color: string): { className?: string; style?: CSSProperties } {
  if (id === "wfh") return { className: "cal-wfh" };
  if (id === "flights") return { className: "cal-line", style: { borderColor: color } };
  return { style: { background: color } };
}

export function CategoryDot({ id, color }: { id: string; color: string }) {
  const { className = "", style } = categoryLook(id, color);
  return <i className={`brush-dot ${className}`} style={style} />;
}

/** Runs a save, keeping the dialog open with the reason if it fails. */
function useSave(onClose: () => void) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return { error, busy, save };
}

function CategorySelect({ planner, value, onChange }: { planner: Planner; value: string; onChange: (id: string) => void }) {
  return (
    <label>
      Category
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {planner.categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A holiday, quitting date or anything else marked on the calendar. */
export function EntryModal({ entry, planner, actions, onClose }: { entry: CalendarEntry; planner: Planner; actions: PlannerActions; onClose: () => void }) {
  const isNew = !planner.entries.some((e) => e.id === entry.id);
  const [form, setForm] = useState({ ...entry, uses: entryUses(entry) });
  const { error, busy, save } = useSave(onClose);
  const others = planner.entries.filter((e) => e.id !== entry.id);
  const category = planner.categories.find((c) => c.id === form.categoryId);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save(() => actions.saveSettings({ entries: [...others, { ...form, name: form.name.trim() || category?.name || "" }] }));
  };

  return (
    <Modal title={isNew ? "Add to the calendar" : "Edit calendar entry"} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <CategorySelect planner={planner} value={form.categoryId} onChange={(categoryId) => setForm({ ...form, categoryId, ...(isNew && { uses: defaultUse(categoryId) }) })} />
        <label>
          Name
          <input value={form.name} placeholder={category?.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
        </label>
        <label>
          First day
          <input type="date" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value, end: form.end < e.target.value ? e.target.value : form.end })} required />
        </label>
        <label>
          Last day
          <input type="date" value={form.end} min={form.start} max={form.start && addDays(form.start, MAX_DAYS - 1)} onChange={(e) => setForm({ ...form, end: e.target.value })} required />
        </label>
        <label className="span-2">
          Workdays in it
          <select value={form.uses} onChange={(e) => setForm({ ...form, uses: e.target.value as EntryUse })}>
            <option value="sick">Use sick days</option>
            <option value="pto">Use PTO</option>
            <option value="wfh">Are worked from home</option>
            <option value="off">Are paid days off (use nothing)</option>
            <option value="none">Don't change (just a marker)</option>
          </select>
        </label>
        {form.uses !== "none" && <p className="muted small span-2">Weekends and paid holidays aren't counted.</p>}
        {error && <p className="error span-2">{error}</p>}
        <div className="form-actions span-2">
          {!isNew && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => save(() => actions.saveSettings({ entries: others }))}>
              Delete
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {isNew ? "Add" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function CategoriesModal({ planner, actions, onClose }: { planner: Planner; actions: PlannerActions; onClose: () => void }) {
  const [list, setList] = useState(planner.categories);
  const { error, busy, save } = useSave(onClose);
  const change = (id: string, patch: Partial<CalendarCategory>) => setList(list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const inUse = (id: string) => [...planner.entries, ...planner.noteLists].some((x) => x.categoryId === id);
  const colors = Object.keys(CATEGORY_COLORS) as CategoryColor[];

  return (
    <Modal title="Calendar categories" onClose={onClose}>
      <form
        className="category-list"
        onSubmit={(e) => {
          e.preventDefault();
          save(() => actions.saveSettings({ categories: list }));
        }}
      >
        {list.map((c) => (
          <div key={c.id} className="category-row">
            <CategoryDot id={c.id} color={CATEGORY_COLORS[c.color]} />
            <input aria-label="Category name" value={c.name} placeholder="Name" onChange={(e) => change(c.id, { name: e.target.value })} required />
            <select aria-label={`Color for ${c.name || "new category"}`} value={c.color} disabled={c.id === "wfh"} onChange={(e) => change(c.id, { color: e.target.value as CategoryColor })}>
              {colors.map((color) => (
                <option key={color} value={color}>
                  {c.id === "wfh" ? "Outline" : color[0].toUpperCase() + color.slice(1)}
                </option>
              ))}
            </select>
            <button type="button" className="icon-btn" aria-label={`Remove ${c.name || "category"}`} title={BUILT_IN_CATEGORIES.includes(c.id) ? "Always here" : inUse(c.id) ? "In use on the calendar or in your notes" : "Remove"} disabled={BUILT_IN_CATEGORIES.includes(c.id) || inUse(c.id) || list.length === 1} onClick={() => setList(list.filter((x) => x.id !== c.id))}>
              <Icon name="trash" size={15} />
            </button>
          </div>
        ))}
        <div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setList([...list, { id: crypto.randomUUID(), name: "", color: colors.find((x) => !list.some((c) => c.color === x)) ?? "grey" }])}>
            <Icon name="plus" size={13} /> Add a category
          </button>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

const blankNote = (): PlannerNote => ({ id: crypto.randomUUID(), text: "" });

/** A plan that's only typed notes, each with dates if it needs them. */
export function NoteListModal({ list, planner, actions, onClose }: { list: NoteList | null; planner: Planner; actions: PlannerActions; onClose: () => void }) {
  const [form, setForm] = useState<NoteList>(() => list ?? { id: crypto.randomUUID(), name: "", categoryId: (planner.categories.find((c) => c.id === "medical") ?? planner.categories[0]).id, notes: [blankNote()] });
  const { error, busy, save } = useSave(onClose);
  const change = (id: string, patch: Partial<PlannerNote>) => setForm({ ...form, notes: form.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
  const others = planner.noteLists.filter((l) => l.id !== form.id);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = { ...form, notes: form.notes.filter((n) => n.text.trim() || n.start) };
    save(() => actions.saveSettings({ noteLists: list ? planner.noteLists.map((l) => (l.id === list.id ? next : l)) : [...others, next] }));
  };

  return (
    <Modal title={list ? list.name : "Add notes"} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <label>
          Title
          <input value={form.name} placeholder="Surgery" onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
        </label>
        <CategorySelect planner={planner} value={form.categoryId} onChange={(categoryId) => setForm({ ...form, categoryId })} />
        <div className="span-2 note-rows">
          <span className="field-label">Notes</span>
          <p className="muted small">Dates are optional. A note with dates shows on the calendar.</p>
          {form.notes.map((n, i) => (
            <div key={n.id} className="note-row">
              <textarea rows={2} aria-label={`Note ${i + 1}`} value={n.text} placeholder="Ask about recovery time" onChange={(e) => change(n.id, { text: e.target.value })} />
              <div className="note-row-dates">
                <input
                  type="date"
                  aria-label={`Note ${i + 1}, first day`}
                  value={n.start ?? ""}
                  onChange={(e) => {
                    const start = e.target.value || undefined;
                    change(n.id, { start, end: start && (n.end && n.end >= start ? n.end : start) });
                  }}
                />
                <span className="muted small">to</span>
                <input type="date" aria-label={`Note ${i + 1}, last day`} value={n.end ?? ""} min={n.start} max={n.start && addDays(n.start, MAX_DAYS - 1)} disabled={!n.start} onChange={(e) => change(n.id, { end: e.target.value || n.start })} />
                <button type="button" className="icon-btn" aria-label={`Remove note ${i + 1}`} onClick={() => setForm({ ...form, notes: form.notes.filter((x) => x.id !== n.id) })}>
                  <Icon name="trash" size={15} />
                </button>
              </div>
            </div>
          ))}
          <div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setForm({ ...form, notes: [...form.notes, blankNote()] })}>
              <Icon name="plus" size={13} /> Add another note
            </button>
          </div>
        </div>
        {error && <p className="error span-2">{error}</p>}
        <div className="form-actions span-2">
          {list && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => window.confirm(`Delete "${list.name}" and its notes?`) && save(() => actions.saveSettings({ noteLists: others }))}>
              Delete
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
