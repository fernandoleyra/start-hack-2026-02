import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DistanceMatrix, Evaluation, EvaluateOptions, GlobalParams } from './types';
import { DEFAULT_LAST_MILE_IDS, DEFAULT_PARAMS, DEFAULT_TRUCK_ID, PARAM_META, VEHICLES } from './data/assumptions';
import { SCENARIOS } from './data/scenarios';
import { buildMatrices, evaluateScenario, stopNodes } from './engine/evaluate';
import { fetchOrsMatrix } from './routing/matrix';
import { BusinessCase } from './ui/BusinessCase';
import { Pilot } from './ui/Pilot';
import { ParamPanel, type OrsStatus } from './ui/ParamPanel';
import { Verdict } from './ui/Verdict';
import { TwinMap } from './ui/Twin';
import { CostCompare } from './ui/CostCompare';
import { ConsolidationCard, TourSchedule, VehicleTable } from './ui/ToursTable';
import { BreakEven } from './ui/BreakEven';

type Tab = 'model' | 'business' | 'pilot';
type Matrices = { hub: DistanceMatrix; truck: DistanceMatrix };

const LS_PARAMS = 'lml.params.v1';
const LS_KEY = 'lml.orsKey';
const LS_UI = 'lml.ui.v1';

function lsGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function lsSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode: persistence is a nice-to-have */
  }
}

function loadParams(): GlobalParams {
  const out: GlobalParams = { ...DEFAULT_PARAMS };
  try {
    const raw = JSON.parse(lsGet(LS_PARAMS) ?? '{}') as Record<string, unknown>;
    for (const m of PARAM_META) {
      const v = raw[m.key];
      if (typeof v === 'number' && Number.isFinite(v)) out[m.key] = Math.min(m.max, Math.max(m.min, v));
    }
  } catch {
    /* ignore corrupt storage */
  }
  return out;
}

interface UiState {
  step: 1 | 2;
  tab: Tab;
  lastMileIds: string[];
  truckId: string;
}

function loadUi(): UiState {
  const ui: UiState = { step: 1, tab: 'model', lastMileIds: DEFAULT_LAST_MILE_IDS, truckId: DEFAULT_TRUCK_ID };
  try {
    const raw = JSON.parse(lsGet(LS_UI) ?? '{}') as Partial<UiState>;
    const known = new Set(VEHICLES.map((v) => v.id));
    if (raw.step === 1 || raw.step === 2) ui.step = raw.step;
    if (Array.isArray(raw.lastMileIds)) {
      const ids = raw.lastMileIds.filter((id) => typeof id === 'string' && known.has(id));
      if (ids.length) ui.lastMileIds = ids;
    }
    if (typeof raw.truckId === 'string' && known.has(raw.truckId)) ui.truckId = raw.truckId;
  } catch {
    /* ignore */
  }
  return ui;
}

export function App() {
  const [params, setParams] = useState<GlobalParams>(loadParams);
  const initialUi = useMemo(loadUi, []);
  const [step, setStep] = useState<1 | 2>(initialUi.step);
  const [tab, setTab] = useState<Tab>('model');
  const [lastMileIds, setLastMileIds] = useState<string[]>(initialUi.lastMileIds);
  const [truckId, setTruckId] = useState<string>(initialUi.truckId);
  const [scenarioId, setScenarioId] = useState<string>(SCENARIOS[0]?.id ?? '');
  const [orsKey, setOrsKey] = useState<string>(() => lsGet(LS_KEY) ?? '');
  const [ors, setOrs] = useState<{ scenarioId: string; matrices: Matrices } | null>(null);
  const [orsStatus, setOrsStatus] = useState<OrsStatus>('off');

  const scenario = SCENARIOS.find((s) => s.id === scenarioId) ?? SCENARIOS[0];

  useEffect(() => lsSet(LS_PARAMS, JSON.stringify(params)), [params]);
  useEffect(() => lsSet(LS_UI, JSON.stringify({ step, lastMileIds, truckId })), [step, lastMileIds, truckId]);
  useEffect(() => lsSet(LS_KEY, orsKey), [orsKey]);

  // ---- optional real road matrices
  useEffect(() => {
    if (!orsKey || !scenario) {
      setOrs(null);
      setOrsStatus('off');
      return;
    }
    let cancelled = false;
    setOrsStatus('loading');
    const timer = window.setTimeout(async () => {
      try {
        const hub = await fetchOrsMatrix(stopNodes(scenario, scenario.cityHub.pos), orsKey);
        const truck = await fetchOrsMatrix(stopNodes(scenario, scenario.origin.pos), orsKey);
        if (cancelled) return;
        setOrs({ scenarioId: scenario.id, matrices: { hub, truck } });
        setOrsStatus('ok');
      } catch {
        if (cancelled) return;
        setOrs(null);
        setOrsStatus('failed');
      }
    }, 700);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [orsKey, scenario]);

  const fallback = useMemo(() => (scenario ? buildMatrices(scenario, params) : null), [scenario, params]);
  const matrices = ors && scenario && ors.scenarioId === scenario.id ? ors.matrices : fallback;

  const opts = useMemo<EvaluateOptions>(() => {
    const available = new Set(scenario?.shippers.map((s) => s.id) ?? []);
    const wanted = step === 1 ? ['bakery'] : ['bakery', 'produce'];
    let active = wanted.filter((id) => available.has(id));
    if (!active.length && scenario) active = scenario.shippers.slice(0, step).map((s) => s.id);
    return { activeShipperIds: active, lastMileVehicleIds: lastMileIds, truckVehicleId: truckId };
  }, [scenario, step, lastMileIds, truckId]);

  const run = useCallback(
    (p: GlobalParams): Evaluation | null => {
      if (!scenario || !matrices) return null;
      try {
        const ev = evaluateScenario(scenario, p, VEHICLES, matrices, opts);
        return ev && ev.bestHub && ev.truck ? ev : null;
      } catch (e) {
        console.error('evaluateScenario failed', e);
        return null;
      }
    },
    [scenario, matrices, opts],
  );

  const evaluation = useMemo(() => run(params), [run, params]);

  const onParam = useCallback((key: keyof GlobalParams, value: number) => {
    if (!Number.isFinite(value)) return;
    setParams((p) => (p[key] === value ? p : { ...p, [key]: value }));
  }, []);
  const onReset = useCallback(() => {
    setParams({ ...DEFAULT_PARAMS });
    setLastMileIds(DEFAULT_LAST_MILE_IDS);
    setTruckId(DEFAULT_TRUCK_ID);
  }, []);
  const onToggleVehicle = useCallback((id: string) => {
    setLastMileIds((ids) => {
      if (ids.includes(id)) return ids.length > 1 ? ids.filter((x) => x !== id) : ids;
      // keep the catalogue order
      return VEHICLES.map((v) => v.id).filter((x) => x === id || ids.includes(x));
    });
  }, []);

  const hasProduce = (scenario?.shippers.length ?? 0) > 1;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <h1>Last-Mile Lab</h1>
          <p className="muted">Freight funicular + city hub vs. today&rsquo;s truck — every figure per pallet, every assumption adjustable.</p>
        </div>

        <div className="top-controls">
          {SCENARIOS.length > 1 && (
            <select value={scenario?.id} onChange={(e) => setScenarioId(e.target.value)} aria-label="Scenario">
              {SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          <div className="seg seg-lg" role="group" aria-label="Case step">
            <button className={step === 1 ? 'on' : ''} onClick={() => setStep(1)}>
              Step 1: one shipper
            </button>
            <button className={step === 2 ? 'on' : ''} onClick={() => setStep(2)} disabled={!hasProduce}>
              Step 2: two shippers
            </button>
          </div>
          <nav className="tabs" aria-label="Views">
            {(
              [
                ['model', 'Model'],
                ['business', 'Business case'],
                ['pilot', 'Pilot'],
              ] as [Tab, string][]
            ).map(([id, label]) => (
              <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}>
                {label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {!evaluation || !scenario ? (
        <main className="empty card">
          <h2>No result for this combination</h2>
          <p className="muted">
            The model could not produce a plan with the current settings (for example no last-mile vehicle can carry the load). Reset the
            assumptions to get back to the reference case.
          </p>
          <button className="btn btn-primary" onClick={onReset}>
            Reset to defaults
          </button>
        </main>
      ) : tab === 'model' ? (
        <main className="model">
          <div className="scenario-line muted">
            <strong>{scenario.name}</strong> · {scenario.description}
          </div>
          <Verdict evaluation={evaluation} />
          <div className="model-grid">
            <ParamPanel
              params={params}
              defaults={DEFAULT_PARAMS}
              meta={PARAM_META}
              onChange={onParam}
              onReset={onReset}
              vehicles={VEHICLES}
              lastMileIds={lastMileIds}
              onToggleVehicle={onToggleVehicle}
              truckId={truckId}
              onTruck={setTruckId}
              orsKey={orsKey}
              onOrsKey={setOrsKey}
              orsStatus={orsStatus}
              matrixSource={evaluation.matrixSource}
            />
            <div className="model-main">
              <TwinMap evaluation={evaluation} params={params} orsKey={orsStatus === 'ok' ? orsKey : ''} />
              <div className="cards">
                <CostCompare evaluation={evaluation} />
                <VehicleTable evaluation={evaluation} />
                <TourSchedule evaluation={evaluation} params={params} />
                {evaluation.consolidation && <ConsolidationCard evaluation={evaluation} />}
                <BreakEven params={params} meta={PARAM_META} run={run} />
              </div>
            </div>
          </div>
        </main>
      ) : tab === 'business' ? (
        <main className="tab-page">
          <BusinessCase evaluation={evaluation} params={params} />
        </main>
      ) : (
        <main className="tab-page">
          <Pilot evaluation={evaluation} params={params} />
        </main>
      )}

      <footer className="foot muted">
        Distances: {evaluation?.matrixSource === 'ors' ? 'OpenRouteService road network' : 'straight line × road circuity factor (offline)'} ·
        Parameters marked &ldquo;assumption&rdquo; are placeholders until operator data is plugged in · Map data © OpenStreetMap contributors
      </footer>
    </div>
  );
}
