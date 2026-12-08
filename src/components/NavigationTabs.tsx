import React, { useState } from 'react';
import { ViewTab } from '../types';
import { useLanguage } from '../i18n/LanguageContext';
import {
  Activity,
  Cpu,
  Database,
  Gauge,
  History,
  Home,
  LayoutDashboard,
  LineChart,
  MoreHorizontal,
  Radio,
  Settings,
  TrendingUp,
  User,
  Wifi,
  X,
  ChevronRight,
  Zap,
  FlaskConical,
  Flame,
} from 'lucide-react';

interface NavigationTabsProps {
  activeTab: ViewTab;
  onSelectTab: (tab: ViewTab) => void;
  signalType: 'UP' | 'DOWN' | 'WAIT' | 'BUY' | 'SELL';
  isConnected: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export const NavigationTabs: React.FC<NavigationTabsProps> = ({
  activeTab,
  onSelectTab,
  signalType,
  isConnected,
  collapsed = false,
  onToggleCollapse,
}) => {
  const { t, tTerm, isRTL } = useLanguage();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const desktopNavItems: {
    id: ViewTab;
    label: string;
    sublabel: string;
    icon: React.ReactNode;
    badge?: React.ReactNode;
  }[] = [
    {
      id: 'landing',
      label: t('nav.gateway', 'Gateway Portal'),
      sublabel: t('nav.gatewaySub', 'Login & Broker Connection'),
      icon: <Home className="w-4 h-4 text-amber-400" />,
    },
    {
      id: 'dashboard',
      label: t('nav.dashboard', 'Dashboard'),
      sublabel: t('nav.dashboardSub', 'Overview & Telemetry'),
      icon: <LayoutDashboard className="w-4 h-4" />,
    },
    {
      id: 'market',
      label: t('nav.market', 'Market'),
      sublabel: t('nav.marketSub', 'Assets & Rates'),
      icon: <Database className="w-4 h-4 text-sky-400" />,
    },
    {
      id: 'chart',
      label: t('nav.chart', 'Chart'),
      sublabel: t('nav.chartSub', 'Technical Candlesticks'),
      icon: <LineChart className="w-4 h-4 text-amber-400" />,
    },
    {
      id: 'indicators',
      label: t('nav.indicators', 'Indicators'),
      sublabel: t('nav.indicatorsSub', 'Quantitative Formulas'),
      icon: <Gauge className="w-4 h-4 text-emerald-400" />,
    },
    {
      id: 'strategies',
      label: t('nav.strategies', 'Strategies'),
      sublabel: t('nav.strategiesSub', '26 Algorithm Modules'),
      icon: <Cpu className="w-4 h-4 text-indigo-400" />,
    },
    {
      id: 'signals',
      label: t('nav.signals', 'Signals'),
      sublabel: t('nav.signalsSub', 'Real-Time Confluence'),
      icon: <Radio className="w-4 h-4 text-rose-400" />,
      badge: (
        <span
          className={`text-[9px] px-1.5 py-0.5 rounded font-mono font-bold ${
            signalType === 'UP' || signalType === 'BUY'
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : signalType === 'DOWN' || signalType === 'SELL'
              ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
              : 'bg-amber-500/15 text-amber-300 border border-amber-400/30'
          }`}
        >
          {tTerm(signalType)}
        </span>
      ),
    },
    {
      id: 'autotrader',
      label: isRTL ? 'التداول الآلي الخوارزمي' : 'Algorithmic Auto Trader',
      sublabel: isRTL ? 'محرك تداول كمي متكامل' : 'Quantitative Trading Engine',
      icon: <Zap className="w-4 h-4 text-emerald-400" />,
      badge: (
        <span className="text-[9px] px-1.5 py-0.5 rounded font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
          QUANT
        </span>
      ),
    },
    {
      id: 'sbaa_audit',
      label: isRTL ? 'مراقبة وتدقيق SBAA' : 'SBAA Audit & Lab',
      sublabel: isRTL ? 'فحص الـ 26 والمختبر التعليمي' : '26 Modules · Causal Lab',
      icon: <FlaskConical className="w-4 h-4 text-amber-400" />,
    },
    {
      id: 'bookmap',
      label: isRTL ? 'Bookmap الفوركس العالمي' : 'Bookmap FX Pro',
      sublabel: isRTL ? 'محلل السيولة ودفتر الأوامر' : 'Global Forex Liquidity · No OTC',
      icon: <Flame className="w-4 h-4 text-sky-400" />,
      badge: (
        <span className="text-[9px] px-1.5 py-0.5 rounded font-mono font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
          FX L2
        </span>
      ),
    },
    {
      id: 'history',
      label: t('nav.history', 'History'),
      sublabel: t('nav.historySub', 'Audited Trade Records'),
      icon: <History className="w-4 h-4 text-slate-400" />,
    },
    {
      id: 'performance',
      label: t('nav.performance', 'Performance'),
      sublabel: t('nav.performanceSub', 'Statistical Accuracy'),
      icon: <TrendingUp className="w-4 h-4 text-emerald-400" />,
    },
    {
      id: 'connection',
      label: t('nav.admin', 'Connection'),
      sublabel: tTerm('Connection'),
      icon: <Wifi className="w-4 h-4 text-sky-400" />,
      badge: (
        <span
          className={`w-2 h-2 rounded-full ${
            isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-rose-500'
          }`}
        />
      ),
    },
    {
      id: 'account',
      label: isRTL ? 'حساب التداول' : 'Trading Account',
      sublabel: 'REAL LIVE SSD',
      icon: <User className="w-4 h-4 text-amber-400" />,
    },
    {
      id: 'diagnostics',
      label: t('chart.diagnostics', 'Diagnostics'),
      sublabel: 'Audit & Telemetry',
      icon: <Activity className="w-4 h-4 text-purple-400" />,
    },
    {
      id: 'settings',
      label: t('common.edit', 'Settings'),
      sublabel: 'SSD & Platform',
      icon: <Settings className="w-4 h-4 text-slate-300" />,
    },
  ];

  const mobilePrimaryTabs: { id: ViewTab; label: string; icon: React.ReactNode }[] = [
    {
      id: 'dashboard',
      label: t('nav.dashboard', 'Dashboard'),
      icon: <LayoutDashboard className="w-5 h-5" />,
    },
    {
      id: 'market',
      label: t('nav.market', 'Market'),
      icon: <Database className="w-5 h-5 text-sky-400" />,
    },
    {
      id: 'chart',
      label: t('nav.chart', 'Chart'),
      icon: <LineChart className="w-5 h-5 text-amber-400" />,
    },
    {
      id: 'strategies',
      label: t('nav.strategies', 'Strategies'),
      icon: <Cpu className="w-5 h-5 text-indigo-400" />,
    },
    {
      id: 'signals',
      label: t('nav.signals', 'Signals'),
      icon: <Radio className="w-5 h-5 text-rose-400" />,
    },
  ];

  const mobileSecondaryTabs: { id: ViewTab; label: string; desc: string; icon: React.ReactNode }[] = [
    {
      id: 'autotrader',
      label: isRTL ? 'التداول الآلي الخوارزمي' : 'Algorithmic Auto Trader',
      desc: isRTL ? 'تداول آلي خوارزمي معزول' : 'Isolated Algorithmic Execution Engine',
      icon: <Zap className="w-5 h-5 text-emerald-400" />,
    },
    {
      id: 'sbaa_audit',
      label: isRTL ? 'مراقبة وتدقيق SBAA' : 'SBAA Audit & Lab',
      desc: isRTL ? 'تدقيق الـ 26 عنصراً ومختبر الاختبار التاريخي' : '26-Module Parity & Educational Backtest Lab',
      icon: <FlaskConical className="w-5 h-5 text-amber-400" />,
    },
    {
      id: 'bookmap',
      label: isRTL ? 'Bookmap الفوركس العالمي' : 'Bookmap FX Pro',
      desc: isRTL ? 'تحليل السيولة ودفتر الأوامر (بدون OTC)' : 'Global Forex Orderflow & Liquidity (No OTC)',
      icon: <Flame className="w-5 h-5 text-sky-400" />,
    },
    {
      id: 'indicators',
      label: t('nav.indicators', 'Indicators'),
      desc: 'Wilder RSI, ADX, Bollinger, MACD',
      icon: <Gauge className="w-5 h-5 text-emerald-400" />,
    },
    {
      id: 'history',
      label: t('nav.history', 'Signal History'),
      desc: t('signals.nonRepaintingNotice', 'Non-repainting trade log'),
      icon: <History className="w-5 h-5 text-slate-300" />,
    },
    {
      id: 'performance',
      label: t('nav.performance', 'Performance Analytics'),
      desc: t('performance.accuracyNote', 'Statistical accuracy'),
      icon: <TrendingUp className="w-5 h-5 text-emerald-400" />,
    },
    {
      id: 'connection',
      label: t('header.liveStream', 'Connection & Gateway'),
      desc: 'WebSocket Engine.IO / Socket.IO',
      icon: <Wifi className="w-5 h-5 text-sky-400" />,
    },
    {
      id: 'account',
      label: isRTL ? 'حساب التداول' : 'Trading Account',
      desc: 'REAL LIVE SSD Session',
      icon: <User className="w-5 h-5 text-amber-400" />,
    },
    {
      id: 'diagnostics',
      label: t('chart.diagnostics', 'Diagnostics Matrix'),
      desc: 'Telemetry & data lineage',
      icon: <Activity className="w-5 h-5 text-purple-400" />,
    },
    {
      id: 'settings',
      label: t('header.sessionSettings', 'Platform Settings'),
      desc: 'SSD & thresholds',
      icon: <Settings className="w-5 h-5 text-slate-200" />,
    },
  ];

  const handleMobileTabSelect = (tab: ViewTab) => {
    onSelectTab(tab);
    setMobileMenuOpen(false);
  };

  const isSecondaryActive = mobileSecondaryTabs.some((t) => t.id === activeTab);

  return (
    <>
      {/* 1. Desktop Side Navigation */}
      <aside
        id="desktop-side-nav"
        className={`hidden lg:flex flex-col shrink-0 bg-[#060A12] border-r border-white/[0.08] transition-all duration-200 select-none ${
          collapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className="p-3 border-b border-white/[0.06] flex items-center justify-between">
          {!collapsed && (
            <span className="text-[11px] font-mono font-bold tracking-widest uppercase text-amber-300/90 px-1">
              TERMINAL NAV
            </span>
          )}
          {onToggleCollapse && (
            <button
              onClick={onToggleCollapse}
              className="p-1.5 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-white/[0.04] transition-colors mx-auto cursor-pointer"
              title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            >
              <ChevronRight
                className={`w-4 h-4 transition-transform ${collapsed ? '' : 'rotate-180'}`}
              />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto py-2 px-2 space-y-1">
          {desktopNavItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                id={`side-nav-${item.id}`}
                onClick={() => onSelectTab(item.id)}
                title={collapsed ? `${item.label} (${item.sublabel})` : undefined}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left rtl:text-right transition-all cursor-pointer border ${
                  isActive
                    ? 'bg-amber-500/15 border-amber-400/35 text-amber-200 font-bold shadow-[inset_0_1px_0_rgba(253,224,138,0.12)]'
                    : 'border-transparent text-slate-400 hover:text-slate-100 hover:bg-white/[0.035]'
                }`}
              >
                <div className={`shrink-0 ${isActive ? 'text-amber-300' : ''}`}>
                  {item.icon}
                </div>
                {!collapsed && (
                  <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs truncate font-semibold">{item.label}</div>
                      <div
                        className={`text-[10px] truncate ${
                          isActive ? 'text-amber-300/75' : 'text-slate-500'
                        }`}
                      >
                        {item.sublabel}
                      </div>
                    </div>
                    {item.badge}
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {!collapsed && (
          <div className="p-3 border-t border-white/[0.06] bg-[#04060A] text-[11px] flex items-center justify-between">
            <span className="text-slate-400">Signal Engine:</span>
            <span
              className={`font-mono font-bold flex items-center gap-1.5 ${
                isConnected ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-rose-500'
                }`}
              />
              {isConnected ? 'ONLINE' : 'OFFLINE'}
            </span>
          </div>
        )}
      </aside>

      {/* 2. Tablet / Intermediate Top Navigation Bar */}
      <nav className="hidden md:flex lg:hidden items-center gap-1.5 overflow-x-auto py-2 px-4 bg-[#060A12] border-b border-white/[0.08] text-xs font-medium no-scrollbar">
        {desktopNavItems.slice(0, 8).map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`tab-nav-${tab.id}`}
              onClick={() => onSelectTab(tab.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap transition-all duration-150 cursor-pointer border shrink-0 ${
                isActive
                  ? 'bg-amber-500/15 border-amber-400/35 text-amber-200 font-bold'
                  : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
              }`}
            >
              <span>{tab.icon}</span>
              <span>{tab.label}</span>
              {tab.badge}
            </button>
          );
        })}
        <button
          onClick={() => setMobileMenuOpen(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap text-slate-400 hover:text-slate-200 hover:bg-white/[0.04] transition-colors shrink-0 cursor-pointer"
        >
          <MoreHorizontal className="w-4 h-4" />
          <span>More</span>
        </button>
      </nav>

      {/* 3. Mobile Fixed Bottom Navigation Bar */}
      <div
        id="mobile-bottom-nav"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#060A12]/95 backdrop-blur-xl border-t border-white/[0.08] px-2 py-1 safe-pb flex items-center justify-around select-none"
      >
        {mobilePrimaryTabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`mobile-tab-${tab.id}`}
              onClick={() => handleMobileTabSelect(tab.id)}
              className={`flex flex-col items-center justify-center min-w-[54px] min-h-[44px] py-1 px-1 rounded-lg transition-colors relative cursor-pointer ${
                isActive ? 'text-amber-300 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="relative">{tab.icon}</div>
              <span className="text-[10px] mt-0.5 tracking-tight">{tab.label}</span>
            </button>
          );
        })}

        <button
          id="mobile-tab-more"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className={`flex flex-col items-center justify-center min-w-[54px] min-h-[44px] py-1 px-1 rounded-lg transition-colors cursor-pointer ${
            isSecondaryActive ? 'text-amber-300 font-bold' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <MoreHorizontal className="w-5 h-5" />
          <span className="text-[10px] mt-0.5 tracking-tight">More</span>
        </button>
      </div>

      {/* 4. Mobile Secondary Menu Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex flex-col justify-end">
          <div className="sabaa-panel rounded-t-2xl border-t border-white/[0.12] p-4 max-h-[85vh] overflow-y-auto space-y-3">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
              <span className="text-sm font-bold text-slate-100 uppercase tracking-wider">
                Platform Sections & Tools
              </span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white sabaa-well transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              {mobileSecondaryTabs.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => handleMobileTabSelect(item.id)}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border transition-all cursor-pointer ${
                      isActive
                        ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                        : 'sabaa-well text-slate-300 hover:border-white/20 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="p-2 rounded-lg bg-[#04060A] border border-white/[0.08]">
                        {item.icon}
                      </div>
                      <div className="text-left rtl:text-right">
                        <div className="text-xs font-bold text-slate-100">{item.label}</div>
                        <div className="text-[10px] text-slate-400 mt-0.5">{item.desc}</div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-500" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
