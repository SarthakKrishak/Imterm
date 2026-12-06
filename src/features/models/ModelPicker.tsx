import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search } from "lucide-react";
import { useStore, setUi } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { fuzzyScore } from "@/lib/util";
import type { OrModel } from "@/types";
import { Kbd } from "@/ui/primitives";
import { useProgressive } from "@/ui/useProgressive";

let cache: OrModel[] | null = null;
// Providers people actually run coding agents on come first; the rest stay alphabetical.
const PREFERRED = ["anthropic", "openai", "google", "x-ai", "deepseek", "qwen", "moonshotai", "z-ai", "mistralai", "meta-llama"];
const rank = (id: string) => {
  const i = PREFERRED.indexOf(id.split("/")[0]);
  return i < 0 ? PREFERRED.length : i;
};

export async function loadModels(): Promise<OrModel[]> {
  if (cache) return cache;
  const list = await api.openrouterModels();
  cache = [...list].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
  return cache;
}

export const fmtContext = (n?: number | null) => (n ? (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M` : `${Math.round(n / 1000)}K`) : "—");
export const fmtPrice = (p?: number | null) => (p == null ? "—" : p === 0 ? "Free" : p < 0.01 ? "<$0.01" : `$${p < 10 ? p.toFixed(2) : p.toFixed(0)}`);

export function ModelPicker() {
  const open = useStore((s) => s.ui.modelPicker);
  if (!open) return null;
  return <ModelPickerInner />;
}

function ModelPickerInner() {
  const current = useStore((s) => s.settings.openrouterModel);
  const [models, setModels] = useState<OrModel[] | null>(cache);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    if (!cache) loadModels().then(setModels).catch((e) => setError(String(e)));
  }, []);

  const results = useMemo(() => {
    if (!models) return [];
    if (!q) return models.slice(0, 200);
    return models
      .map((m) => ({ m, s: fuzzyScore(q, `${m.id} ${m.name}`) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 120)
      .map((x) => x.m);
  }, [models, q]);

  const shown = useProgressive(results);
  useEffect(() => {
    if (sel > 0) listRef.current?.querySelector(".model-row.sel")?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const choose = (m?: OrModel) => {
    if (!m) return;
    A.updateSettings({ openrouterModel: m.id });
    setUi({ modelPicker: false });
  };

  return (
    <>
      <div className="scrim dim stacked" onMouseDown={() => setUi({ modelPicker: false })} />
      <div className="palette wide stacked anim-pop" role="dialog" aria-label="Choose an OpenRouter model">
        <div className="palette-input">
          <Search size={18} />
          <input
            ref={inputRef}
            placeholder="Search models: claude, gpt, gemini, qwen, deepseek…"
            value={q}
            spellCheck={false}
            onChange={(e) => { setQ(e.target.value); setSel(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((v) => Math.min(results.length - 1, v + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setSel((v) => Math.max(0, v - 1)); }
              if (e.key === "Enter") choose(results[sel]);
              if (e.key === "Escape") setUi({ modelPicker: false });
            }}
          />
          <Kbd keys="Esc" />
        </div>
        <div className="model-head">
          <span>Model</span>
          <span className="num">Context</span>
          <span className="num">Input / M</span>
          <span className="num">Output / M</span>
          <span />
        </div>
        <div className="palette-list" ref={listRef} role="listbox">
          {!models && !error && <div className="skeleton-rows">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton" style={{ height: 38 }} />)}</div>}
          {error && <div className="palette-empty">{error}</div>}
          {shown.map((m, i) => (
            <div key={m.id} role="option" aria-selected={m.id === current} className={`model-row ${i === sel ? "sel" : ""}`} onMouseMove={() => sel !== i && setSel(i)} onMouseDown={(e) => { e.preventDefault(); choose(m); }}>
              <span className="mr-main">
                <span className="mr-name">{m.name || m.id}</span>
                <span className="mr-id">{m.id}</span>
              </span>
              <span className="num">{fmtContext(m.context)}</span>
              <span className="num">{fmtPrice(m.promptPrice)}</span>
              <span className="num">{fmtPrice(m.completionPrice)}</span>
              <span className="mr-check">{m.id === current && <Check size={15} />}</span>
            </div>
          ))}
          {models && !results.length && <div className="palette-empty">No models match “{q}”</div>}
        </div>
        <div className="palette-foot">
          <span>Prices from OpenRouter, in USD per million tokens</span>
          <span className="pf-fill" />
          <span className="num">{models ? `${models.length} models` : "Loading…"}</span>
        </div>
      </div>
    </>
  );
}
