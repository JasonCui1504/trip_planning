import { useCallback, useEffect, useMemo, useState } from "react";
import type { Person, ProviderStatus, User } from "../shared/types.ts";
import { api, UNAUTHORIZED_EVENT, USAGE_EVENT, type SerpApiUsage } from "./api.ts";
import { Join, Login } from "./components/Login.tsx";
import { Home } from "./components/Home.tsx";
import { PriceWatch } from "./components/PriceWatch.tsx";
import { People } from "./components/People.tsx";
import { Planner } from "./components/Planner.tsx";
import { PointsOptimizer } from "./components/PointsOptimizer.tsx";
import { Prices } from "./components/Prices.tsx";
import { Setup } from "./components/Setup.tsx";
import { Workspace } from "./components/Workspace.tsx";
import { Icon } from "./icons.tsx";
import { PeopleContext } from "./people.tsx";
import { href, navigate, startPage, useRoute } from "./router.ts";

export function App() {
  const route = useRoute();
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [auth, setAuth] = useState<{ authRequired: boolean; authenticated: boolean; user?: User } | null>(null);
  const [people, setPeople] = useState<Person[]>([]);

  const loadSession = useCallback(() => api.session().then(setAuth), []);
  useEffect(() => {
    loadSession().catch(() => setAuth({ authRequired: false, authenticated: true }));
    const onUnauthorized = () => setAuth({ authRequired: true, authenticated: false });
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [loadSession]);

  const signedIn = auth?.authenticated ?? false;
  useEffect(() => {
    if (signedIn) api.providers().then(setProviders).catch(() => setProviders([]));
  }, [signedIn]);

  const reloadPeople = useCallback(async () => {
    const [list] = await Promise.all([api.people(), loadSession()]);
    setPeople(list);
  }, [loadSession]);
  const userId = auth?.user?.id;
  useEffect(() => {
    if (signedIn) api.people().then(setPeople).catch(() => setPeople([]));
  }, [signedIn, userId]);
  const me = auth?.user;
  const context = useMemo(() => me && { me, people, reload: reloadPeople }, [me, people, reloadPeople]);
  // The price tools and API setup belong to the owner.
  const owner = me?.owner ?? true;

  const [usage, setUsage] = useState<SerpApiUsage | null>(null);
  useEffect(() => {
    if (!signedIn || !owner) return setUsage(null);
    const load = () => api.usage().then(setUsage).catch(() => setUsage(null));
    load();
    window.addEventListener(USAGE_EVENT, load);
    return () => window.removeEventListener(USAGE_EVENT, load);
  }, [signedIn, owner]);

  if (!auth) return <div className="app" />;
  if (route.page === "join")
    return (
      <Join
        token={route.token}
        onSuccess={() => {
          void loadSession();
          navigate(startPage());
        }}
      />
    );
  if (!auth.authenticated) return <Login onSuccess={() => void loadSession()} />;

  const liveCount = providers.filter((p) => p.live).length;

  const page = (
    <div className="app">
      <header className="topbar">
        <a className="brand" href={href(startPage())}>
          <span className="brand-mark">
            <Icon name="plane" size={16} />
          </span>
          <span className="brand-text">Trip Workshop</span>
        </a>
        <nav className="topnav">
          {owner && (
            <a className={`topnav-link ${route.page === "prices" ? "active" : ""}`} href={href({ page: "prices" })}>
              Prices
            </a>
          )}
          <a className={`topnav-link nav-trips ${route.page === "home" || route.page === "trip" ? "active" : ""}`} href={href({ page: "home" })}>
            Trips
          </a>
          <a className={`topnav-link nav-planner ${route.page === "planner" ? "active" : ""}`} href={href({ page: "planner" })}>
            Planner
          </a>
          <a className={`topnav-link wide-only ${route.page === "points" ? "active" : ""}`} href={href({ page: "points" })}>
            Points
          </a>
          <a className={`topnav-link wide-only ${route.page === "people" ? "active" : ""}`} href={href({ page: "people" })}>
            People
          </a>
          {owner && (
            <>
              <a className={`topnav-link wide-only ${route.page === "watch" ? "active" : ""}`} href={href({ page: "watch" })}>
                Price watch
              </a>
              <a className={`topnav-link wide-only ${route.page === "setup" ? "active" : ""}`} href={href({ page: "setup" })}>
                Setup
              </a>
            </>
          )}
        </nav>
        {owner && providers.length > 0 && (
          <span
            className={`pill ${liveCount ? "pill-live" : "pill-off"}`}
            title={providers.map((p) => `${p.category}: ${p.provider}${p.live ? " (live)" : ""}`).join("\n")}
          >
            {liveCount ? `${liveCount}/${providers.length} categories live` : "No live data connected"}
          </span>
        )}
        {usage?.configured && <UsageCounter usage={usage} />}
        {auth.authRequired && (
          <button
            className="btn btn-ghost btn-sm"
            title={me && `Signed in as ${me.name}`}
            onClick={async () => {
              await api.logout();
              setAuth({ authRequired: true, authenticated: false });
            }}
          >
            Log out
          </button>
        )}
      </header>
      <main className="main">
        {route.page === "trip" ? <Workspace key={route.id} id={route.id} tab={route.tab} /> : route.page === "people" ? <People authRequired={auth.authRequired} /> : route.page === "watch" && owner ? <PriceWatch /> : route.page === "setup" && owner ? <Setup /> : route.page === "prices" && owner ? <Prices id={route.id} /> : route.page === "planner" ? <Planner /> : route.page === "points" ? <PointsOptimizer /> : <Home />}
      </main>
    </div>
  );
  return context ? <PeopleContext.Provider value={context}>{page}</PeopleContext.Provider> : page;
}

/** SerpApi searches left this month (each flight search, and each date on a flight grid, uses one). */
function UsageCounter({ usage }: { usage: SerpApiUsage }) {
  if (usage.error || usage.left === undefined)
    return (
      <span className="usage-counter usage-low" title={usage.error ?? "SerpApi didn't say how many searches are left"}>
        <span className="usage-suffix">Flight searches: </span>?
      </span>
    );
  const low = usage.limit ? usage.left / usage.limit < 0.15 : usage.left < 30;
  return (
    <span className={`usage-counter ${low ? "usage-low" : ""}`} title={`SerpApi${usage.plan ? ` (${usage.plan})` : ""}: flight searches left this month. Each date on a flight grid uses one.`}>
      <strong>{usage.left.toLocaleString()}</strong>
      {usage.limit ? ` / ${usage.limit.toLocaleString()}` : ""}
      <span className="usage-suffix"> searches left</span>
    </span>
  );
}
