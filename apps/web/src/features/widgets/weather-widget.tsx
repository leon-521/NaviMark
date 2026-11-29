import { useQuery } from '@tanstack/react-query';
import { CloudSun } from 'lucide-react';
import { apiRequest } from '../../lib/api-client.js';

interface WeatherData {
  available?: boolean;
  city: string;
  temperatureC: number | null;
  summary: string;
  source?: string;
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
  if (weatherQuery.isError || !data || data.available === false || data.temperatureC === null) {
    return (
      <span
        data-tip="实时天气暂不可用（可在后台外观设置调整城市或检查网络）"
        data-tip-align="end"
        className="nm-tip inline-flex items-center gap-1.5 text-xs text-[var(--nm-text-3)]"
      >
        <CloudSun className="h-3.5 w-3.5 stroke-[1.5]" />
        <span>天气待同步</span>
      </span>
    );
  }

  return (
    <span
      data-tip={`当前实时天气：${data.city} ${data.temperatureC}°C ${data.summary}${data.source ? ` (${data.source})` : ''}`}
      data-tip-align="end"
      className="nm-tip inline-flex max-w-full items-center gap-1.5 text-xs text-[var(--nm-text-2)]"
    >
      <CloudSun className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-text-3)]" />
      <span className="shrink-0 font-medium text-[var(--nm-text)] font-mono-num">
        {data.temperatureC}°C
      </span>
      <span className="truncate">
        {data.city} · {data.summary}
      </span>
    </span>
  );
}
