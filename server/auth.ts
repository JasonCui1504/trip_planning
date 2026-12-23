import { createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { NextFunction, Request, Response } from "express";
import { OWNER, type User } from "../shared/types.ts";

/**
 * Password login for when the app is on the public internet. Turned on by
 * setting APP_PASSWORD; with it unset (e.g. on your own Mac) everything stays
 * open and belongs to the owner.
 *
 * The owner signs in with APP_PASSWORD. Anyone else is a member: the owner
 * makes an invite link, and the person picks their own password with it.
 *
 * A successful login sets an HttpOnly cookie holding an expiry time signed
 * with SESSION_SECRET (or, if that's unset, a key derived from the password,
 * so changing the password logs every session out). A member's signature also
 * covers their password hash, so a new password or removed access ends it.
 */

const COOKIE = "tw_session";
const SESSION_DAYS = 30;
const INVITE_DAYS = 7;
const MAX_ATTEMPTS = 10;
const ATTEMPT_WINDOW_MS = 15 * 60_000;
export const MIN_PASSWORD = 8;

/** Someone who can sign in. The owner's record only holds their name. */
export interface Member {
  id: string;
  name: string;
  /** scrypt "salt:hash"; missing until they accept an invite, or once access is removed. */
  password?: string;
  invite?: { hash: string; expires: number };
  createdAt: string;
}

export interface MemberStore {
  listMembers(): Promise<Member[]>;
  getMember(id: string): Promise<Member | undefined>;
  saveMember(member: Member): Promise<Member>;
}

export interface AuthOptions {
  password?: string;
  secret?: string;
  now?: () => number;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();
const scryptAsync = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${(await scryptAsync(password, salt, 64)).toString("hex")}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  return same(await scryptAsync(password, salt, 64), Buffer.from(hash, "hex"));
}

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function createAuth({ password, secret, now = Date.now }: AuthOptions) {
  const enabled = Boolean(password);
  const key = secret || (password ? sha256(`trip-workshop:${password}`).toString("hex") : "");
  const sign = (payload: string) => createHmac("sha256", key).update(payload).digest("base64url");
  const attempts = new Map<string, { count: number; since: number }>();
  let members: MemberStore | undefined;

  const ownerUser = async (): Promise<User> => ({ id: OWNER, name: (await members?.getMember(OWNER))?.name || "Owner", owner: true });

  /** Who this request is from, or null when it isn't signed in. */
  async function currentUser(req: Request): Promise<User | null> {
    if (!enabled) return ownerUser();
    const raw = parseCookies(req.headers.cookie)[COOKIE];
    if (!raw) return null;
    const parts = raw.split(".");
    if (parts.length === 2) {
      const [exp, sig] = parts;
      return same(Buffer.from(sig), Buffer.from(sign(exp))) && Number(exp) > now() ? ownerUser() : null;
    }
    if (parts.length !== 3) return null;
    const [id, exp, sig] = parts;
    if (!(Number(exp) > now())) return null;
    const member = await members?.getMember(id);
    if (!member?.password || !same(Buffer.from(sig), Buffer.from(sign(`${id}.${exp}.${member.password}`)))) return null;
    return { id, name: member.name, owner: false };
  }

  function checkPassword(attempt: string): boolean {
    // Compare fixed-length digests so timing doesn't leak the length.
    return enabled && timingSafeEqual(sha256(attempt), sha256(password!));
  }

  function cookie(req: Request, value: string, maxAgeSeconds: number) {
    const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
  }

  function startSession(req: Request, res: Response, member?: Member) {
    const exp = String(now() + SESSION_DAYS * 86_400_000);
    const value = member ? `${member.id}.${exp}.${sign(`${member.id}.${exp}.${member.password}`)}` : `${exp}.${sign(exp)}`;
    res.setHeader("Set-Cookie", cookie(req, value, SESSION_DAYS * 86_400));
  }

  /** The member a token invites, if it's still good. */
  async function invited(token: unknown): Promise<Member | undefined> {
    if (typeof token !== "string") return undefined;
    const [id, code] = token.split(".");
    if (!id || !code) return undefined;
    const member = await members?.getMember(id);
    if (!member?.invite || member.invite.expires <= now()) return undefined;
    return same(Buffer.from(sha256(code).toString("hex")), Buffer.from(member.invite.hash)) ? member : undefined;
  }

  /** A fresh single-use invite; any earlier one stops working. */
  async function invite(member: Member): Promise<string> {
    const code = randomBytes(24).toString("base64url");
    await members!.saveMember({ ...member, invite: { hash: sha256(code).toString("hex"), expires: now() + INVITE_DAYS * 86_400_000 } });
    return `${member.id}.${code}`;
  }

  return {
    enabled,

    /** Where members are kept; the app connects its store on start. */
    connect(store: MemberStore) {
      members = store;
    },

    invite,
    newMember: (name: string): Member => ({ id: randomUUID(), name, createdAt: new Date(now()).toISOString() }),

    async session(req: Request, res: Response) {
      const user = await currentUser(req);
      res.json({ authRequired: enabled, authenticated: Boolean(user), ...(user && { user }) });
    },

    async login(req: Request, res: Response) {
      if (!enabled) return void res.json({ ok: true });
      const ip = req.ip ?? "unknown";
      const entry = attempts.get(ip);
      if (entry && now() - entry.since < ATTEMPT_WINDOW_MS && entry.count >= MAX_ATTEMPTS) {
        return void res.status(429).json({ error: "Too many attempts — try again in a few minutes." });
      }
      const attempt = typeof req.body?.password === "string" ? req.body.password.slice(0, 500) : "";
      const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      const all = name ? ((await members?.listMembers()) ?? []) : [];
      const member = all.find((m) => m.id !== OWNER && m.password && sameName(m.name, name));
      const isOwner = !name || all.some((m) => m.id === OWNER && sameName(m.name, name));
      const ok = member ? await passwordMatches(attempt, member.password!) : isOwner && checkPassword(attempt);
      if (!ok) {
        const fresh = !entry || now() - entry.since >= ATTEMPT_WINDOW_MS;
        attempts.set(ip, { count: fresh ? 1 : entry.count + 1, since: fresh ? now() : entry.since });
        return void res.status(401).json({ error: name ? "Wrong name or password." : "Wrong password." });
      }
      attempts.delete(ip);
      startSession(req, res, member);
      res.json({ ok: true });
    },

    logout(req: Request, res: Response) {
      res.setHeader("Set-Cookie", cookie(req, "", 0));
      res.json({ ok: true });
    },

    /** Who an invite link is for, so the page can greet them. */
    async inviteInfo(req: Request, res: Response) {
      const member = await invited(req.params.token);
      if (!member) return void res.status(404).json({ error: "This invite link has expired or was already used. Ask for a new one." });
      res.json({ name: member.name });
    },

    /** Accept an invite: set a password and sign in. */
    async join(req: Request, res: Response) {
      const member = await invited(req.body?.token);
      if (!member) return void res.status(404).json({ error: "This invite link has expired or was already used. Ask for a new one." });
      const chosen = req.body?.password;
      if (typeof chosen !== "string" || chosen.length < MIN_PASSWORD || chosen.length > 500) return void res.status(400).json({ error: `Use at least ${MIN_PASSWORD} characters.` });
      const { invite: _used, ...rest } = member;
      const saved = await members!.saveMember({ ...rest, password: await hashPassword(chosen) });
      startSession(req, res, saved);
      res.json({ ok: true });
    },

    /** Blocks API calls without a valid session, and notes who's calling. */
    async require(req: Request, res: Response, next: NextFunction) {
      const user = await currentUser(req);
      if (!user) return void res.status(401).json({ error: "Please log in." });
      res.locals.user = user;
      next();
    },

    /** For what only the owner may use: price tracking, API keys and invites. */
    ownerOnly(_req: Request, res: Response, next: NextFunction) {
      if ((res.locals.user as User).owner) return next();
      res.status(403).json({ error: "Only the owner can do that." });
    },
  };
}

export type Auth = ReturnType<typeof createAuth>;

export function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header?.split(";") ?? []) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
