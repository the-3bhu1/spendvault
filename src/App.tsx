import { lazy, Suspense, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Home, Wallet, ReceiptText, Users, Sparkles, LayoutGrid, ChevronRight, Calendar, HandCoins, LogOut, MessageSquare, X } from 'lucide-react';
import Dashboard from './components/Dashboard';
import Accounts from './components/Accounts';
import Transactions, { type TransactionsFilterRequest, type TransactionsLogRequest } from './components/Transactions';
import SplashScreen from './components/SplashScreen';
import TransparentLogo from './components/TransparentLogo';
import ProfileAvatar from './components/ProfileAvatar';

import { useFinance } from './FinanceContext';
import AuthScreen from './components/AuthScreen';
import BillAlertBanner from './components/BillAlertBanner';
import GiftCardExpiryBanner from './components/GiftCardExpiryBanner';
import { UpdatePrompt } from './components/UpdatePrompt';
import { useSoftKeyboardOpen } from './useSoftKeyboardOpen';
import type { Account } from './types';
import SmsReader from './services/SmsService';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

const screenLoaders = {
  settings: () => import('./components/Settings'),
  splits: () => import('./components/Splits'),
  insights: () => import('./components/Insights'),
  bills: () => import('./components/UpcomingBills'),
  debts: () => import('./components/Debts'),
  wealth: () => import('./components/Wealth').then(m => ({ default: m.Wealth })),
  cards: () => import('./components/CreditCards'),
  askVault: () => import('./components/AskVault'),
  onboarding: () => import('./components/OnboardingScreen'),
  statement: () => import('./components/AccountStatement'),
  tour: () => import('./components/AppTour'),
};
const Settings = lazy(screenLoaders.settings);
const Splits = lazy(screenLoaders.splits);
const Insights = lazy(screenLoaders.insights);
const UpcomingBills = lazy(screenLoaders.bills);
const Debts = lazy(screenLoaders.debts);
const Wealth = lazy(screenLoaders.wealth);
const CreditCards = lazy(screenLoaders.cards);
const AskVault = lazy(screenLoaders.askVault);
const OnboardingScreen = lazy(screenLoaders.onboarding);
const AccountStatement = lazy(screenLoaders.statement);
const AppTour = lazy(screenLoaders.tour);

const preloadScreens = () => {
  for (const load of Object.values(screenLoaders)) load().catch(() => {});
};

export type Tab = 'dashboard' | 'accounts' | 'transactions' | 'insights' | 'settings' | 'splits' | 'bills' | 'debts' | 'wealth' | 'cards';

function App() {
  const { data, addToSmsQueue, isAuthenticated, setAuthenticated } = useFinance();
  const [activeTab, setActiveTab] = useState<Tab>('dashboard');
  // An account to bring into view on the Accounts tab (the gift card alert opens its card); `n` makes a repeat ask a new one.
  const [accountReveal, setAccountReveal] = useState<{ id: string; n: number } | null>(null);
  const softKeyboardOpen = useSoftKeyboardOpen();
  const [showSplash, setShowSplash] = useState(true);
  // The account AND the cycle to open it at: a Statements row names a specific closed month, and
  // carrying only the account would land every one of them on today's cycle instead.
  const [selectedAccountForStatement, setSelectedAccountForStatement] = useState<{ account: Account; cycle?: string } | null>(null);
  // "View all" under a debit card's or an asset's Recent Activity: the Transactions tab stays mounted, so the jump is handed to
  // it as a request, and the nonce makes asking for the same card twice still count.
  const [txFilterRequest, setTxFilterRequest] = useState<TransactionsFilterRequest | null>(null);
  const openTransactionsFor = (accountId: string) => {
    setTxFilterRequest({ accountId, nonce: Date.now() });
    setActiveTab('transactions');
  };
  const [txLogRequest, setTxLogRequest] = useState<TransactionsLogRequest | null>(null);
  const openLogFormWith = (prefill: TransactionsLogRequest['prefill'], onSaved?: () => void) => {
    setTxLogRequest({ prefill, onSaved, nonce: Date.now() });
    setActiveTab('transactions');
  };
  const [isHubOpen, setIsHubOpen] = useState(false);
  const [isAskVaultOpen, setIsAskVaultOpen] = useState(false);
  const mainTabs: Tab[] = ['dashboard', 'accounts', 'transactions', 'settings'];
  const activeIndex = mainTabs.indexOf(activeTab);

  const appRootRef = useRef<HTMLDivElement>(null);
  const shouldLockOnReturnRef = useRef(false);
  const lastBackgroundTimeRef = useRef<number>(0);
  const scrollPositions = useRef<Record<string, number>>({});
  /* LATEST-VALUE REFS, so the SMS listeners below can read today's callback and today's setting
     without being torn down and re-registered every time either one changes. Re-registering is not
     free here: the native listener is the only path a live SMS has into an open app, and a gap
     between removing one and adding the next is a message that arrives nowhere.
  
     Written in a layout effect rather than during render. A render can be started and thrown away —
     StrictMode does it deliberately, and concurrent React does it whenever a render is interrupted —
     and a ref mutated on the way past keeps the value of a render that never happened. Layout, not
     passive: the mount effect below reads autoLogSmsRef.current synchronously to decide whether to
     drain the queue, and layout effects are all flushed before any passive effect runs, so the read
     cannot land ahead of the write however the two are ordered in the file. */
  const addToSmsQueueRef = useRef(addToSmsQueue);
  const autoLogSmsRef = useRef(data.user?.autoLogSms);
  useLayoutEffect(() => {
    addToSmsQueueRef.current = addToSmsQueue;
    autoLogSmsRef.current = data.user?.autoLogSms;
  });

  // Define which tabs should reset to top vs resume.
  // 'cards' replaces the retired 'cashback' here, and it belongs in this list for the same reason
  // 'wealth' does: a tree unmounts on tab change, so it comes back at its root with its own scroll
  // memory cleared, and its mount effect scrolls to the top itself. Saving a position this side could
  // only ever be overridden by that — a passive child effect runs after this layout effect.
  const resettingTabs = ['dashboard', 'insights', 'wealth', 'cards', 'splits', 'bills', 'debts'];

  // Restore scroll position synchronously, before the browser paints the new
  // tab. useLayoutEffect runs after the DOM updates (display toggled to block)
  // but before paint, so the scroll lands in the same frame the tab renders —
  // no visible "jerk" of painting at the top first.
  useLayoutEffect(() => {
    const appRoot = document.querySelector('.app-root');
    if (!appRoot) return;
    const savedPos = resettingTabs.includes(activeTab) ? 0 : (scrollPositions.current[activeTab] || 0);
    (appRoot as HTMLElement).scrollTop = savedPos;
  }, [activeTab]);

  // Continuous listener to save scroll for persistent (resumable) tabs.
  useEffect(() => {
    const appRoot = document.querySelector('.app-root');
    if (!appRoot) return;
    const handleScroll = () => {
      if (!resettingTabs.includes(activeTab)) {
        scrollPositions.current[activeTab] = appRoot.scrollTop;
      }
    };
    appRoot.addEventListener('scroll', handleScroll, { passive: true });
    return () => appRoot.removeEventListener('scroll', handleScroll);
  }, [activeTab]);

  // The native SmsReceiver runs with the app closed, so it can't read `data`: it checks its own
  // copy of the Auto-Log switch, and this is the only thing that writes it. 8b9d4fc dropped this
  // effect, after which turning Auto-Log on did nothing on any install that hadn't already synced
  // it — every new user's bank SMS were received and ignored.
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;
    SmsReader.setEnabled({ enabled: !!data.user?.autoLogSms }).catch((e) => {
      console.error("Failed to sync SMS auto-log setting to native:", e);
    });
  }, [data.user?.autoLogSms]);

  useEffect(() => {
    const checkAndOpenPending = async () => {
      // Launch intent check is Android-only (SMS notification deep-link)
      if (Capacitor.getPlatform() !== 'android') return;
      try {
        const { openPending } = await SmsReader.checkLaunchIntent();
        if (openPending) {
          console.log("SpendVaultSms: Launch intent 'openPending' is true. Routing to transactions tab.");
          setActiveTab('transactions');
        }
      } catch (e) {
        console.error("SpendVaultSms: Failed to check launch intent:", e);
      }
    };

    const needsAuth = data.user?.pinHash && !isAuthenticated;
    if (needsAuth || showSplash) return;

    // Check launch intent on mount/auth success
    checkAndOpenPending();

    // Drain any queued SMS transactions on initial mount (covers normal app opens where
    // appStateChange never fires — notifications are cleared inside drainPendingTransactions on native side)
    if (autoLogSmsRef.current && Capacitor.getPlatform() === 'android') {
      SmsReader.drainPendingTransactions().then(({ transactions }) => {
        transactions.forEach((tx) => {
          console.log("SpendVaultSms: Drained transaction on cold start:", tx);
          addToSmsQueueRef.current(tx);
        });
      }).catch((err) => {
        console.error("SpendVaultSms: Failed to drain transactions on cold start:", err);
      });
    }

    /* Live delivery while the app is already open. Without a registered listener the native
       side has nowhere to hand a fresh SMS, so it falls back to the persistent queue — which
       is only drained on cold start or resume. That is why an SMS arriving with the ledger on
       screen used to produce nothing until the app was backgrounded and reopened. */
    const liveSms = Capacitor.getPlatform() === 'android'
      ? SmsReader.addListener('onTransaction', (tx) => {
          if (!autoLogSmsRef.current) return;
          console.log("SpendVaultSms: Live transaction received while app is open:", tx);
          addToSmsQueueRef.current(tx);
        })
      : null;

    // Register active state resume change listener (warm restarts)
    const listener = CapApp.addListener('appStateChange', async (state) => {
      if (state.isActive) {
        console.log("SpendVaultSms: App resumed to active foreground. Checking launch intent and draining transactions...");

        // Safety net: if a drag gesture was interrupted by backgrounding, a stale 'no-scroll'
        // lock can survive and freeze all scrolling until a cold start. On every resume, clear
        // any leftover lock from the scroll containers. (The drag components also reset their own
        // state via touchcancel; this is the belt-and-suspenders for any other stuck path.)
        document.body.classList.remove('no-scroll');
        document.querySelector('.app-root')?.classList.remove('no-scroll');

        // Proactively drain any pending SMS transactions when app is resumed (Android only)
        if (autoLogSmsRef.current && Capacitor.getPlatform() === 'android') {
          try {
            console.log("SpendVaultSms: Resume detected. Draining native pending SMS queue...");
            const { transactions } = await SmsReader.drainPendingTransactions();
            transactions.forEach((tx) => {
              console.log("SpendVaultSms: Drained transaction on warm resume:", tx);
              addToSmsQueueRef.current(tx);
            });
          } catch (err) {
            console.error("SpendVaultSms: Failed to drain transactions on warm resume:", err);
          }
        }

        setTimeout(() => {
          checkAndOpenPending();
        }, 150);
      }
    });

    return () => {
      listener.then((l: PluginListenerHandle) => l.remove());
      liveSms?.then((l: PluginListenerHandle) => l.remove());
    };
  }, [data.user?.pinHash, isAuthenticated, showSplash]);

  useEffect(() => {
    // Lock document-level scrolling to favor the dedicated root container
    document.documentElement.style.overflow = 'hidden';

    // Hide splash screen after animation completes (2.5s)
    const splashTimer = setTimeout(() => {
      setShowSplash(false);
    }, 2500);
    return () => {
      clearTimeout(splashTimer);
      document.documentElement.style.overflow = '';
    };
  }, []);

  useEffect(() => {
    if (activeTab !== 'transactions') return;

    requestAnimationFrame(() => {
      appRootRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    });
  }, [activeTab]);

  const [backPressCount, setBackPressCount] = useState(0);
  const [showExitToast, setShowExitToast] = useState(false);

  useEffect(() => {
    const handleBackButton = () => {
      if (isAskVaultOpen) {
        setIsAskVaultOpen(false);
        return;
      }
      if (isHubOpen) {
        setIsHubOpen(false);
        return;
      }
      if (selectedAccountForStatement) {
        setSelectedAccountForStatement(null);
        return;
      }

      // Check if any component handled the back button
      const backEvent = new CustomEvent('appBackButton', { cancelable: true });
      window.dispatchEvent(backEvent);

      if (backEvent.defaultPrevented) return;

      // If we're on the dashboard and no other state is active, implement "double back to exit"
      if (activeTab === 'dashboard') {
        if (backPressCount === 0) {
          setBackPressCount(1);
          setShowExitToast(true);
          setTimeout(() => {
            setBackPressCount(0);
            setShowExitToast(false);
          }, 2000);
        } else {
          // iOS: don't call exitApp() — Apple App Store prohibits programmatic termination
          if (Capacitor.getPlatform() === 'android') {
            CapApp.exitApp();
          }
        }
      } else {
        // If on another tab, maybe go back to dashboard?
        setActiveTab('dashboard');
      }
    };

    const listener = CapApp.addListener('backButton', handleBackButton);
    return () => {
      listener.then((l: PluginListenerHandle) => l.remove());
    };
  }, [isAskVaultOpen, isHubOpen, selectedAccountForStatement, activeTab, backPressCount]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (!data.user?.pinHash) return;
      if (!isAuthenticated) return;

      if (document.visibilityState === 'hidden') {
        shouldLockOnReturnRef.current = true;
        lastBackgroundTimeRef.current = Date.now();
        return;
      }

      if (document.visibilityState === 'visible' && shouldLockOnReturnRef.current) {
        shouldLockOnReturnRef.current = false;
        
        // 30-second grace period for quick switches
        const elapsed = Date.now() - lastBackgroundTimeRef.current;
        if (elapsed > 30000) {
          setAuthenticated(false);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [data.user?.pinHash, isAuthenticated, setAuthenticated]);

  // Onboarding completion is now its own flag (not "has a PIN"), so a user can finish setup
  // without ever setting a PIN. The lock screen still only appears when a PIN exists.
  const needsOnboarding = !data.user?.onboarded;
  const needsAuth = data.user?.pinHash && !isAuthenticated;
  const showsMainUi = !showSplash && !needsOnboarding && !needsAuth;

  useEffect(() => {
    if (!showsMainUi) return;
    const timer = window.setTimeout(preloadScreens, 1500);
    return () => window.clearTimeout(timer);
  }, [showsMainUi]);

  if (showSplash) {
    return <SplashScreen />;
  }

  if (needsOnboarding) {
    return <Suspense fallback={null}><OnboardingScreen /></Suspense>;
  }

  if (needsAuth) {
    return <AuthScreen />;
  }

  const activeTour = (() => {
    if (!data.user) return null;
    if (!data.user.hasSeenTour) return 'onboarding';

    const featureTours = data.user.hasSeenFeatureTours || {};
    if (activeTab === 'splits' && !featureTours.splits) return 'splits';
    if (activeTab === 'debts' && !featureTours.debts) return 'debts';
    if (activeTab === 'bills' && !featureTours.bills) return 'bills';
    if (activeTab === 'insights' && !featureTours.insights) return 'insights';
    if (activeTab === 'wealth' && !featureTours.wealth && !featureTours.portfolio) return 'wealth';
    // Both of these now open from a dashboard plaque rather than from the hub, which changes nothing
    // here: the gate has always been the TAB, and the plaque sets the same tab the hub entry did.
    // 'cards' is new, and it absorbed what the retired cashback tour taught — see AppTour.
    if (activeTab === 'cards' && !featureTours.cards) return 'cards';

    return null;
  })();

  return (
    <div ref={appRootRef} className="app-root fade-in">
      <nav className="navbar">
        {/* Logo, wordmark and the gap between them all scale with the viewport width, so on a narrow
            phone (a 360px-wide S25) the wordmark gives way instead of crowding the two header buttons. */}
        <div
          className="flex align-center"
          onClick={() => setActiveTab('dashboard')}
          style={{ cursor: 'pointer', transition: 'opacity 0.2s ease', gap: 'clamp(0.5rem, 3vw, 1rem)', minWidth: 0 }}
        >
          <TransparentLogo src="/logo.png" style={{ width: 'clamp(44px, 13vw, 64px)', height: 'clamp(44px, 13vw, 64px)', objectFit: 'contain', flexShrink: 0 }} />
          <h1 className="navbar-title" style={{ fontSize: 'clamp(1.25rem, 5.5vw, 1.75rem)', marginBottom: 0, textTransform: 'lowercase', whiteSpace: 'nowrap' }}>spendvault</h1>
        </div>
        <div className="flex align-center gap-4" style={{ flexShrink: 0 }}>
          <button
            className={`nav-header-btn tour-askvault-btn ${isAskVaultOpen ? 'active' : ''}`}
            onClick={() => setIsAskVaultOpen(true)}
            title="Ask Vault"
          >
            <MessageSquare size={22} />
          </button>
          <button
            className={`nav-header-btn tour-hub-btn ${isHubOpen ? 'active' : ''}`}
            onClick={() => setIsHubOpen(true)}
            title="More Menu"
          >
            <LayoutGrid size={22} />
          </button>
        </div>
      </nav>

      {/* Top alerts, stacked in one fixed column so the bills alert and the gift card alert never
          cover each other. The column ignores taps; each card takes its own. */}
      {!activeTour && (
        <div style={{ position: 'fixed', top: 'var(--safe-area-inset-top)', left: 0, right: 0, zIndex: 8500, padding: '0.5rem 1rem', pointerEvents: 'none', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <BillAlertBanner onNavigateToBills={() => setActiveTab('bills')} />
          <GiftCardExpiryBanner onOpenAccount={id => { setActiveTab('accounts'); setAccountReveal(prev => ({ id, n: (prev?.n ?? 0) + 1 })); }} />
        </div>
      )}

      {isHubOpen && (
        <div className="modal-overlay flex-center no-scroll" style={{ zIndex: 3000 }} onClick={() => setIsHubOpen(false)}>
          <div className="bottom-sheet" onClick={e => e.stopPropagation()} style={{ background: 'var(--bg-color)', borderTop: '1px solid var(--border-color)' }}>
            <div className="modal-header" style={{ marginBottom: '1rem' }}>
              <h3 className="text-mono uppercase" style={{ margin: 0, fontSize: '0.85rem', letterSpacing: '2px', color: 'var(--text-secondary)', fontWeight: 800 }}>SpendVault Hub</h3>
              <button onClick={() => setIsHubOpen(false)}>
                <X />
              </button>
            </div>

            {/* Each row's text column grows and its chevron does not, so every chevron lands on the
                card's trailing edge instead of trailing the label — four different title lengths
                otherwise put four chevrons at four different x positions. `minWidth: 0` is separate
                from the growth and stays inline: it lets a long title ellipsise rather than shoulder
                the chevron off the card. */}
            <div className="flex-col gap-3 no-scrollbar" style={{ padding: '0.5rem 1.5rem 2rem', overflowY: 'auto' }}>
              <div
                className="card flex align-center gap-4 clickable"
                onClick={() => { setActiveTab('splits'); setIsHubOpen(false); }}
                style={{ padding: '1rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)' }}
              >
                <div className="flex-center" style={{ width: '48px', height: '48px', borderRadius: '14px', background: 'linear-gradient(135deg, #6366f1, #a855f7)', color: 'white', flexShrink: 0 }}>
                  <Users size={22} />
                </div>
                <div className="flex-col flex-1" style={{ minWidth: 0 }}>
                  <span className="font-bold uppercase text-mono" style={{ fontSize: '0.8rem', letterSpacing: '1px' }}>Group Splits</span>
                  <span className="text-xs text-muted">Shared Expenses & Trips</span>
                </div>
                <ChevronRight size={18} className="text-muted" style={{ flexShrink: 0 }} />
              </div>

              <div
                className="card flex align-center gap-4 clickable"
                onClick={() => { setActiveTab('debts'); setIsHubOpen(false); }}
                style={{ padding: '1rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)' }}
              >
                <div className="flex-center" style={{ width: '48px', height: '48px', borderRadius: '14px', background: 'linear-gradient(135deg, #f59e0b, #10b981)', color: 'white', flexShrink: 0 }}>
                  <HandCoins size={22} />
                </div>
                <div className="flex-col flex-1" style={{ minWidth: 0 }}>
                  <span className="font-bold uppercase text-mono" style={{ fontSize: '0.8rem', letterSpacing: '1px' }}>Lending & Borrowing</span>
                  <span className="text-xs text-muted">Track Owe & Owed</span>
                </div>
                <ChevronRight size={18} className="text-muted" style={{ flexShrink: 0 }} />
              </div>

              <div
                className="card flex align-center gap-4 clickable"
                onClick={() => { setActiveTab('bills'); setIsHubOpen(false); }}
                style={{ padding: '1rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)' }}
              >
                <div className="flex-center" style={{ width: '48px', height: '48px', borderRadius: '14px', background: 'linear-gradient(135deg, #8b5cf6, #3b82f6)', color: 'white', flexShrink: 0 }}>
                  <Calendar size={22} />
                </div>
                <div className="flex-col flex-1" style={{ minWidth: 0 }}>
                  <span className="font-bold uppercase text-mono" style={{ fontSize: '0.8rem', letterSpacing: '1px' }}>Bills</span>
                  <span className="text-xs text-muted">Upcoming Obligations</span>
                </div>
                <ChevronRight size={18} className="text-muted" style={{ flexShrink: 0 }} />
              </div>

              {/* Rewards and Wealth used to sit here. Both now have a door of their own on the
                  dashboard — Rewards as a category inside the Cards tree, Wealth as its own plaque —
                  and an entry in two places is an entry that will disagree with itself. What is left
                  is what the hub is for: the features with no tab and no plaque. */}
              <div
                className="card flex align-center gap-4 clickable"
                onClick={() => { setActiveTab('insights'); setIsHubOpen(false); }}
                style={{ padding: '1rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)' }}
              >
                <div className="flex-center" style={{ width: '48px', height: '48px', borderRadius: '14px', background: 'linear-gradient(135deg, #f59e0b, #ef4444)', color: 'white', flexShrink: 0 }}>
                  <Sparkles size={22} />
                </div>
                <div className="flex-col flex-1" style={{ minWidth: 0 }}>
                  <span className="font-bold uppercase text-mono" style={{ fontSize: '0.8rem', letterSpacing: '1px' }}>Smart Insights</span>
                  <span className="text-xs text-muted">Spend Analysis & Trends</span>
                </div>
                <ChevronRight size={18} className="text-muted" style={{ flexShrink: 0 }} />
              </div>
            </div>
          </div>
        </div>
      )}

      <main className="container flex-col gap-8 main-content" style={{ marginTop: 0 }}>
        {/* Persistent Tabs (preserve scroll) */}
        <div className="fade-in" style={{ display: activeTab === 'accounts' ? 'block' : 'none' }}>
          <Accounts onViewStatement={(acc) => setSelectedAccountForStatement({ account: acc })} reveal={accountReveal} onLogTransaction={openLogFormWith} />
        </div>
        
        <div className="fade-in" style={{ display: activeTab === 'transactions' ? 'block' : 'none' }}>
          <Transactions filterRequest={txFilterRequest} logRequest={txLogRequest} />
        </div>

        {/* Dynamic/Resetting Tabs (unmount on change to reset scroll) */}
        {activeTab === 'dashboard' && (
          <div className="fade-in">
            <Dashboard
              onOpenCards={() => setActiveTab('cards')}
              onOpenWealth={() => setActiveTab('wealth')}
            />
          </div>
        )}

        <Suspense fallback={null}>
        {activeTab === 'wealth' && <div className="fade-in" style={{ height: '100%' }}><Wealth onExit={() => setActiveTab('dashboard')} onViewAccountTransactions={openTransactionsFor} /></div>}
        {activeTab === 'cards' && <div className="fade-in" style={{ height: '100%' }}><CreditCards onExit={() => setActiveTab('dashboard')} onViewStatement={(acc, cycle) => setSelectedAccountForStatement({ account: acc, cycle })} onViewCardTransactions={openTransactionsFor} /></div>}
        {activeTab === 'insights' && <div className="fade-in"><Insights /></div>}
        {activeTab === 'settings' && <div className="fade-in"><Settings /></div>}
        {/* height:100% like wealth and cards above: it gives the subview a definite box to measure
            against, which is what lets an empty list centre itself in the space that is left rather
            than hugging its heading. Content taller than the box still overflows and scrolls. */}
        {activeTab === 'splits' && <div className="fade-in" style={{ height: '100%' }}><Splits /></div>}
        {activeTab === 'bills' && <div className="fade-in"><UpcomingBills /></div>}
        {activeTab === 'debts' && <div className="fade-in"><Debts /></div>}
        </Suspense>
      </main>

      <Suspense fallback={null}>
      {selectedAccountForStatement && (
        <AccountStatement account={selectedAccountForStatement.account} initialCycle={selectedAccountForStatement.cycle} transactions={data.transactions} onClose={() => setSelectedAccountForStatement(null)} />
      )}

      {isAskVaultOpen && (
        <AskVault
          isOpen={isAskVaultOpen}
          onClose={() => setIsAskVaultOpen(false)}
          onOpenSettings={() => { setIsAskVaultOpen(false); setActiveTab('settings'); }}
          isDemo={!!activeTour}
        />
      )}
      </Suspense>

      {/* Bottom Navigation */}
      {/* Hidden while the on-screen keyboard is up: Android shrinks the WebView for it, so the
          fixed nav would otherwise ride up on top of the keyboard over the field being edited. */}
      <div className={`nav-scrim${softKeyboardOpen ? ' nav-hidden' : ''}`} aria-hidden="true" />
      <div className={`nav-links${softKeyboardOpen ? ' nav-hidden' : ''}`}>
        {activeIndex !== -1 && (
          <div
            className="nav-active-pill"
            style={{
              transform: `translateX(${activeIndex * 100}%)`
            }}
          />
        )}
        <button
          className={`nav-link ${activeTab === 'dashboard' ? 'active' : ''}`}
          onClick={() => setActiveTab('dashboard')}
        >
          <Home size={24} strokeWidth={activeTab === 'dashboard' ? 2.5 : 1.5} />
        </button>
        <button
          className={`nav-link ${activeTab === 'accounts' ? 'active' : ''}`}
          onClick={() => setActiveTab('accounts')}
        >
          <Wallet size={24} strokeWidth={activeTab === 'accounts' ? 2.5 : 1.5} />
        </button>
        <button
          className={`nav-link ${activeTab === 'transactions' ? 'active' : ''}`}
          onClick={() => setActiveTab('transactions')}
        >
          <ReceiptText size={24} strokeWidth={activeTab === 'transactions' ? 2.5 : 1.5} />
        </button>
        <button
          className={`nav-link ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          <ProfileAvatar size={30} />
        </button>
      </div>

      {showExitToast && (
        <div 
          style={{
            position: 'fixed',
            bottom: 'calc(100px + var(--safe-area-inset-bottom))',
            left: '0',
            right: '0',
            width: 'max-content',
            margin: '0 auto',
            background: 'var(--bg-card-elevated)',
            padding: '0.75rem 1.25rem',
            borderRadius: '12px',
            border: '1px solid var(--border-color)',
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            zIndex: 9999,
            pointerEvents: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            animation: 'slideUp 0.3s ease'
          }}
        >
          <LogOut size={16} className="text-accent" />
          <span className="text-mono" style={{ fontSize: '0.75rem', fontWeight: 700, letterSpacing: '1px' }}>
            PRESS BACK AGAIN TO EXIT
          </span>
        </div>
      )}

      {/* A newer SpendVault on GitHub Releases (sideloaded Android builds only). Held back while a
          tour runs, so the two never stack; the next resume checks again. */}
      {!activeTour && <UpdatePrompt />}

      {/* No `isAuthenticated` guard here: reaching this render means `needsAuth` was false above,
          so the vault is already unlocked. Gating on `isAuthenticated` instead meant users without
          a PIN — who never pass through AuthScreen, so the flag stays false forever — never saw a
          single feature tour. */}
      <Suspense fallback={null}>
      {activeTour && (
        <AppTour
          tourType={activeTour}
          activeTab={activeTab} 
          setActiveTab={setActiveTab} 
          isHubOpen={isHubOpen} 
          setIsHubOpen={setIsHubOpen} 
          isAskVaultOpen={isAskVaultOpen}
          setIsAskVaultOpen={setIsAskVaultOpen}
        />
      )}
      </Suspense>
    </div>
  );
}

export default App;
