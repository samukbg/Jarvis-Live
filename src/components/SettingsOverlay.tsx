import React, { useState, useEffect, useCallback } from 'react';
import { useStore, API_KEY, DEFAULT_AVATAR } from '../store';
import { Settings as SettingsIcon, SlidersHorizontal, Server, AudioLines, UserRound, Briefcase, Puzzle, type LucideIcon } from 'lucide-react';
import { Pressable, Sheet, alpha, palette } from '../ui';
import { CreateAvatarModal } from './CreateAvatarModal';
import { AvatarPicker } from './AvatarPicker';
import { Section } from './SettingsSection';
import { AvatarServerSection, VoiceSection } from './ComputerSettings';
import { BusinessSettings } from './BusinessSettings';
import { CalendarSettings } from './CalendarSettings';
import { HealthSettings } from './HealthSettings';
import { WakeSettings } from './WakeSettings';

/** Settings, by what the user comes for. Deep links (openSettings('calendar')…) land on their tab. */
type TabId = 'general' | 'server' | 'voice' | 'avatar' | 'apps' | 'more';
const TABS: { id: TabId; label: string; icon: LucideIcon; blurb: string }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, blurb: 'Language and hands-free listening on this device.' },
  { id: 'server', label: 'Server', icon: Server, blurb: 'The Jarvis server your agents run on.' },
  { id: 'voice', label: 'Voice', icon: AudioLines, blurb: "Jarvis's live voice and the voice it speaks with." },
  { id: 'avatar', label: 'Live avatar', icon: UserRound, blurb: 'Who appears in Avatar mode, and the GPU server that renders it.' },
  { id: 'apps', label: 'Business & calendar', icon: Briefcase, blurb: 'Your businesses dashboard and your calendars.' },
  { id: 'more', label: 'Integrations', icon: Puzzle, blurb: "Feeds, wallet, biometrics, a local TTS server and the agents' models." },
];
const SECTION_TAB: Record<string, TabId> = { server: 'server', handsfree: 'general', avatar: 'avatar', calendar: 'apps', businesses: 'apps', voice: 'voice', wallet: 'more', health: 'more' };
const TAB_KEY = 'jarvis.settingsTab';
const savedTab = (): TabId => {
  try {
    const t = localStorage.getItem(TAB_KEY) as TabId | null;
    return t && TABS.some((x) => x.id === t) ? t : 'general';
  } catch { return 'general'; }
};

export const SettingsOverlay: React.FC = () => {
  const { 
    settingsOpen, setSettingsOpen, 
    hostUrl, apiKey, activeServerUrl, activeServerName, serverError,
    appLanguage, ttsServer, cryptoWallet, newsRssUrl,
    avatarId, updateSettings, installedAgents,
    availableModels, selectedModels, setSelectedModel,
    avatarTrainingJobs 
  } = useStore();

  const [localHost, setLocalHost] = useState(hostUrl);
  const [localApiKey, setLocalApiKey] = useState(apiKey);
  const [localLang, setLocalLang] = useState(appLanguage);
  const [localTts, setLocalTts] = useState(ttsServer);
  const [localWallet, setLocalWallet] = useState(cryptoWallet);
  const [localNews, setLocalNews] = useState(newsRssUrl);
  const [localAvatarId, setLocalAvatarId] = useState(avatarId || DEFAULT_AVATAR);
  const [showCreateModal, setShowCreateModal] = useState(false);
  // Only the avatars the connected server has (others would render as a fallback avatar).
  const [avatarOptions, setAvatarOptions] = useState<string[]>([]);
  useEffect(() => {
    if (!settingsOpen || !activeServerUrl) return;
    fetch(`${activeServerUrl}/api/avatar/avatars`, { headers: { 'x-api-key': API_KEY } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const list: string[] = (d?.avatars || []).map((a: string) => a.toLowerCase());
        if (!list.length) return;
        setAvatarOptions(list);
        setLocalAvatarId((cur) => (list.includes(cur) ? cur : list.includes(DEFAULT_AVATAR) ? DEFAULT_AVATAR : list[0]));
      })
      .catch(() => {});
  }, [settingsOpen, activeServerUrl]);

  useEffect(() => {
    setLocalHost(hostUrl);
    setLocalApiKey(apiKey);
    setLocalLang(appLanguage);
    setLocalTts(ttsServer);
    setLocalWallet(cryptoWallet);
    setLocalNews(newsRssUrl);
    setLocalAvatarId(avatarId || DEFAULT_AVATAR);
  }, [hostUrl, apiKey, appLanguage, ttsServer, cryptoWallet, newsRssUrl, avatarId, settingsOpen]);

  const [tab, setTabState] = useState<TabId>(savedTab);
  const setTab = useCallback((t: TabId) => {
    setTabState(t);
    try { localStorage.setItem(TAB_KEY, t); } catch { /* private mode: not remembered */ }
    document.querySelector('[data-settings-root]')?.closest('.overflow-y-auto')?.scrollTo?.({ top: 0 });
    // Phones: the tab row scrolls sideways — keep the chosen tab in view.
    requestAnimationFrame(() => document.querySelector(`[data-testid="settings-tab-${t}"]`)?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' }));
  }, []);

  // Opened at a section (openSettings('calendar') from the agenda card…): its tab, then the
  // section scrolled into view once laid out; it pulses briefly so the eye finds it.
  const settingsSection = useStore((st) => st.settingsSection);
  useEffect(() => {
    if (!settingsOpen || !settingsSection) return;
    const target = SECTION_TAB[settingsSection];
    const show = setTimeout(() => { if (target) setTab(target); }, 0);
    const t = setTimeout(() => {
      const el = document.getElementById(`settings-${settingsSection}`);
      useStore.setState({ settingsSection: null });
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 900);
      (el.firstElementChild as HTMLElement | null ?? el).animate?.([{ boxShadow: `0 0 0 0 ${alpha(palette.accent, 0)}` }, { boxShadow: `0 0 0 3px ${alpha(palette.accent, 120)}` }, { boxShadow: `0 0 0 0 ${alpha(palette.accent, 0)}` }], { duration: 1400, easing: 'ease-out' });
    }, 350);
    return () => { clearTimeout(show); clearTimeout(t); };
  }, [settingsOpen, settingsSection, setTab]);

  const handleSave = () => {
    updateSettings({
      hostUrl: localHost.trim(),
      apiKey: localApiKey.trim(),
      appLanguage: localLang,
      ttsServer: localTts,
      cryptoWallet: localWallet,
      newsRssUrl: localNews,
      avatarId: localAvatarId,
    });
    setSettingsOpen(false);
  };

  const handleDeleteCustomAvatar = async (targetId: string) => {
    if (!confirm(`Are you sure you want to delete custom avatar "${targetId.toUpperCase()}"?`)) return;
    try {
      if (!activeServerUrl) throw new Error('Not connected to a Jarvis server');
      const res = await fetch(`${activeServerUrl}/api/avatar/${targetId}`, { method: 'DELETE', headers: { 'x-api-key': API_KEY } });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to delete avatar');
      }
      setAvatarOptions(prev => prev.filter(a => a !== targetId));
      if (localAvatarId === targetId) {
        setLocalAvatarId(DEFAULT_AVATAR);
      }
    } catch (e: any) {
      alert(e.message || 'Failed to delete avatar');
    }
  };

  const handleCloseCreateModal = useCallback(() => {
    setShowCreateModal(false);
  }, []);

  const handleAvatarCreated = useCallback((newId: string) => {
    setAvatarOptions(prev => prev.includes(newId) ? prev : [newId, ...prev]);
    const job = avatarTrainingJobs?.[newId];
    if (!job || job.status === 'ready') {
      setLocalAvatarId(newId);
    }
  }, [avatarTrainingJobs]);

  const chip = (active: boolean, accent: string = palette.accent) => ({
    className: 'flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 t-subhead capitalize transition-colors',
    style: active
      ? { background: alpha(accent, 40), borderColor: alpha(accent, 140), color: accent }
      : { background: palette.surfaceRaised, borderColor: palette.stroke, color: palette.textSecondary },
  });
  const input = 'w-full rounded-[14px] border border-stroke bg-surface-raised px-4 py-2.5 t-body text-text outline-none transition-colors placeholder:text-text-3 focus:border-accent/70';

  const renderModelSelector = (agent: string, title: string) => {
    const models = availableModels?.[agent] || [];
    if (!models.length) return null;
    return (
      <div key={agent} className="flex flex-col gap-2">
        <span className="t-subhead" style={{ color: palette.textSecondary }}>{title}</span>
        <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
          {models.map(m => (
            <button key={m} type="button" onClick={() => setSelectedModel(agent, m)} {...chip(selectedModels[agent] === m)}>
              <span className="normal-case">{m}</span>
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <>
      <Sheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Settings"
        subtitle={activeServerName ? `Connected to ${activeServerName}` : serverError ? 'Not connected' : 'Connecting…'}
        icon={SettingsIcon}
        width={880}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Pressable onClick={() => setSettingsOpen(false)} className="h-10 rounded-full px-5 t-subhead" style={{ background: palette.surfaceRaised, color: palette.textSecondary }}>Cancel</Pressable>
            <Pressable onClick={handleSave} className="h-10 rounded-full px-5 t-subhead" style={{ background: palette.accent, color: palette.textInverse }}>Save &amp; reconnect</Pressable>
          </div>
        }
      >
        <div data-settings-root className="flex flex-col gap-4 md:min-h-[min(640px,70vh)] md:flex-row md:gap-5">
          {/* Phones: a row of tabs that scrolls; wider: a sidebar that stays put. */}
          <nav aria-label="Settings sections" className="sticky top-0 z-10 -mx-6 flex shrink-0 gap-1.5 overflow-x-auto px-6 pb-2 pt-1 scrollbar-thin md:mx-0 md:w-48 md:flex-col md:self-start md:overflow-visible md:rounded-[16px] md:p-1.5" style={{ background: alpha(palette.surface, 235) }}>
            {TABS.map((t) => {
              const on = tab === t.id;
              const Icon = t.icon;
              return (
                <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={on ? 'page' : undefined} data-testid={`settings-tab-${t.id}`}
                  className={`flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-left t-subhead transition-colors md:rounded-[12px] md:px-3 md:py-2 ${on ? '' : 'border-stroke bg-surface-raised hover:text-text md:border-transparent md:bg-transparent md:hover:bg-surface-raised'}`}
                  style={on ? { background: alpha(palette.accent, 36), borderColor: alpha(palette.accent, 120), color: palette.accent } : { color: palette.textSecondary }}>
                  <Icon size={15} className="shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <header className="flex flex-col gap-0.5 px-1">
              <h3 className="t-headline">{TABS.find((t) => t.id === tab)?.label}</h3>
              <p className="t-footnote" style={{ color: palette.textTertiary }}>{TABS.find((t) => t.id === tab)?.blurb}</p>
            </header>

            {tab === 'general' && (
              <>
                <Section title="Conversation">
            <div className="flex flex-col gap-2">
              <span className="t-subhead" style={{ color: palette.textSecondary }}>Default language</span>
              <div className="flex flex-wrap gap-1.5">
                {[['en', 'English'], ['pt', 'Português'], ['es', 'Español'], ['fr', 'Français'], ['it', 'Italiano']].map(([lang, name]) => (
                  <button key={lang} type="button" onClick={() => setLocalLang(lang)} {...chip(localLang === lang)}>{name}</button>
                ))}
              </div>
            </div>
                </Section>
                {/* Per device (this browser / this app): kept locally, never sent to the server. */}
                <div id="settings-handsfree" className="flex scroll-mt-4 flex-col gap-3">
                  <WakeSettings />
                </div>
              </>
            )}

            {tab === 'server' && (
              <div id="settings-server" className="flex scroll-mt-4 flex-col gap-3">
          <Section title="Server" aside={<span className="t-footnote" style={{ color: serverError ? palette.warning : palette.textTertiary }}>{activeServerName || (serverError ? 'Not connected' : 'Connecting…')}</span>}>
            <input type="text" value={localHost} onChange={e => setLocalHost(e.target.value)} placeholder="https://your-domain.com or http://192.168.1.10:4000" className={input} />
            <input type="password" value={localApiKey} onChange={e => setLocalApiKey(e.target.value)} placeholder="The server's API key (API_KEY in backend/.env)" autoComplete="off" className={input} />
            <p className="t-footnote" style={{ color: palette.textTertiary }}>Your agents and voice run on this server. The live avatar can use a separate GPU server: Live avatar → Live avatar server.</p>
            {serverError && <p className="t-footnote" style={{ color: palette.warning }}>{serverError}</p>}
          </Section>
              </div>
            )}

            {tab === 'voice' && (
              <div id="settings-voice" className="flex scroll-mt-4 flex-col gap-3">
                <VoiceSection open={settingsOpen} />
              </div>
            )}

            {tab === 'avatar' && (
              <>
                <div id="settings-avatar" className="flex scroll-mt-4 flex-col gap-3">
                  <AvatarServerSection open={settingsOpen} />
                </div>
                <Section title="Avatar">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="t-subhead" style={{ color: palette.textSecondary }}>Who appears in Avatar mode</span>
                <span className="t-footnote" style={{ color: palette.textTertiary }}>{avatarOptions.length || 1} available</span>
              </div>
              <AvatarPicker
                avatars={avatarOptions.length ? avatarOptions : [localAvatarId]}
                selected={localAvatarId}
                serverUrl={activeServerUrl || ''}
                trainingJobs={avatarTrainingJobs}
                onSelect={setLocalAvatarId}
                onCreate={() => setShowCreateModal(true)}
                onDelete={handleDeleteCustomAvatar}
              />
            </div>
                </Section>
              </>
            )}

            {tab === 'apps' && (
              <>
                {/* Shown only to this server's owner. */}
                <BusinessSettings open={settingsOpen} />
                <CalendarSettings open={settingsOpen} />
                {!activeServerUrl && <p className="t-footnote" style={{ color: palette.textTertiary }}>Connect to your Jarvis server first (Server).</p>}
              </>
            )}

            {tab === 'more' && (
              <>
          <Section title="Integrations">
            <label className="flex flex-col gap-1.5">
              <span className="t-subhead" style={{ color: palette.textSecondary }}>Local TTS server <span style={{ color: palette.textTertiary }}>· optional</span></span>
              <input type="text" value={localTts} onChange={e => setLocalTts(e.target.value)} placeholder="Kokoro TTS endpoint" className={input} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="t-subhead" style={{ color: palette.textSecondary }}>Crypto wallet addresses <span style={{ color: palette.textTertiary }}>· any chain, comma-separated</span></span>
              <input type="text" value={localWallet} onChange={e => setLocalWallet(e.target.value)} placeholder="0x… (Ethereum, Base, BNB…), a Solana, Bitcoin or Tron address" className={input} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
              <span className="t-footnote" style={{ color: palette.textTertiary }}>Public addresses only, read-only: Ethereum, Base, Polygon, Arbitrum, Optimism, BNB Chain, Avalanche, Solana, Bitcoin and Tron. Jarvis never asks for keys.</span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="t-subhead" style={{ color: palette.textSecondary }}>News RSS feeds <span style={{ color: palette.textTertiary }}>· comma-separated</span></span>
              <input type="text" value={localNews} onChange={e => setLocalNews(e.target.value)} placeholder="https://…/rss.xml, …" className={input} />
            </label>
          </Section>
          <HealthSettings />
          {installedAgents.some(a => (availableModels?.[a.id] || []).length) && (
            <Section title="Agents' default models">
              {installedAgents.map(a => renderModelSelector(a.id, a.id === 'gemini' ? 'Antigravity' : a.name))}
            </Section>
          )}
              </>
            )}
          </div>
        </div>
      </Sheet>

      <CreateAvatarModal
        isOpen={showCreateModal}
        onClose={handleCloseCreateModal}
        onAvatarCreated={handleAvatarCreated}
      />
    </>
  );
};
