import { createContext, useCallback, useContext, useEffect, useState } from "react";

export const TABS = ["live", "parking", "photos", "settings"] as const;
export type TabId = (typeof TABS)[number];

const isTab = (value: string): value is TabId => (TABS as readonly string[]).includes(value);
const fromHash = (): TabId => {
  const hash = location.hash.slice(1);
  return isTab(hash) ? hash : "live";
};

/** The selected tab, kept in the URL hash so a reload or shared link opens the same tab. */
export function useTab(): [TabId, (tab: TabId) => void] {
  const [tab, setTabState] = useState<TabId>(fromHash);

  useEffect(() => {
    const onHash = () => setTabState(fromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const setTab = useCallback((next: TabId) => {
    setTabState(next);
    // Replace rather than push, so Back leaves the app instead of stepping through tabs.
    history.replaceState(null, "", `#${next}`);
    window.scrollTo({ top: 0 });
  }, []);

  return [tab, setTab];
}

/** True when the surrounding tab panel is the one on screen. Lets hidden panels stop streaming and polling. */
export const TabActiveContext = createContext(true);
export const useTabActive = () => useContext(TabActiveContext);
