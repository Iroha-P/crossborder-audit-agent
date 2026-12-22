"use client";

import { useState, type ReactNode } from "react";
import {
  ClipboardList,
  GitCompare,
  History,
  Layers,
  ListChecks,
  PanelLeft,
  PanelLeftClose,
  Radio,
  ScanLine,
  Sparkles,
} from "lucide-react";
import type { CaseEntry, EngineMode, Verdict } from "@/types/audit";

export type NavSection = "audit" | "regression" | "listings" | "label" | "ops";

const navItems = [
  ["audit", "/", "审核工作台", Layers],
  ["ops", "/ops", "运营工作台", ClipboardList],
  ["listings", "/listings", "商品预审", ListChecks],
  ["label", "/label", "单签核验", ScanLine],
  ["regression", "/#regression", "版本回归", GitCompare],
] as const;

function dotClassForVerdict(verdict?: Verdict) {
  if (verdict === "REJECT") return "is-reject";
  if (verdict === "UNCERTAIN") return "is-uncertain";
  if (verdict === "PASS") return "is-pass";
  return "";
}

export function ClaudeShell({
  active,
  mode,
  onMode,
  cases,
  activeCaseId,
  onSelectCase,
  versionForDots,
  topbarLeft,
  topbarRight,
  children,
}: {
  active: NavSection;
  mode?: EngineMode;
  onMode?: (mode: EngineMode) => void;
  cases?: CaseEntry[];
  activeCaseId?: string;
  onSelectCase?: (id: string) => void;
  versionForDots?: "v1.0" | "v2.0";
  topbarLeft?: ReactNode;
  topbarRight?: ReactNode;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className={`claude-app ${collapsed ? "is-collapsed" : ""}`}>
      {mobileOpen && (
        <div className="sidebar-backdrop" aria-hidden="true" onClick={() => setMobileOpen(false)} />
      )}

      <aside className={`claude-sidebar ${mobileOpen ? "is-open" : ""}`} aria-label="主导航与案件列表">
        <div className="sidebar-top">
          <a className="claude-brand" href="/">
            <span className="claude-mark" aria-hidden="true">
              <Sparkles size={15} strokeWidth={2.2} />
            </span>
            <span className="claude-brand-copy">
              <span className="claude-wordmark">EGAgent</span>
              <span className="claude-submark">智审跨境</span>
            </span>
          </a>
          <button
            type="button"
            className="ghost-icon-btn"
            aria-label="收起侧边栏"
            title="收起侧边栏"
            onClick={() => {
              setCollapsed(true);
              setMobileOpen(false);
            }}
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="功能导航">
          {navItems.map(([id, href, label, Icon]) => (
            <a
              key={id}
              href={href}
              className="sidebar-link"
              aria-current={active === id ? "page" : undefined}
              onClick={() => setMobileOpen(false)}
            >
              <Icon size={15} strokeWidth={1.9} />
              <span>{label}</span>
            </a>
          ))}
        </nav>

        {cases && cases.length > 0 && onSelectCase && (
          <div className="sidebar-cases">
            <div className="sidebar-section-head">
              <span className="sidebar-section-title">待审案件</span>
              <span className="sidebar-count-num">{cases.length}</span>
            </div>
            <div className="case-thread-list" role="listbox" aria-label="选择审核案例">
              {cases.map((item) => {
                const expected = versionForDots === "v1.0" ? item.expected_verdict_v1 : item.expected_verdict_v2;
                const selected = item.case_id === activeCaseId;
                return (
                  <button
                    key={item.case_id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`case-thread ${selected ? "is-active" : ""}`}
                    onClick={() => {
                      onSelectCase(item.case_id);
                      setMobileOpen(false);
                    }}
                  >
                    <span className="thread-title">{item.request.declaration.title}</span>
                    <span className="thread-sub">
                      <span className="thread-id">{item.case_id}</span>
                      <span className={`thread-dot ${dotClassForVerdict(expected)}`} aria-hidden="true" />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="sidebar-footer">
          {onMode ? (
            <div className="claude-segmented full" role="group" aria-label="执行模式">
              <button type="button" aria-pressed={mode === "live"} onClick={() => onMode("live")}>
                <Radio size={12.5} />
                实时接口
              </button>
              <button type="button" aria-pressed={mode === "mock"} onClick={() => onMode("mock")}>
                <History size={12.5} />
                样例回放
              </button>
            </div>
          ) : (
            <div className="sidebar-mode-note">
              <Radio size={12.5} />
              <span>
                {active === "label"
                  ? "Tesseract 英文 OCR"
                  : active === "ops"
                  ? "本地 SQLite 运营库"
                  : "本地文本规则预审"}
              </span>
            </div>
          )}
        </div>
      </aside>

      <div className="claude-main-col">
        <header className="claude-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className={`ghost-icon-btn sidebar-reopen ${collapsed ? "show-desktop" : ""}`}
              aria-label="展开侧边栏"
              title="展开侧边栏"
              onClick={() => {
                if (window.matchMedia("(max-width: 960px)").matches) {
                  setMobileOpen(true);
                } else {
                  setCollapsed(false);
                }
              }}
            >
              <PanelLeft size={17} />
            </button>
            {topbarLeft}
          </div>
          <div className="topbar-right">{topbarRight}</div>
        </header>

        <div className="claude-body">{children}</div>
      </div>
    </div>
  );
}
