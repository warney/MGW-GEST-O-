import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, BarChart3, CalendarDays, ExternalLink, Globe2, Monitor, RefreshCw, Smartphone, Tablet } from 'lucide-react';
import { getSupabaseAdminClient } from '../services/supabaseClient';

type Source = 'institutional' | 'digital_menu';
type Period = 7 | 30 | 90;
interface Pageview {
  id: string;
  source: Source;
  session_id: string;
  path: string;
  page_title: string | null;
  referrer_host: string | null;
  utm_source: string | null;
  device_type: 'mobile' | 'tablet' | 'desktop';
  created_at: string;
}
const number = (value: number) => value.toLocaleString('pt-BR');
const dateLabel = (value: string) => new Date(value).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

export function AnalyticsView({ refreshTrigger }: { refreshTrigger: number }) {
  const [source, setSource] = useState<Source>('institutional');
  const [period, setPeriod] = useState<Period>(30);
  const [rows, setRows] = useState<Pageview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const since = new Date(Date.now() - period * 86400000).toISOString();
    const client = getSupabaseAdminClient();
    const collected: Pageview[] = [];
    const pageSize = 1000;
    let offset = 0;
    let queryError: { message: string } | null = null;
    while (offset < 10000) {
      const { data, error: currentError } = await client
        .from('mgw_analytics_pageviews')
        .select('id,source,session_id,path,page_title,referrer_host,utm_source,device_type,created_at')
        .eq('source', source)
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .range(offset, offset + pageSize - 1);
      if (currentError) {
        queryError = currentError;
        break;
      }
      const batch = (data ?? []) as Pageview[];
      collected.push(...batch);
      if (batch.length < pageSize) break;
      offset += pageSize;
    }
    if (queryError) {
      setError(queryError.message);
      setRows([]);
    } else {
      setRows(collected);
    }
    setLoading(false);
  }, [period, source]);

  useEffect(() => { void load(); }, [load, refreshTrigger]);

  const metrics = useMemo(() => {
    const sessions = new Set(rows.map((row) => row.session_id));
    const pages = new Map<string, number>();
    const sources = new Map<string, number>();
    const devices = new Map<string, number>();
    const days = new Map<string, number>();
    rows.forEach((row) => {
      pages.set(row.path, (pages.get(row.path) ?? 0) + 1);
      const origin = row.utm_source || row.referrer_host || 'Acesso direto';
      sources.set(origin, (sources.get(origin) ?? 0) + 1);
      devices.set(row.device_type, (devices.get(row.device_type) ?? 0) + 1);
      const day = row.created_at.slice(0, 10);
      days.set(day, (days.get(day) ?? 0) + 1);
    });
    const top = (map: Map<string, number>) => [...map.entries()].sort((a,b) => b[1]-a[1]).slice(0,6);
    return { views: rows.length, visitors: sessions.size, pages: top(pages), sources: top(sources), devices: top(devices), days: [...days.entries()].sort((a,b)=>a[0].localeCompare(b[0])).slice(-14) };
  }, [rows]);

  const maxDay = Math.max(1, ...metrics.days.map(([, count]) => count));
  const DeviceIcon = ({ type }: { type: string }) => type === 'mobile' ? <Smartphone className="h-4 w-4" /> : type === 'tablet' ? <Tablet className="h-4 w-4" /> : <Monitor className="h-4 w-4" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-amber-700"><BarChart3 className="h-5 w-5" /><span className="text-xs font-semibold uppercase tracking-wide">Inteligência de tráfego</span></div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">MGW Analytics</h1>
          <p className="mt-1 text-sm text-slate-500">Acompanhe o alcance do site e dos cardápios digitais.</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={period} onChange={(event) => setPeriod(Number(event.target.value) as Period)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
            <option value={7}>Últimos 7 dias</option><option value={30}>Últimos 30 dias</option><option value={90}>Últimos 90 dias</option>
          </select>
          <button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Atualizar</button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-1 sm:max-w-xl">
        <button onClick={() => setSource('institutional')} className={`rounded-lg px-3 py-2.5 text-sm font-semibold ${source === 'institutional' ? 'bg-amber-100 text-amber-950' : 'text-slate-500 hover:bg-slate-50'}`}>Site institucional</button>
        <button onClick={() => setSource('digital_menu')} className={`rounded-lg px-3 py-2.5 text-sm font-semibold ${source === 'digital_menu' ? 'bg-amber-100 text-amber-950' : 'text-slate-500 hover:bg-slate-50'}`}>Cardápios digitais</button>
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">Não foi possível carregar os dados: {error}. Verifique se a migration do MGW Analytics já foi aplicada no Supabase.</div>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Metric title="Visualizações de página" value={number(metrics.views)} icon={<Activity className="h-5 w-5" />} />
        <Metric title="Visitantes por sessão" value={number(metrics.visitors)} icon={<Globe2 className="h-5 w-5" />} />
        <Metric title="Páginas acessadas" value={number(metrics.pages.length ? new Set(rows.map(r => r.path)).size : 0)} icon={<ExternalLink className="h-5 w-5" />} />
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <section className="rounded-xl border border-slate-200 bg-white p-4 xl:col-span-3">
          <div className="mb-4 flex items-center justify-between"><h2 className="font-semibold text-slate-900">Acessos por dia</h2><CalendarDays className="h-4 w-4 text-slate-400" /></div>
          {loading ? <Loading /> : metrics.days.length ? <div className="flex h-44 items-end gap-2 border-b border-slate-100 pb-1">{metrics.days.map(([day,count]) => <div key={day} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-2"><span className="text-[10px] text-slate-500">{count}</span><div title={`${dateLabel(day)}: ${count}`} className="w-full max-w-10 rounded-t-md bg-amber-400" style={{height:`${Math.max(4, count/maxDay*112)}px`}} /><span className="text-[10px] text-slate-400">{dateLabel(day)}</span></div>)}</div> : <Empty />}
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-4 xl:col-span-2">
          <h2 className="mb-4 font-semibold text-slate-900">Dispositivos</h2>
          {loading ? <Loading /> : <div className="space-y-4">{(['mobile','desktop','tablet'] as const).map((type) => { const count=metrics.devices.find(([key])=>key===type)?.[1] ?? 0; const pct=metrics.views ? Math.round(count/metrics.views*100) : 0; return <div key={type}><div className="mb-1 flex items-center justify-between text-sm"><span className="flex items-center gap-2 text-slate-600"><DeviceIcon type={type}/>{type==='mobile'?'Celular':type==='tablet'?'Tablet':'Computador'}</span><strong className="text-slate-800">{pct}%</strong></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-amber-400" style={{width:`${pct}%`}}/></div></div>})}</div>}
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <RankList title="Páginas mais acessadas" items={metrics.pages.map(([name,count])=>[name,count])} loading={loading} />
        <RankList title="Origem dos acessos" items={metrics.sources} loading={loading} />
      </div>
      <p className="text-xs leading-relaxed text-slate-400">Medição própria da MGW. Os visitantes são estimados por sessão do navegador; não coletamos IP, e-mail ou localização precisa. A coleta começa após a publicação do código e a aplicação da migration no Supabase.</p>
    </div>
  );
}
function Metric({title,value,icon}:{title:string;value:string;icon:React.ReactNode}) { return <div className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-center justify-between text-slate-400">{icon}<span className="text-xs">{title}</span></div><p className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">{value}</p></div>; }
function RankList({title,items,loading}:{title:string;items:[string,number][];loading:boolean}) { const max=Math.max(1,...items.map(([,n])=>n)); return <section className="rounded-xl border border-slate-200 bg-white p-4"><h2 className="mb-4 font-semibold text-slate-900">{title}</h2>{loading?<Loading/>:items.length?<div className="space-y-3">{items.map(([label,count])=><div key={label}><div className="mb-1 flex items-center justify-between gap-3 text-xs"><span className="truncate text-slate-600" title={label}>{label}</span><strong className="shrink-0 text-slate-800">{number(count)}</strong></div><div className="h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-amber-400" style={{width:`${count/max*100}%`}}/></div></div>)}</div>:<Empty/>}</section>; }
function Loading(){return <div className="flex h-24 items-center justify-center text-sm text-slate-400">Carregando métricas...</div>}
function Empty(){return <div className="flex h-24 items-center justify-center text-sm text-slate-400">Ainda não há visitas registradas neste período.</div>}
