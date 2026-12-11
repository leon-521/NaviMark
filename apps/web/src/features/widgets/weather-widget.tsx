import { useQuery } from '@tanstack/react-query';
import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun } from 'lucide-react';
import { apiRequest } from '../../lib/api-client.js';

interface WeatherData {
  available?: boolean;
  city: string;
  temperatureC: number | null;
  summary: string;
  source?: string;
}

function WeatherConditionIcon({ summary }: { summary?: string }) {
  const s = summary ?? '';
  const cls = 'h-4 w-4 shrink-0 stroke-[1.6] text-[var(--nm-accent-ink)]';
  if (s.includes('雷')) return <CloudLightning className={cls} />;
  if (s.includes('雪')) return <CloudSnow className={cls} />;
  if (s.includes('雨')) return <CloudRain className={cls} />;
  if (s.includes('雾') || s.includes('霾')) return <CloudFog className={cls} />;
  if (s.includes('晴')) return <Sun className={cls} />;
  if (s.includes('阴')) return <Cloud className={cls} />;
  return <CloudSun className={cls} />;
}

export function WeatherWidget({ city }: { city?: string }) {
  const weatherQuery = useQuery({
    queryKey: ['widget-weather', city ?? 'default'],
    queryFn: () =>
      apiRequest<WeatherData>(
        `/api/v1/ops/weather${city ? `?city=${encodeURIComponent(city)}` : ''}`,
      ),
    staleTime: 25 * 60_000,
    retry: false,
  });

  const data = weatherQuery.data;
  if (weatherQuery.isLoading) {
    return (
      <div className="w-full min-w-0 text-right">
        <div className="flex items-center justify-end gap-1.5 text-[18px] font-semibold leading-none text-[var(--nm-text-3)] font-mono-num">
          <CloudSun className="h-4 w-4 shrink-0 stroke-[1.5]" />
          <span>--°C</span>
        </div>
        <div className="mt-1.5 truncate text-[11px] leading-none text-[var(--nm-text-3)]">
          天气同步中
        </div>
      </div>
    );
  }

  if (weatherQuery.isError || !data || data.available === false || data.temperatureC === null) {
    return (
      <div
        data-tip="实时天气暂不可用（可在后台外观设置调整城市或检查网络）"
        data-tip-align="end"
        className="nm-tip block w-full min-w-0 text-right"
      >
        <div className="flex items-center justify-end gap-1.5 text-[18px] font-semibold leading-none text-[var(--nm-text-3)] font-mono-num">
          <CloudSun className="h-4 w-4 shrink-0 stroke-[1.5]" />
          <span>--°C</span>
        </div>
        <div className="mt-1.5 truncate text-[11px] leading-none text-[var(--nm-text-3)]">
          天气待同步
        </div>
      </div>
    );
  }

  return (
    <div
      data-tip={`当前实时天气：${data.city} ${data.temperatureC}°C ${data.summary}${data.source ? ` (${data.source})` : ''}`}
      data-tip-align="end"
      className="nm-tip block w-full min-w-0 text-right"
    >
      <div className="flex items-center justify-end gap-1.5 leading-none">
        <WeatherConditionIcon summary={data.summary} />
        <span className="text-[19px] font-semibold tracking-tight text-[var(--nm-text)] font-mono-num">
          {data.temperatureC}°C
        </span>
      </div>
      <div className="mt-1.5 truncate text-[11px] leading-none text-[var(--nm-text-3)]">
        {data.city} · {data.summary}
      </div>
    </div>
  );
}
