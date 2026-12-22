import { ClipboardList, GitCompare, History, Layers, ListChecks, Radio, ScanLine, ShieldCheck } from "lucide-react";
import type { EngineMode } from "@/types/audit";

type Section = "audit" | "regression" | "listings" | "label" | "ops";

const tabs = [
  ["audit", "/", "审核工作台", Layers],
  ["ops", "/ops", "运营工作台", ClipboardList],
  ["listings", "/listings", "商品预审", ListChecks],
  ["label", "/label", "单签核验", ScanLine],
  ["regression", "/#regression", "版本回归", GitCompare],
] as const;

export function WorkspaceHeader({
  active,
  mode,
  onMode,
}: {
  active: Section;
  mode?: EngineMode;
  onMode?: (mode: EngineMode) => void;
}) {
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <a className="brand" href="/">
          <span className="brand-mark" aria-hidden="true">
            <ShieldCheck size={17} strokeWidth={2.2} />
          </span>
          <span className="brand-wordmark">EGAgent</span>
          <span className="brand-sub">智审跨境</span>
        </a>

        <nav className="workspace-nav" aria-label="工作区">
          {tabs.map(([id, href, name, Icon]) => (
            <a key={id} href={href} aria-current={active === id ? "page" : undefined}>
              <Icon size={15} strokeWidth={2} />
              {name}
            </a>
          ))}
        </nav>

        <div className="header-right">
          {onMode ? (
            <div className="segmented" role="group" aria-label="执行模式">
              <button type="button" aria-pressed={mode === "live"} onClick={() => onMode("live")}>
                <Radio size={14} />
                实时接口
              </button>
              <button type="button" aria-pressed={mode === "mock"} onClick={() => onMode("mock")}>
                <History size={14} />
                样例回放
              </button>
            </div>
          ) : (
            <span className="mode-chip">
              <Radio size={14} />
              {active === "label" ? "Tesseract 英文 OCR" : "文本规则预审"}
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
